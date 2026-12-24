// What a drawing of a circuit shows, read from its connections: the parts, the columns that
// they stand in from the supply down to ground, and the nodes that need a line, a rail or a port. It
// reads no value and gives no place. Pure; zero DOM.

import { branchesOf, type Branch, type SeriesPart } from './branches';
import { GROUND, currentInto, idleResistors, isSupply, type Circuit, type Part } from './parts';

/** A part of a drawing. Current passes it from `upper` to `lower`, so `upper` is drawn above. */
export interface DrawnPart extends SeriesPart {
  readonly kind: 'n' | 'p' | 'R' | 'C' | 'I' | 'V';
  readonly gate?: string;
  /** The positive node of a voltage source, which can be the upper or the lower one. */
  readonly plus?: string;
  /** The node of its body, where the drawing has to say it: it is neither ground under an n-channel
   *  transistor nor the only supply over a p-channel one. */
  readonly body?: string;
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
  /** Parts in series that carry no direct current and touch no rail, such as a compensation capacitor
   *  with its resistor. They are drawn lying down, between two columns. */
  readonly bridges: readonly (readonly DrawnPart[])[];
  readonly supplies: ReadonlySet<string>;
  readonly grounds: ReadonlySet<string>;
  /** The ports of the circuit that a part is on, without the supplies and ground. */
  readonly ports: ReadonlyMap<string, { readonly input: boolean }>;
}

export const last = <T>(xs: readonly T[]): T => xs[xs.length - 1];

export const isTransistor = (p: DrawnPart): boolean => p.kind === 'n' || p.kind === 'p';

/** The channel type or kind that parts must share to stand side by side over or under one part. */
const alike = (parts: readonly DrawnPart[]): boolean =>
  parts.every((p) => p.kind === parts[0].kind);

/** Whether a branch tells which way current flows between two nodes. One with both ends on one node,
 *  such as a transistor that serves as a capacitor, does not. */
const tells = (b: Branch<DrawnPart>): boolean =>
  b.directed && b.parts[0].upper !== last(b.parts).lower;

const flip = (run: readonly DrawnPart[]): DrawnPart[] =>
  [...run].reverse().map((p) => ({ ...p, upper: p.lower, lower: p.upper }));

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
 * node is a rail where bodies and no drains are on it, or where a component joins it to the circuit. An
 * output has only drains, or a component from there to one of the rails `known`.
 */
function railsOf(
  starts: boolean,
  stated: readonly Branch<DrawnPart>[],
  outside: ReadonlySet<string>,
  known: ReadonlySet<string>,
  held: (node: string) => boolean,
): string[] {
  const near = (b: Branch<DrawnPart>): DrawnPart => (starts ? b.parts[0] : last(b.parts));
  const ends = (b: Branch<DrawnPart>): [string, string] => {
    const [a, z] = [b.parts[0].upper, last(b.parts).lower];
    return starts ? [a, z] : [z, a];
  };
  const gates = new Set(stated.flatMap((b) => b.parts.map((p) => p.gate)));
  return [...outside].filter((w) => {
    const here = stated.filter((b) => ends(b)[0] === w);
    const joined = here.some(
      (b) => !isTransistor(near(b)) && !(known.has(ends(b)[1]) && !b.parts.some(isTransistor)),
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
  isRail: (node: string) => boolean,
  outputs: ReadonlySet<string>,
): void {
  const shared = (c: Column): boolean => {
    const own = new Set(c.parts.flatMap((p) => [p.upper, p.lower]).filter((w) => !isRail(w)));
    const outer = [...columns.filter((x) => x !== c).flatMap((x) => x.parts), ...bridges.flat()];
    return (
      c.parts.every((p) => p.kind === 'C') ||
      [...own].some((w) => outputs.has(w)) ||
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
const currentPart = (p: Part): DrawnPart => {
  const { name, kind } = p;
  if ('between' in p) {
    const [upper, lower] = p.between;
    return {
      name,
      kind,
      upper,
      lower,
      either: kind !== 'I',
      ...(kind === 'V' ? { plus: upper } : {}),
    };
  }
  const [upper, lower] = currentInto(p.kind, 'd') === -1 ? [p.d, p.s] : [p.s, p.d];
  return { name, kind, upper, lower, either: false, gate: p.g, body: p.b };
};

/** The parts that direct current passes, and those that it doesn't: the capacitors, and the resistors in
 *  series with one. */
export function partsIn({ parts, ports }: Circuit): { passed: DrawnPart[]; idle: DrawnPart[] } {
  const components = parts.filter((p) => 'between' in p);
  const joined = parts.flatMap((p) => ('g' in p ? [p.d, p.g, p.s, p.b] : []));
  const resistors = idleResistors(components, new Set([GROUND, ...ports, ...joined]));
  const isIdle = (p: Part): boolean => 'between' in p && (p.kind === 'C' || resistors.has(p));
  return {
    passed: parts.filter((p) => !isIdle(p)).map(currentPart),
    idle: parts.filter(isIdle).map((p) => ({ ...currentPart(p), either: true })),
  };
}

export function circuitToDraw(circuit: Circuit): CircuitToDraw {
  const outside = new Set(circuit.ports.filter((w) => w !== GROUND));
  const { passed: parts, idle } = partsIn(circuit);
  const transistors = circuit.parts.filter((p) => 'g' in p);
  const gates = new Set(transistors.map((p) => p.g));
  const on = transistors.map((p) => ({ polarity: p.kind, nodes: p }));

  const ends = new Set([...outside, GROUND]);
  const held = (w: string): boolean => isSupply(w, on);
  const branches = stateDirections(branchesOf(parts, ends), ends, held);
  const stated = branches.filter(tells);
  const supplies = new Set(railsOf(true, stated, outside, new Set([GROUND]), held));
  const rails = new Set([GROUND, ...supplies]);
  const grounds = new Set([GROUND, ...railsOf(false, stated, outside, rails, held)]);
  const isRail = (w: string): boolean => supplies.has(w) || grounds.has(w);
  const shown = (p: DrawnPart): DrawnPart => {
    const usual =
      p.kind === 'n'
        ? grounds.size === 1 && p.body === GROUND
        : supplies.size === 1 && supplies.has(p.body ?? '');
    const { body, ...rest } = p;
    return body === undefined || usual ? rest : { ...rest, body };
  };

  const busy = new Set([...outside, GROUND, ...gates, ...parts.flatMap((p) => [p.upper, p.lower])]);
  const runs: Run[] = [];
  const bridges: Run[] = [];
  for (const b of [...branches, ...branchesOf(idle, busy)]) {
    const [a, z] = [b.parts[0].upper, last(b.parts).lower];
    if (b.directed) runs.push(b.parts.map(shown));
    else if (supplies.has(a) || grounds.has(z)) runs.push([...b.parts]);
    else if (supplies.has(z) || grounds.has(a)) runs.push(flip(b.parts));
    else bridges.push([...b.parts]);
  }

  // A signal comes in at a gate or at the source of a transistor, and goes out at a drain. A current
  // for a mirror comes in at a drain that is joined to its own gate. A part with both ends on
  // one node, such as a MOS capacitor, passes no current.
  const passed = parts.filter((p) => p.upper !== p.lower);
  const enters = (w: string): boolean =>
    !passed.some((p) =>
      isTransistor(p)
        ? (p.kind === 'n' ? p.upper : p.lower) === w && p.gate !== w
        : p.upper === w || p.lower === w,
    );
  const columns = columnsOf(runs, isRail);
  markBias(columns, bridges, isRail, new Set([...outside].filter((w) => !enters(w))));

  const ports = new Map(
    [...outside]
      .filter(
        (w) => !isRail(w) && (busy.has(w) || idle.some((p) => p.upper === w || p.lower === w)),
      )
      .map((w) => [w, { input: enters(w) }]),
  );
  return {
    columns,
    bridges,
    supplies,
    grounds,
    ports,
  };
}
