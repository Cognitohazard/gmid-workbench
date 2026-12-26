// What a drawing of a circuit shows, read from its connections: the parts, the columns that
// they stand in from the supply down to ground, and the nodes that need a line, a rail or a port. It
// reads no value and gives no place. Pure; zero DOM.

import { branchesOf, type Branch, type SeriesPart } from './branches';
import { halvesOf, type Halves } from './halves';
import {
  GROUND,
  currentInto,
  idleParts,
  isSupply,
  isTransistor,
  terminalsIn,
  type Box,
  type Circuit,
  type Component,
  type Part,
  type Side,
  type Transistor,
} from './parts';
import { roomFor, widthOf } from './text';

/** A part of a drawing that stands between two nodes. Current passes it from `upper` to `lower`, so
 *  `upper` is drawn above. */
export interface DrawnPart extends SeriesPart {
  readonly kind: Part['kind'];
  /** Its number in the list of the circuit. */
  readonly number: number;
  /** The node of the gate of a MOS transistor, or of the base of a bipolar one. */
  readonly gate?: string;
  /** The node of the first terminal, which can be the upper or the lower one, where the symbol tells the
   *  two apart: the positive end of a voltage source, the anode of a diode, the first node of a box. A
   *  transistor has it where it lies down, and it is then the upper node of the standing symbol. */
  readonly first?: string;
  /** The node of its body or its substrate, where the drawing has to say it: it is neither ground nor the
   *  only supply over a p-channel transistor. */
  readonly body?: string;
  /** Present on a box with two nodes. */
  readonly box?: Box;
  /** What stands in place of its name, its value, and how long the value is at most, in steps. */
  readonly label?: string;
  readonly value?: string;
  readonly room?: number;
  /** The names of the equal parts in parallel that it stands for too. */
  readonly parallel?: readonly string[];
}

/** Parts under one another. */
export interface Column {
  readonly parts: readonly DrawnPart[];
  /** The columns that this one stands in the middle of, for example the two sides of a differential
   *  pair over their tail source. */
  readonly between: readonly Column[];
  /** Whether it only sets gate voltages, as the reference side of a bias current does. */
  readonly bias: boolean;
}

export interface CircuitToDraw {
  readonly columns: readonly Column[];
  /** Parts in series that touch no rail and carry no direct current, such as a compensation capacitor with
   *  its resistor. What passes between two halves is here too, such as the resistor between two sources,
   *  because it carries none in balance. They are drawn lying down, between two columns. */
  readonly bridges: readonly (readonly DrawnPart[])[];
  /** The two halves of each differential circuit in it. */
  readonly halves: readonly Halves[];
  /** The boxes that stand beside the columns, because no two of their nodes are known to be its ends. */
  readonly boxes: readonly Box[];
  readonly supplies: ReadonlySet<string>;
  readonly grounds: ReadonlySet<string>;
  /** The ports of the circuit that a part is on, without the supplies and ground. */
  readonly ports: ReadonlyMap<string, { readonly input: boolean }>;
}

export const last = <T>(xs: readonly T[]): T => xs[xs.length - 1];

/** The node of the drain or the collector of a transistor whose type is known. */
export const drainOf = ({ kind, upper, lower }: DrawnPart): string =>
  kind === 'p' || kind === 'pnp' ? lower : upper;

/** The channel type or kind that parts must share to stand side by side over or under one part. */
const alike = (parts: readonly DrawnPart[]): boolean =>
  parts.every((p) => p.kind === parts[0].kind);

/** Whether a branch tells which way current flows between two nodes. One with both ends on one node,
 *  such as a transistor that serves as a capacitor, does not. */
const tells = (b: Branch<DrawnPart>): boolean =>
  b.directed && b.parts[0].upper !== last(b.parts).lower;

/** A part with its lower end up. Its symbol then tells its ends by the first one, where it does. */
const turnedOver = (p: DrawnPart): DrawnPart => ({
  ...p,
  upper: p.lower,
  lower: p.upper,
  ...(p.either ? {} : { first: p.first ?? p.upper }),
});
const flip = (run: readonly DrawnPart[]): DrawnPart[] => [...run].reverse().map(turnedOver);

/**
 * The branches, with a direction for each resistor that gets one from a node at its end. Where current
 * only leaves a node, the resistor brings it, and where current only arrives, the resistor takes it away.
 * At a node of `held`, a supply or ground, the resistor carries current the same way as the others. A
 * resistor that ends at a node with no other current, such as one from an output back to a gate, carries
 * none itself. `ends` are the nodes that something outside connects to.
 */
function stateDirections(
  branches: readonly Branch<DrawnPart>[],
  ends: ReadonlySet<string>,
  held: (node: string) => boolean,
): Branch<DrawnPart>[] {
  let out = [...branches];
  const met = branches.flatMap((b) => [b.parts[0].upper, last(b.parts).lower]);
  const stops = (w: string): boolean => !ends.has(w) && met.filter((x) => x === w).length === 1;
  for (let again = true; again;) {
    again = false;
    const stated = out.filter(tells);
    const leaves = new Set(stated.map((b) => b.parts[0].upper));
    const arrives = new Set(stated.map((b) => last(b.parts).lower));
    const source = (w: string): boolean => w !== GROUND && leaves.has(w) && !arrives.has(w);
    const sink = (w: string): boolean => w === GROUND || (arrives.has(w) && !leaves.has(w));
    const enters = (w: string): boolean => (held(w) ? sink(w) : source(w));
    const departs = (w: string): boolean => (held(w) ? source(w) : sink(w));
    out = out.map((b) => {
      const [a, z] = [b.parts[0].upper, last(b.parts).lower];
      if (b.directed || stops(a) || stops(z)) return b;
      const forward = enters(z) || departs(a);
      if (forward === (enters(a) || departs(z))) return b;
      again = true;
      return { parts: forward ? b.parts : flip(b.parts), directed: true };
    });
  }
  return out;
}

/**
 * The nodes that something outside holds and that current only leaves (`starts`), or only enters. Such a
 * node is a rail where bodies and no drains are on it, or where one of these joins it to the circuit: a
 * component, two bipolar transistors that mirror a current, or a transistor of an unknown type with its
 * body there. A component from there to a node of `silent`, a rail or a node of a box, tells nothing,
 * because an output has such a load too. An emitter tells nothing either, because the output of a follower
 * and the tail of a pair are emitters.
 */
function railsOf(
  starts: boolean,
  stated: readonly Branch<DrawnPart>[],
  outside: ReadonlySet<string>,
  silent: ReadonlySet<string>,
  held: (node: string) => boolean,
): string[] {
  const near = (b: Branch<DrawnPart>): DrawnPart => (starts ? b.parts[0] : last(b.parts));
  const ends = (b: Branch<DrawnPart>): [string, string] => {
    const [a, z] = [b.parts[0].upper, last(b.parts).lower];
    return starts ? [a, z] : [z, a];
  };
  const gates = new Set(stated.flatMap((b) => b.parts.map((p) => p.gate)));
  const emitters = stated.map(near).filter((p) => p.kind === (starts ? 'pnp' : 'npn'));
  const emitterOf = (p: DrawnPart): string => (starts ? p.upper : p.lower);
  /** Whether a transistor is one of a mirror: another one shares its emitter and its base, and the circuit
   *  itself sets that base. */
  const mirrors = (p: DrawnPart): boolean => {
    const twins = emitters.filter((q) => q.gate === p.gate && emitterOf(q) === emitterOf(p));
    const set = !outside.has(p.gate!) || twins.some((q) => drainOf(q) === q.gate);
    return set && twins.some((q) => drainOf(q) !== drainOf(p));
  };
  return [...outside].filter((w) => {
    const here = stated.filter((b) => ends(b)[0] === w);
    const joined = here.some((b) =>
      isTransistor(near(b))
        ? (emitters.includes(near(b)) && mirrors(near(b))) ||
          (near(b).kind === 'mos' && near(b).body === w)
        : !silent.has(ends(b)[1]) || b.parts.some(isTransistor),
    );
    return (
      here.length > 0 &&
      !stated.some((b) => ends(b)[1] === w) &&
      (held(w) || (joined && !gates.has(w)))
    );
  });
}

/** Parts in series, which one column takes whole. */
type Run = DrawnPart[];
interface OwnColumn {
  readonly parts: DrawnPart[];
  readonly between: Column[];
  bias: boolean;
}

/** The runs as columns. Runs that meet at a node form one column where one follows the other. Where one
 *  part meets several of one kind, it stands in the middle of them. */
function columnsOf(runs: readonly Run[], isRail: (node: string) => boolean): OwnColumn[] {
  const carries = (r: Run): boolean => r[0].kind !== 'C' && last(r).kind !== 'C';
  const below = new Map<Run, Run>();
  const above = new Map<Run, Run>();
  const middle = new Map<Run, Run[]>();
  const nodes = new Set(runs.flatMap((r) => [r[0].upper, last(r).lower]).filter((w) => !isRail(w)));
  for (const w of nodes) {
    const ups = runs.filter((r) => last(r).lower === w && carries(r));
    const downs = runs.filter((r) => r[0].upper === w && carries(r));
    if (ups.length > 1 && downs.length === 1 && alike(ups.map(last))) {
      middle.set(downs[0], ups);
      continue;
    }
    if (downs.length > 1 && ups.length === 1 && alike(downs.map((r) => r[0]))) {
      middle.set(ups[0], downs);
      continue;
    }
    const fit = (u: Run, d: Run): number =>
      (last(u).kind === d[0].kind ? 2 : 0) - (last(u).kind === 'I' || d[0].kind === 'I' ? 1 : 0);
    const pairs = ups.flatMap((u) => downs.map((d) => ({ u, d, k: fit(u, d) })));
    for (const { u, d } of pairs.sort((x, y) => y.k - x.k))
      if (u !== d && !below.has(u) && !above.has(d)) {
        below.set(u, d);
        above.set(d, u);
      }
  }

  const columns: OwnColumn[] = [];
  const home = new Map<Run, OwnColumn>();
  const left = new Set(runs);
  const open = (first: Run): void => {
    const own: OwnColumn = { parts: [], between: [], bias: true };
    for (let r: Run | undefined = first; r && left.delete(r); r = below.get(r)) {
      own.parts.push(...r);
      home.set(r, own);
    }
    columns.push(own);
  };
  for (const r of runs) if (!above.has(r)) open(r);
  // What is left is a ring of runs, so it can start anywhere.
  for (const r of runs) if (left.has(r)) open(r);
  for (const [r, sides] of middle) {
    const own = home.get(r)!;
    const around = [...new Set(sides.map((s) => home.get(s)!))];
    if (!own.between.length && !around.includes(own)) own.between.push(...around);
  }
  return columns;
}

/** Mark each bias column. It shares only gate nodes with the rest of the circuit, and its own gates are on
 *  such nodes too. It drives no output. */
function markBias(
  columns: readonly OwnColumn[],
  bridges: readonly Run[],
  boxed: ReadonlySet<string>,
  isRail: (node: string) => boolean,
  outputs: ReadonlySet<string>,
): void {
  const shared = (c: Column): boolean => {
    const own = new Set(c.parts.flatMap((p) => [p.upper, p.lower]).filter((w) => !isRail(w)));
    const outer = [...columns.filter((x) => x !== c).flatMap((x) => x.parts), ...bridges.flat()];
    return (
      c.parts.every((p) => p.kind === 'C') ||
      [...own].some((w) => outputs.has(w) || boxed.has(w)) ||
      outer.some((p) => p.kind !== 'C' && (own.has(p.upper) || own.has(p.lower)))
    );
  };
  for (const c of columns) if (shared(c)) c.bias = false;
  for (let again = true; again;) {
    again = false;
    const given = new Set(
      columns.flatMap((c) => (c.bias ? c.parts.flatMap((p) => [p.upper, p.lower]) : [])),
    );
    for (const c of columns)
      if (c.bias && c.parts.some((p) => p.gate !== undefined && !given.has(p.gate))) {
        c.bias = false;
        again = true;
      }
  }
}

/** A part with the way that direct current passes it. A transistor that is a capacitor has both its ends
 *  on one node. */
const currentPart = (p: Part, number: number): DrawnPart => {
  const { kind } = p;
  const own = {
    number,
    name: p.name,
    ...('label' in p ? { label: p.label } : {}),
    ...('value' in p ? { value: p.value, room: widthOf(p.value ?? '', 'small') } : {}),
    ...('room' in p ? { room: roomFor(p.room ?? 0) } : {}),
    ...('parallel' in p ? { parallel: p.parallel } : {}),
  };
  if ('between' in p || 'terminals' in p) {
    const [upper, lower] = terminalsIn(p).map(([, node]) => node);
    return {
      ...own,
      kind,
      upper,
      lower,
      either: kind !== 'I',
      ...(/^(V|D|box)$/.test(kind) ? { first: upper } : {}),
      ...('terminals' in p ? { box: p } : {}),
    };
  }
  if ('g' in p) {
    const known = p.kind === 'mos' ? undefined : p.kind;
    const [upper, lower] = currentInto(known, 'd') === -1 ? [p.d, p.s] : [p.s, p.d];
    return { ...own, kind, upper, lower, either: !known, gate: p.g, body: p.b };
  }
  const [upper, lower] = kind === 'pnp' ? [p.e, p.c] : [p.c, p.e];
  const body = p.s === undefined ? {} : { body: p.s };
  return { ...own, kind, upper, lower, either: kind === 'bipolar', gate: p.b, ...body };
};

/** Whether a part is a box that stands beside the columns. A box with two nodes stands in a column, unless
 *  the caller gives them a side. */
const isBeside = (p: Part): p is Box =>
  p.kind === 'box' && (p.terminals.length !== 2 || p.terminals.some((t) => t.side !== undefined));

/** The parts that direct current passes, and those that it doesn't: the capacitors, and the resistors in
 *  series with one. The boxes beside the columns are in neither, because nothing is known of their
 *  currents. */
export function partsIn({ parts, ports }: Circuit): { passed: DrawnPart[]; idle: DrawnPart[] } {
  const isResistor = ({ kind }: Part): boolean => kind === 'R' || kind === 'L';
  const nodesOf = (isIn: (p: Part) => boolean): string[] =>
    parts.filter(isIn).flatMap((p) => terminalsIn(p).map(([, node]) => node));
  // Each transistor keeps its place in a column, also a switch that carries no current.
  const feeds = nodesOf((p) => !isResistor(p) && p.kind !== 'C');
  const resistors = idleParts(
    parts.filter((p): p is Component => 'between' in p && isResistor(p)),
    new Set([GROUND, ...ports, ...feeds]),
    new Set(nodesOf((p) => p.kind === 'C')),
  );
  const isIdle = (p: Part): boolean => 'between' in p && (p.kind === 'C' || resistors.has(p));
  const drawn = parts.map(currentPart);
  return {
    passed: drawn.filter((_, i) => !isIdle(parts[i]) && !isBeside(parts[i])),
    idle: drawn.filter((_, i) => isIdle(parts[i])).map((p) => ({ ...p, either: true })),
  };
}

/** Parts in series as a run that lies down, from one end to the other, in the direction in which fewer
 *  transistors are turned over. */
function lyingRun(parts: readonly DrawnPart[], from: string): Run {
  let at = from;
  const run = parts.map((p) => {
    const own = p.upper === at ? p : turnedOver(p);
    at = own.lower;
    return own;
  });
  const over = (r: Run): number => r.filter((p) => isTransistor(p) && p.first === p.lower).length;
  const back = flip(run);
  return over(back) < over(run) ? back : run;
}

/** The side of a box for each port of a circuit that the box stands for: a supply at the top, a ground at
 *  the bottom, an input at the left and any other port at the right. */
export function sidesOf(circuit: Circuit): Map<string, Side> {
  const { supplies, grounds, ports } = railsAndPorts(circuit);
  const side = (w: string): Side => {
    if (grounds.has(w)) return 'bottom';
    if (supplies.has(w)) return 'top';
    return ports.get(w)?.input === false ? 'right' : 'left';
  };
  return new Map(circuit.ports.map((w) => [w, side(w)]));
}

/** The MOS transistors of a known type, as `isSupply` reads them. */
const mosIn = ({ parts }: Circuit): { polarity: 'n' | 'p'; nodes: Transistor }[] =>
  parts.flatMap((p) => (p.kind === 'n' || p.kind === 'p' ? [{ polarity: p.kind, nodes: p }] : []));

/** The rails and the ports of a circuit, with what its parts and boxes tell of them. The parts of `still`
 *  carry no direct current, so they tell nothing of the rails. */
function railsAndPorts(circuit: Circuit, still: ReadonlySet<number> = new Set()) {
  const outside = new Set(circuit.ports.filter((w) => w !== GROUND));
  const { passed: parts, idle } = partsIn(circuit);
  const boxes = circuit.parts.filter(isBeside);
  const boxed = new Set(boxes.flatMap((p) => p.terminals.map((t) => t.node)));
  const gates = new Set(parts.flatMap((p) => p.gate ?? []));
  const on = mosIn(circuit);

  const ends = new Set([...outside, GROUND, ...boxed]);
  const held = (w: string): boolean => isSupply(w, on);
  const directed = (of: readonly DrawnPart[]): Branch<DrawnPart>[] =>
    stateDirections(branchesOf(of, ends), ends, held);
  const stated = directed(parts.filter((p) => !still.has(p.number))).filter(tells);
  /** The nodes that a box takes in at the side that the caller gives. */
  const taken = (side: Side): string[] =>
    boxes.flatMap((p) => p.terminals.flatMap((t) => (t.side === side ? [t.node] : [])));
  // What is at the left or right of a box is a signal. A signal can come in at the top too. It is then
  // also at a gate, at a drain, or at the left or right of a box.
  const beside = new Set([...taken('left'), ...taken('right')]);
  const signals = new Set([
    ...beside,
    ...parts.filter(isTransistor).flatMap((p) => [p.gate, drainOf(p)]),
  ]);
  const railsAt = (side: Side): string[] =>
    taken(side).filter((w) => outside.has(w) && !signals.has(w));
  const others = new Set([...outside].filter((w) => !beside.has(w)));
  const supplies = new Set([
    ...railsOf(true, stated, others, new Set([GROUND, ...boxed]), held),
    ...railsAt('top'),
  ]);
  const silent = new Set([GROUND, ...supplies, ...boxed]);
  const down = railsAt('bottom').filter((w) => !supplies.has(w));
  const grounds = new Set([GROUND, ...railsOf(false, stated, others, silent, held), ...down]);
  const isRail = (w: string): boolean => supplies.has(w) || grounds.has(w);
  const busy = new Set([...ends, ...gates, ...parts.flatMap((p) => [p.upper, p.lower])]);

  // A signal comes in at a gate or at the source of a transistor, and goes out at a drain. Where the drain
  // is on a rail, the transistor is a follower and the signal goes out at the source. A current for a
  // mirror comes in at a drain that is joined to its own gate. A part with both ends on one node, such as a
  // MOS capacitor, passes no current.
  const passed = parts.filter((p) => p.upper !== p.lower);
  const enters = (w: string): boolean =>
    !passed.some((p) => {
      if (p.upper !== w && p.lower !== w) return false;
      if (!isTransistor(p) || p.either) return true;
      return drainOf(p) === w ? p.gate !== w : isRail(drainOf(p));
    }) && !taken('right').includes(w);
  const ports = new Map(
    [...outside]
      .filter(
        (w) => !isRail(w) && (busy.has(w) || idle.some((p) => p.upper === w || p.lower === w)),
      )
      .map((w) => [w, { input: enters(w) }]),
  );
  const outputs = new Set([...outside].filter((w) => !enters(w)));
  return { parts, idle, boxes, boxed, busy, directed, supplies, grounds, isRail, outputs, ports };
}

/** The rails, the ports and the halves of a circuit. A transistor between two halves carries no direct current
 *  in balance. The rails are read again without it, because it can look like a path from one output. */
function railsAndHalves(circuit: Circuit) {
  const read = railsAndPorts(circuit);
  const halves = halvesOf(circuit.parts, read.isRail);
  const between = halves.flatMap(({ crossing }) => crossing.flatMap(({ parts }) => parts));
  const still = new Set(between.filter((i) => isTransistor(circuit.parts[i])));
  if (!still.size) return { ...read, halves };
  const again = railsAndPorts(circuit, still);
  return { ...again, halves: halvesOf(circuit.parts, again.isRail) };
}

/** Whether a node of a circuit is a supply or ground, as the drawing reads it. A node with the bodies of
 *  transistors and none of their drains is one too. So is a node with only the loads of an amplifier. */
export function railsIn(circuit: Circuit): (node: string) => boolean {
  const { isRail } = railsAndHalves(circuit);
  const transistors = mosIn(circuit);
  const nodes = new Set(circuit.parts.flatMap((p) => terminalsIn(p).map(([, w]) => w)));
  const supplies = new Set([...nodes].filter((w) => isSupply(w, transistors)));
  return (node) => isRail(node) || supplies.has(node);
}

export function circuitToDraw(circuit: Circuit): CircuitToDraw {
  const { parts, idle, boxed, busy, directed, isRail, outputs, ...read } = railsAndHalves(circuit);
  const { supplies, grounds, halves } = read;

  // A body on the only supply or the only ground of the circuit needs no word.
  const used = new Set(circuit.parts.flatMap((p) => terminalsIn(p).map(([, w]) => w)));
  const only = (of: ReadonlySet<string>): string | undefined => {
    const [first, ...more] = [...of].filter((w) => used.has(w));
    return more.length ? undefined : first;
  };
  const [top, bottom] = [only(supplies), only(grounds)];
  const shown = (p: DrawnPart): DrawnPart => {
    const [low, high] = [p.body === bottom, p.body === top];
    const usual = p.kind === 'p' ? high : p.kind === 'mos' ? low || high : low;
    const { body, ...rest } = p;
    return body === undefined || usual ? rest : { ...rest, body };
  };

  // What passes between two halves lies down between them. In balance no direct current passes it, so it tells
  // nothing of the heights in a column.
  const own = new Map([...parts, ...idle].map((p) => [p.number, shown(p)]));
  const bridges: Run[] = [];
  for (const { parts, between } of halves.flatMap(({ crossing }) => crossing)) {
    const run = parts.flatMap((i) => own.get(i) ?? []);
    if (run.length < parts.length) continue;
    bridges.push(lyingRun(run, between[0]));
    for (const i of parts) own.delete(i);
  }
  const stands = (p: DrawnPart): boolean => own.has(p.number);

  const runs: Run[] = [];
  const branches = [...directed(parts.filter(stands)), ...branchesOf(idle.filter(stands), busy)];
  for (const b of branches) {
    const [a, z] = [b.parts[0].upper, last(b.parts).lower];
    const run = b.parts.map(shown);
    if (b.directed || supplies.has(a) || grounds.has(z)) runs.push(run);
    else if (supplies.has(z) || grounds.has(a)) runs.push(flip(run));
    else (run.some(isTransistor) ? runs : bridges).push(run);
  }

  const columns = columnsOf(runs, isRail);
  markBias(columns, bridges, boxed, isRail, outputs);

  return { columns, bridges, ...read };
}
