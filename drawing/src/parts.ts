// The circuit that a drawing is made from, as plain data, and what the connections tell about a part and
// a node of it. The core of the workbench reads these rules too, for Kirchhoff's current law and for the
// comparison with a netlist, so a change here can alter a result there. Pure; zero DOM.

/** The reference node. */
export const GROUND = 'gnd';

/** What stands beside a part. */
interface Named {
  readonly name: string;
  /** What stands in place of the name, such as `load current`. */
  readonly label?: string;
  /** The value of the part, which stands under the name, such as `5/0.5` for the size of a transistor. */
  readonly value?: string;
  /** The most letters of a value that a screen writes there instead. The drawing keeps this room free. */
  readonly room?: number;
  /** The names of the equal parts in parallel that its symbol stands for too. */
  readonly parallel?: readonly string[];
}

/** A MOS transistor on its four nodes. It is n-channel, p-channel, or `mos` where nothing tells which. */
export interface Transistor extends Named {
  readonly kind: 'n' | 'p' | 'mos';
  readonly d: string;
  readonly g: string;
  readonly s: string;
  readonly b: string;
}

/** A bipolar transistor on its collector, base and emitter, and on its substrate where that is a node of
 *  its own. It is `bipolar` where nothing tells which type it is. */
export interface Bipolar extends Named {
  readonly kind: 'npn' | 'pnp' | 'bipolar';
  readonly c: string;
  readonly b: string;
  readonly e: string;
  readonly s?: string;
}

/** A part between two nodes, in the order of a SPICE line. The current of a current source flows inside it
 *  from the first node to the second. The first node of a voltage source is the positive one, and the
 *  first node of a diode is its anode. */
export interface Component extends Named {
  readonly kind: 'R' | 'L' | 'C' | 'D' | 'I' | 'V';
  readonly between: readonly [string, string];
}

export type Side = 'left' | 'right' | 'top' | 'bottom';

/** A terminal of a box: the name that stands inside its edge, and the node that it is on. Without a side,
 *  a supply is at the top, ground is at the bottom, and any other node takes the side with the shorter
 *  line. */
export interface Terminal {
  readonly name: string;
  readonly node: string;
  readonly side?: Side;
}

/** Any other part, such as a block or a call of a circuit that is not known. It is drawn as a box with its
 *  name, and with `text` under the name. */
export interface Box {
  readonly name: string;
  readonly kind: 'box';
  readonly text?: string;
  readonly terminals: readonly Terminal[];
}

export type Part = Transistor | Bipolar | Component | Box;

/** Whether a part is a transistor, also one of an unknown type. */
export const isTransistor = ({ kind }: Pick<Part, 'kind'>): boolean =>
  /^(n|p|mos|npn|pnp|bipolar)$/.test(kind);

/** The nodes of a part, each with the name of its terminal. */
export function terminalsIn(p: Part): (readonly [terminal: string, node: string])[] {
  if ('between' in p) return p.between.map((w, i) => [`${i + 1}`, w]);
  if ('terminals' in p) return p.terminals.map((t) => [t.name, t.node]);
  if ('g' in p) return (['d', 'g', 's', 'b'] as const).map((t) => [t, p[t]]);
  return (['c', 'b', 'e', 's'] as const).flatMap((t) => {
    const node = p[t];
    return node === undefined ? [] : [[t, node] as const];
  });
}

export interface Circuit {
  readonly parts: readonly Part[];
  /** The nodes that something outside connects to. */
  readonly ports: readonly string[];
  /** The most letters of a value that a screen writes after the name of a node, for each port that has one.
   *  The drawing keeps this room free. */
  readonly rooms?: Readonly<Record<string, number>>;
}

/**
 * Into a node, the sign of the current of a transistor at one terminal, where its current is positive. An
 * n-channel transistor draws its current in at the drain and returns it at the source, and a p-channel one
 * the other way. Kirchhoff's current law of the core reads it.
 */
export const currentInto = (polarity: 'n' | 'p' | undefined, t: 'd' | 's'): 1 | -1 =>
  (polarity === 'p') === (t === 'd') ? 1 : -1;

/**
 * Whether a node that something outside a circuit can hold is a supply: it carries the body of a
 * transistor and the drain of none of that type. A MOS capacitor, which has its drain and its source on
 * one node, does not count. The transistors on a node tell what it is, whatever its name. The comparison
 * with a netlist reads it.
 */
export const isSupply = (
  node: string,
  transistors: readonly {
    readonly polarity: 'n' | 'p' | undefined;
    readonly nodes: Pick<Transistor, 'd' | 's' | 'b'>;
  }[],
): boolean =>
  node === GROUND ||
  (['n', 'p'] as const).some((k) => {
    const on = transistors.filter((t) => t.polarity === k && t.nodes.d !== t.nodes.s);
    return on.some((t) => t.nodes.b === node) && !on.some((t) => t.nodes.d === node);
  });

/**
 * The parts that carry no direct current because of how they are connected, whatever their values are. One
 * single node cuts each of them off from every node that can bring a current. So nothing behind that node can
 * take a current, and all voltages behind it are the voltage of that node. Examples are a resistor in series
 * with a capacitor, and a closed switch onto a sampling capacitor.
 *
 * The caller says which parts direct current can pass (`parts`) and which nodes can bring one (`feeds`),
 * because a drawing and a calculation know different things of a circuit. A node with one of the parts and
 * nothing else on it brings a current too, because a supply can be missing there. `others` has the nodes that
 * only something without a direct current is on besides, such as a capacitor or a gate.
 */
export function idleParts<P extends { readonly between: readonly [string, string] }>(
  parts: readonly P[],
  feeds: ReadonlySet<string>,
  others: ReadonlySet<string>,
): Set<P> {
  const on = new Map<string, Set<P>>();
  for (const p of parts) for (const w of p.between) on.set(w, (on.get(w) ?? new Set()).add(p));
  const ends = [...on].flatMap(([w, own]) => (own.size === 1 && !others.has(w) ? [w] : []));
  const idle = new Set<P>();
  for (const cut of on.keys()) {
    const reached = new Set([...feeds, ...ends]);
    reached.delete(cut);
    for (const w of reached)
      for (const { between } of on.get(w) ?? [])
        for (const other of between) if (other !== cut) reached.add(other);
    for (const p of parts) if (p.between.some((w) => w !== cut && !reached.has(w))) idle.add(p);
  }
  return idle;
}
