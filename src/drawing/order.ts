// The order of the columns of a drawing, the row of each part and the side of each gate. An estimate of
// the lines finds the orders that are worth drawing. The columns and the parts are numbers here, because
// the search calculates the estimate thousands of times. Pure; zero DOM.

import { isTransistor, last, type CircuitToDraw, type Column, type DrawnPart } from './circuit';
import { isPair, matchesOf, type Match, type PlacedTransistor } from '../sheet/matched';
import { REACH } from './symbols';

/** The distance of two columns, and of two rows. */
export const COLUMN = 8;
export const ROW = 8;

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** A drawn transistor as the rule for matched transistors reads it. */
function placedOf(p: DrawnPart): PlacedTransistor {
  const [d, s] = p.kind === 'n' ? [p.upper, p.lower] : [p.lower, p.upper];
  return { polarity: p.kind === 'n' ? 'n' : 'p', nodes: { d, g: p.gate!, s, b: p.body ?? '' } };
}
const isRail = ({ supplies, grounds }: CircuitToDraw, w: string): boolean =>
  supplies.has(w) || grounds.has(w);

/** Whether two transistors are a differential pair, whose gates look outwards. In a latch at a supply
 *  they look at each other. */
export function outward(circuit: CircuitToDraw, a: DrawnPart, b: DrawnPart): boolean {
  const [x, y] = [placedOf(a), placedOf(b)];
  return isPair(x, y, (w) => isRail(circuit, w)) && !isRail(circuit, x.nodes.s);
}

/**
 * The columns that match in the fully differential parts of a circuit, one group for each axis. A
 * circuit with one output is left out: its mirror hangs on one side, so its two sides are no mirror
 * image.
 */
function matchedColumns(
  circuit: CircuitToDraw,
  parts: readonly DrawnPart[],
  home: readonly number[],
): [number, number][][] {
  const on = parts.flatMap((p, i) => (isTransistor(p) ? [i] : []));
  const placed = on.map((i) => placedOf(parts[i]));
  const held = (w: string): boolean => isRail(circuit, w);
  const sides = (m: Match): [string, string][] =>
    (['d', 'g', 's'] as const)
      .map((t): [string, string] => [placed[m.a].nodes[t], placed[m.b].nodes[t]])
      .filter(([x]) => !held(x));
  let groups: Match[][] = [];
  for (const m of matchesOf(placed, held, () => 1)) {
    if (m.kind !== 'pair') continue;
    const nodes = new Set(sides(m).flat());
    const joined = groups.filter((g) =>
      g.flatMap(sides).some((ws) => ws.some((w) => nodes.has(w))),
    );
    groups = [...groups.filter((g) => !joined.includes(g)), [...joined.flat(), m]];
  }
  const image = (group: readonly Match[]): boolean => {
    const all = group.flatMap(sides);
    const split = new Set(all.filter(([x, y]) => x !== y).flat());
    return all.every(([x, y]) => x !== y || !split.has(x));
  };
  return groups
    .filter(image)
    .map((g) =>
      g.map((m): [number, number] => [home[on[m.a]], home[on[m.b]]]).filter(([x, y]) => x !== y),
    )
    .filter((g) => g.length > 0);
}

/** Columns side by side from the left, by number. An order can leave out columns that still have to come on
 *  the right of it. */
export type Order = readonly number[];

/** A terminal on a node that is no rail. */
interface Terminal {
  readonly part: number;
  readonly column: number;
  readonly gate: boolean;
}
/** What the estimate reads of a node. */
interface Wire {
  readonly terminals: readonly Terminal[];
  /** The free columns that it joins. */
  readonly joins: readonly number[];
  /** How far apart its terminals are from top to bottom, and the height of the middle one. */
  readonly height: number;
  readonly y: number;
  readonly port: 'input' | 'output' | undefined;
}
/** What the estimate reads of a column. */
interface Stack {
  readonly top: number;
  readonly end: number;
  readonly bias: boolean;
  /** Whether it holds only capacitors to a rail. */
  readonly load: boolean;
  /** How many inputs and outputs it has. */
  readonly inputs: number;
  readonly outputs: number;
}

/** What the search for the order reads of a circuit, prepared once. */
export interface Prepared {
  readonly circuit: CircuitToDraw;
  readonly rows: number;
  /** The parts of each column. The columns that an order places come first, and then those that stand in
   *  the middle of others. */
  readonly columns: readonly (readonly number[])[];
  /** How many columns an order places. */
  readonly free: number;
  /** For each column that stands in the middle of others, those others. */
  readonly between: ReadonlyArray<readonly [column: number, others: readonly number[]]>;
  readonly parts: readonly DrawnPart[];
  /** The column and the row of each part. The first row is 1. */
  readonly home: readonly number[];
  readonly row: readonly number[];
  /** For each part, the ones that its gate faces, and the one in its row that can pair with it. */
  readonly faces: readonly (readonly number[])[];
  readonly twin: readonly (number | undefined)[];
  readonly matched: readonly (readonly (readonly [number, number])[])[];
  readonly stacks: readonly Stack[];
  /** The columns that would lie over each other at one place. Free ones never share a place. */
  readonly clashes: readonly (readonly [number, number])[];
  readonly wires: readonly Wire[];
  /** The nodes at the two ends of each bridge, where other parts are on both. */
  readonly bridges: readonly (readonly [Wire, Wire])[];
}

export function prepare(circuit: CircuitToDraw): Prepared {
  const { supplies, grounds, ports } = circuit;
  const free = circuit.columns.filter((c) => !c.between.length);
  // A column in the middle of others follows those of them that are in the middle of others too.
  const centred: Column[] = [];
  const around = new Map<Column, readonly Column[]>();
  const centre = (c: Column, open: ReadonlySet<Column>): void => {
    if (!c.between.length || around.has(c)) return;
    const others = c.between.filter((o) => !open.has(o));
    for (const o of others) centre(o, new Set([...open, o]));
    around.set(c, others);
    centred.push(c);
  };
  for (const c of circuit.columns) centre(c, new Set([c]));

  const own = [...free, ...centred];
  const number = new Map(own.map((c, i) => [c, i]));
  const parts = own.flatMap((c) => c.parts);
  const home = own.flatMap((c, i) => c.parts.map(() => i));
  const { rows, row } = rowsOf(circuit, parts);
  const index = new Map(parts.map((p, i) => [p, i]));

  const transistors = parts.filter(isTransistor);
  const numbers = (ps: readonly DrawnPart[]): number[] => ps.map((p) => index.get(p)!);
  const faces = parts.map((p) => {
    if (!isTransistor(p)) return [];
    const gates = transistors.filter((q) => q !== p && q.gate === p.gate);
    const drives = parts.filter((q) => q !== p && (q.upper === p.gate || q.lower === p.gate));
    return numbers(gates.length ? gates : drives);
  });
  const twin = parts.map((p, i) => {
    if (!isTransistor(p)) return undefined;
    const pair = transistors.find(
      (q) => q !== p && row[index.get(q)!] === row[i] && outward(circuit, p, q),
    );
    return pair && index.get(pair);
  });

  const on = new Map<string, (Terminal & { readonly y: number })[]>();
  parts.forEach((p, part) => {
    const y = row[part] * ROW;
    const put = (w: string, gate: boolean, at: number): void => {
      if (isRail(circuit, w)) return;
      on.set(w, [...(on.get(w) ?? []), { part, column: home[part], gate, y: at }]);
    };
    put(p.upper, false, y - REACH);
    put(p.lower, false, y + REACH);
    if (p.gate !== undefined) put(p.gate, true, y);
  });
  const wires = new Map(
    [...on].map(([w, terminals]): [string, Wire] => {
      const ys = terminals.map((t) => t.y).sort((a, b) => a - b);
      const port = ports.get(w);
      return [
        w,
        {
          terminals,
          joins: [...new Set(terminals.map((t) => t.column))].filter((c) => c < free.length),
          height: last(ys) - ys[0],
          y: ys[ys.length >> 1],
          port: port && (port.input ? 'input' : 'output'),
        },
      ];
    }),
  );
  const stacks = own.map((c): Stack => {
    const ys = c.parts.map((p) => row[index.get(p)!] * ROW);
    const ends = c.parts.flatMap((p) => [p.upper, p.lower]);
    return {
      top: supplies.has(c.parts[0].upper) ? 0 : Math.min(...ys) - REACH,
      end: grounds.has(last(c.parts).lower) ? (rows + 1) * ROW : Math.max(...ys) + REACH,
      bias: c.bias,
      load: c.parts.every((p) => p.kind === 'C'),
      inputs: c.parts.filter((p) => p.gate !== undefined && ports.get(p.gate)?.input).length,
      outputs: ends.filter((w) => ports.get(w)?.input === false).length,
    };
  });
  const clashes = stacks.flatMap((a, i) =>
    stacks.flatMap((b, j): [number, number][] =>
      j > i && j >= free.length && a.top < b.end && b.top < a.end ? [[i, j]] : [],
    ),
  );
  return {
    circuit,
    rows,
    columns: own.map((c) => numbers(c.parts)),
    free: free.length,
    between: centred.map((c) => [number.get(c)!, around.get(c)!.map((o) => number.get(o)!)]),
    parts,
    home,
    row,
    faces,
    twin,
    matched: matchedColumns(circuit, parts, home),
    stacks,
    clashes,
    wires: [...wires.values()],
    bridges: circuit.bridges.flatMap((run) => {
      const [a, z] = [wires.get(run[0].upper), wires.get(last(run).lower)];
      return a && z ? [[a, z] as const] : [];
    }),
  };
}

/** How many rows a drawing has, and the row of each part: a p-channel transistor as high as it can
 *  stand, an n-channel one as low. */
function rowsOf(
  circuit: CircuitToDraw,
  parts: readonly DrawnPart[],
): { rows: number; row: number[] } {
  /** How many parts stand between a part and a rail, itself included, by the longest way. */
  const depth = (from: 'upper' | 'lower', to: 'upper' | 'lower'): Map<DrawnPart, number> => {
    const known = new Map<DrawnPart, number>();
    const at = new Map<string, DrawnPart[]>();
    for (const p of parts) if (p.kind !== 'C') at.set(p[to], [...(at.get(p[to]) ?? []), p]);
    const read = (p: DrawnPart, open: ReadonlySet<DrawnPart>): number => {
      const had = known.get(p);
      if (had !== undefined) return had;
      const next = isRail(circuit, p[from])
        ? []
        : (at.get(p[from]) ?? []).filter((q) => !open.has(q));
      const n = 1 + Math.max(0, ...next.map((q) => read(q, new Set([...open, q]))));
      known.set(p, n);
      return n;
    };
    for (const p of parts) read(p, new Set([p]));
    return known;
  };
  const over = depth('upper', 'lower');
  const under = depth('lower', 'upper');
  const rows = Math.max(1, ...parts.map((p) => over.get(p)! + under.get(p)! - 1));
  const range = (p: DrawnPart): [number, number] => [over.get(p)!, rows - under.get(p)! + 1];
  const high = (p: DrawnPart): boolean =>
    p.kind === 'p' || p.kind === 'C' || (p.kind !== 'n' && circuit.supplies.has(p.upper));
  const row = new Map(parts.map((p) => [p, range(p)[high(p) ? 0 : 1]]));
  // Where a bias column leaves a transistor room to move, it stands level with the gates that it sets.
  const gated = circuit.columns.filter((c) => !c.bias).flatMap((c) => c.parts);
  for (const c of circuit.columns)
    if (c.bias)
      c.parts.forEach((p, i) => {
        const [first, end] = range(p);
        const level = gated.find((q) => q.gate !== undefined && q.gate === p.gate);
        const at = level && row.get(level)!;
        if (at === undefined || at < first || at > end) return;
        const [above, below] = [c.parts[i - 1], c.parts[i + 1]];
        if ((!above || row.get(above)! < at) && (!below || row.get(below)! > at)) row.set(p, at);
      });
  return { rows, row: parts.map((p) => row.get(p)!) };
}

/** The place of each column, in columns from 0. The columns that the order leaves out share the next
 *  place on the right. */
export function placesOf(p: Prepared, order: Order): Float64Array {
  const x = new Float64Array(p.columns.length).fill(order.length);
  order.forEach((c, i) => (x[c] = i));
  for (const [c, others] of p.between) {
    let all = 0;
    for (const o of others) all += x[o];
    if (others.length) x[c] = all / others.length;
  }
  return x;
}

/** The side of the gate of each part: towards what drives it or shares it, and outwards in a differential
 *  pair. */
export function sidesOf({ home, faces, twin }: Prepared, x: Float64Array): (1 | -1)[] {
  return faces.map((near, i) => {
    const at = x[home[i]];
    const pair = twin[i];
    const away = pair === undefined ? 0 : at - x[home[pair]];
    if (away) return away > 0 ? 1 : -1;
    let pull = 0;
    for (const q of near) pull += Math.sign(x[home[q]] - at);
    return pull > 0 ? 1 : -1;
  });
}

/** What an order costs where it departs from the usual one: bias on the left, and the signal from the
 *  inputs on the left to the outputs on the right. `x` gives the places, and a column at `end` still has
 *  to come. */
export function unusual({ stacks, matched }: Prepared, x: Float64Array, end: number): number {
  let inside = 0;
  let back = 0;
  let enclosed = 0;
  let inputs = 0;
  let outputs = 0;
  for (let i = 0; i < stacks.length; i++) {
    const s = stacks[i];
    inputs += s.inputs;
    outputs += s.outputs;
    let left = 0;
    let right = 0;
    for (let j = 0; j < stacks.length; j++) {
      const o = stacks[j];
      if (x[j] < x[i]) {
        if (s.bias && !o.bias) inside++;
        back += s.inputs * o.outputs;
      }
      if (o.load || o.bias) continue;
      if (x[j] < x[i]) left++;
      else if (x[j] > x[i]) right++;
    }
    // A capacitor to a rail stands outside the transistors that it loads.
    if (s.load && x[i] < end) enclosed += Math.min(left, right);
  }
  // Matched columns stand around one axis.
  let askew = 0;
  for (const group of matched) {
    const placed = group.filter(([a, b]) => x[a] < end && x[b] < end);
    const middles = placed.map(([a, b]) => (x[a] + x[b]) / 2).sort((a, b) => a - b);
    for (const m of middles) askew += Math.abs(m - middles[middles.length >> 1]);
  }
  return (
    BIAS_INSIDE * inside +
    LOAD_INSIDE * enclosed +
    ASKEW * askew +
    BACKWARDS * (back / (inputs * outputs || 1))
  );
}
const BIAS_INSIDE = 24;
const BACKWARDS = 80;
const LOAD_INSIDE = 20;
const ASKEW = 12;

/** What two parts at one place cost. */
const OVERLAP = 1e6;
/** What it costs a line to pass a column. */
const PASS = 8;

/**
 * An estimate of what the lines of an order cost: how far each node reaches, and how many columns its line
 * passes. Where columns of a node still have to come, the node reaches at least to the next place. So the
 * estimate grows with each gap that the node crosses.
 */
export function estimate(p: Prepared, order: Order): number {
  const { stacks, wires, free } = p;
  const x = placesOf(p, order);
  const side = sidesOf(p, x);
  const end = order.length;
  let cost = unusual(p, x, end);
  for (const [a, b] of p.clashes)
    if (x[a] < end && x[b] < end && Math.abs(x[a] - x[b]) < 1) cost += OVERLAP;
  const at = ({ part, column, gate }: Terminal): number =>
    x[column] * COLUMN + (gate && x[column] < end ? REACH * side[part] : 0);
  for (const [a, z] of p.bridges) {
    let least = Infinity;
    for (const s of a.terminals)
      for (const t of z.terminals) least = Math.min(least, Math.abs(at(s) - at(t)) || COLUMN);
    cost += least;
  }
  const right = free * COLUMN;
  for (const w of wires) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of w.terminals) {
      const tx = at(t);
      if (tx < lo) lo = tx;
      if (tx > hi) hi = tx;
    }
    // Columns that are still to come stand side by side.
    let more = 0;
    if (end < free) for (const c of w.joins) if (x[c] >= end) more++;
    if (more) hi = Math.max(hi, (end + more - 1) * COLUMN);
    if (w.port) {
      const toLeft = lo + COLUMN;
      const toRight = right - hi;
      if (w.port === 'input' ? toLeft <= toRight : toLeft + 2 * COLUMN < toRight) lo = -COLUMN;
      else hi = right;
    }
    cost += hi - lo + w.height;
    for (let c = 0; c < stacks.length; c++) {
      const cx = x[c] * COLUMN;
      if (cx <= lo || cx >= hi || x[c] >= end) continue;
      if (w.y < stacks[c].top || w.y > stacks[c].end) continue;
      if (!w.terminals.some((t) => at(t) === cx)) cost += PASS;
    }
  }
  return cost;
}

/** How many orders the search keeps at each step, each of other columns. */
const KEPT = 30;

/** An order and its estimate. */
interface Priced {
  readonly order: Order;
  readonly cost: number;
}
const cheapest = (all: Iterable<Priced>): Priced[] => [...all].sort((a, b) => a.cost - b.cost);

/** The neighbours of an order: one column stands at another place, or two columns change places. */
function neighbours(order: Order): Order[] {
  return order.flatMap((c, i) => {
    const others = order.filter((o) => o !== c);
    return others.flatMap((d, j) => {
      const at = j < i ? j : j + 1;
      const moved = [...others.slice(0, at), c, ...others.slice(at)];
      const swapped = order.map((o) => (o === c ? d : o === d ? c : o));
      return [moved, swapped];
    });
  });
}

/** The orders of the free columns that are worth drawing. It gives each order once. */
export interface Orders {
  /** Those with the lowest estimates, the best first. */
  readonly best: (count: number) => Order[];
  /** The neighbours of an order with the lowest estimates. */
  readonly near: (order: Order, count: number) => Order[];
}

/**
 * Finds the orders from left to right. Each step puts one more column on the right of each order that it
 * keeps, in every way. Two orders of the same columns have the same work left, so only the cheaper one
 * stays, and of those the ones with the lowest estimates. From the best whole order, the search then takes
 * the neighbour with the lowest estimate, again and again, until none is lower.
 */
export function ordersOf(p: Prepared): Orders {
  let kept: Priced[] = [{ order: [], cost: 0 }];
  for (let n = 1; n <= p.free; n++) {
    const best = new Map<string, Priced>();
    for (const { order } of kept)
      for (let c = 0; c < p.free; c++) {
        if (order.includes(c)) continue;
        const next = [...order, c];
        const cost = estimate(p, next);
        const set = (n < p.free ? [...next].sort((a, b) => a - b) : next).join();
        if (cost < (best.get(set)?.cost ?? Infinity)) best.set(set, { order: next, cost });
      }
    kept = cheapest(best.values()).slice(0, KEPT);
  }

  const known = new Map(kept.map((o) => [o.order.join(), o]));
  const priced = (order: Order): Priced => {
    const key = order.join();
    let o = known.get(key);
    if (!o) known.set(key, (o = { order, cost: estimate(p, order) }));
    return o;
  };
  for (let [at] = kept, better = true; better;) {
    const [next] = cheapest(neighbours(at.order).map(priced));
    better = next !== undefined && next.cost < at.cost;
    if (better) at = next;
  }

  const [first] = cheapest(known.values());
  const given = new Set<Priced>();
  const give = (from: Iterable<Priced>, count: number): Order[] => {
    const fresh = new Set(
      [...from].filter((o) => !given.has(o) && o.cost < first.cost + OVERLAP / 2),
    );
    const out = cheapest(fresh).slice(0, count);
    for (const o of out) given.add(o);
    return out.map((o) => o.order);
  };
  return {
    best: (count) => give(known.values(), count),
    near: (order, count) => give(neighbours(order).map(priced), count),
  };
}
