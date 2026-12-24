// The circuit that a drawing is made from, as plain data, and what the connections tell about a part and
// a node of it. The core of the workbench reads these rules too, for Kirchhoff's current law and for the
// comparison with a netlist, so a change here can alter a result there. Pure; zero DOM.

/** The reference node. */
export const GROUND = 'gnd';

/** An n-channel or a p-channel MOS transistor on its four nodes. */
export interface Transistor {
  readonly name: string;
  readonly kind: 'n' | 'p';
  readonly d: string;
  readonly g: string;
  readonly s: string;
  readonly b: string;
}

/** A part between two nodes, in the order of a SPICE line. The current of a current source flows inside it
 *  from the first node to the second. The first node of a voltage source is the positive one. */
export interface Component {
  readonly name: string;
  readonly kind: 'R' | 'C' | 'I' | 'V';
  readonly between: readonly [string, string];
}

export type Part = Transistor | Component;

export interface Circuit {
  readonly parts: readonly Part[];
  /** The nodes that something outside connects to. */
  readonly ports: readonly string[];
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
 * The resistors that carry no direct current because of how they are connected, such as a nulling resistor
 * in series with a compensation capacitor. One end of each is on a node where every other component is a
 * capacitor, and that node is not in `joined`: the nodes that a transistor, a block or something outside is
 * on. Both ends are then at one DC voltage, whatever the value. Kirchhoff's current law of the core reads
 * it.
 */
export function idleResistors<C extends Pick<Component, 'kind' | 'between'>>(
  components: readonly C[],
  joined: ReadonlySet<unknown>,
): Set<C> {
  const isDeadEnd = (w: string, own: C): boolean => {
    const others = components.filter((x) => x !== own && x.between.includes(w));
    return !joined.has(w) && others.length > 0 && others.every((x) => x.kind === 'C');
  };
  return new Set(
    components.filter((e) => {
      const [a, z] = e.between;
      return e.kind === 'R' && a !== z && (isDeadEnd(a, e) || isDeadEnd(z, e));
    }),
  );
}
