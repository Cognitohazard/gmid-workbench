// The order of the columns of a drawing, the row of each part and the side of each gate. An estimate of
// the lines finds the orders that are worth drawing. The columns and the parts are numbers here, because
// the search calculates the estimate thousands of times. Pure; zero DOM.

import { drainOf, last, type CircuitToDraw, type Column, type DrawnPart } from './circuit';
import { grouped } from './grouped';
import { isTransistor, type Box, type Side } from './parts';
import { stagesIn } from './stages';
import { REACH } from './symbols';

/** The distance of two columns, and of two rows. */
export const COLUMN = 8;
export const ROW = 8;

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

const isRail = ({ supplies, grounds }: CircuitToDraw, w: string): boolean =>
  supplies.has(w) || grounds.has(w);

/** A transistor that swaps with another one between two halves, and whose gate then goes to another node. */
interface Twin {
  readonly of: number;
  /** Whether each of the two has its gate at the drain of the other one, as in a latch. */
  readonly isCrossed: boolean;
}

/** Two columns that stand around an axis, and how many parts of one match a part of the other. */
interface Matched {
  readonly columns: readonly [number, number];
  readonly parts: number;
}

/** The columns that swap between each two halves, one group for each axis. Each stage has its own axis, because
 *  the signal passes from one stage to the next. */
function matchedColumns(
  circuit: CircuitToDraw,
  parts: readonly DrawnPart[],
  home: readonly number[],
): Matched[][] {
  const place = new Map(parts.map((p, i) => [p.number, i]));
  return circuit.halves.flatMap((half) => {
    const stages = stagesIn(
      parts,
      half,
      (w) => isRail(circuit, w),
      (w) => circuit.ports.has(w),
    );
    const pairs = half.mates.flatMap(([a, b]) => {
      const [i, k] = [place.get(a), place.get(b)];
      if (i === undefined || k === undefined || home[i] === home[k]) return [];
      const stage = stages.get(parts[i]);
      const columns: [number, number] = [home[i], home[k]];
      return stage === undefined ? [] : [{ stage, columns }];
    });
    const keyOf = ({ columns: [i, k] }: { columns: readonly [number, number] }): string =>
      i < k ? `${i} ${k}` : `${k} ${i}`;
    return [...grouped(pairs, ({ stage }) => `${stage}`).values()].map((group) =>
      [...grouped(group, keyOf).values()].map((same) => ({
        columns: same[0].columns,
        parts: same.length,
      })),
    );
  });
}

/** Columns side by side from the left, by number. An order can leave out columns that still have to come on
 *  the right of it. */
export type Order = readonly number[];

/** A terminal on a node that is no rail. */
interface Terminal {
  readonly part: number;
  readonly column: number;
  /** Whether it stands at one side of its part. */
  readonly level: boolean;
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
  /** The boxes beside the columns. Each has a column of its own. A terminal of a box takes a side as a gate
   *  does, so it has a number too, from `first` on. These numbers follow those of the parts. */
  readonly boxes: readonly BesideColumn[];
  /** The column of each part and of each terminal of a box, and the row of each part. The first row is 1. */
  readonly home: readonly number[];
  readonly row: readonly number[];
  /** For each part, the ones that its gate faces, and its twin in the same row. A gate on a rail faces none. A
   *  terminal of a box faces everything on its node. */
  readonly faces: readonly (readonly number[])[];
  readonly twin: readonly (Twin | undefined)[];
  /** The side of a terminal of a box where it has no choice. */
  readonly set: readonly (Side | undefined)[];
  readonly matched: readonly (readonly Matched[])[];
  readonly stacks: readonly Stack[];
  /** The columns that would lie over each other at one place. Free ones never share a place. */
  readonly clashes: readonly (readonly [number, number])[];
  readonly wires: readonly Wire[];
  /** The nodes at the two ends of each bridge, where other parts are on both. */
  readonly bridges: readonly (readonly [Wire, Wire])[];
}

interface BesideColumn {
  readonly box: Box;
  readonly column: number;
  readonly first: number;
}

export function prepare(circuit: CircuitToDraw, symmetry: boolean): Prepared {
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

  // A box has a column without parts, and an order places it as it places the others.
  const beside = circuit.boxes.map((): Column => ({ parts: [], between: [], bias: false }));
  const placed = free.length + beside.length;
  const own = [...free, ...beside, ...centred];
  const number = new Map(own.map((c, i) => [c, i]));
  const parts = own.flatMap((c) => c.parts);
  let first = parts.length;
  const boxes = circuit.boxes.map((box, i): BesideColumn => {
    first += box.terminals.length;
    return { box, column: free.length + i, first: first - box.terminals.length };
  });
  const terminals = boxes.flatMap(({ box, column }) =>
    box.terminals.map((t) => ({ ...t, column })),
  );
  const home = [...own.flatMap((c, i) => c.parts.map(() => i)), ...terminals.map((t) => t.column)];
  const { rows, row } = rowsOf(circuit, parts);
  const index = new Map(parts.map((p, i) => [p, i]));

  const transistors = parts.filter(isTransistor);
  const numbers = (ps: readonly DrawnPart[]): number[] => ps.map((p) => index.get(p)!);
  const boxed = (w: string | undefined): number[] =>
    terminals.flatMap((t, i) => (t.node === w ? [parts.length + i] : []));
  const ending = (w: string | undefined): DrawnPart[] =>
    parts.filter((q) => q.upper === w || q.lower === w);
  const faces = parts.map((p) => {
    if (p.gate === undefined || isRail(circuit, p.gate)) return [];
    const gates = transistors.filter((q) => q !== p && q.gate === p.gate);
    if (gates.length) return numbers(gates);
    return [...numbers(ending(p.gate).filter((q) => q !== p)), ...boxed(p.gate)];
  });
  const met = terminals.map(({ node }, i) => [
    ...numbers([...ending(node), ...transistors.filter((q) => q.gate === node)]),
    ...boxed(node).filter((k) => k !== parts.length + i),
  ]);
  const usual = (w: string): Side | undefined =>
    supplies.has(w) ? 'top' : grounds.has(w) ? 'bottom' : undefined;
  const set = [
    ...parts.map(() => undefined),
    ...terminals.map(({ node, side }) => side ?? usual(node)),
  ];
  // One side of a mixer has two halves of its own. They come later in the list, and they decide.
  const twin: (Twin | undefined)[] = parts.map(() => undefined);
  const drawn = new Map(parts.map((p, i) => [p.number, i]));
  for (const [a, b] of circuit.halves.flatMap(({ mates }) => mates)) {
    const [i, j] = [drawn.get(a), drawn.get(b)];
    if (i === undefined || j === undefined || row[i] !== row[j]) continue;
    const [p, q] = [parts[i], parts[j]];
    if (p.gate === q.gate) continue;
    const isCrossed = p.gate === drainOf(q) && q.gate === drainOf(p);
    twin[i] = { of: j, isCrossed };
    twin[j] = { of: i, isCrossed };
  }

  const on = new Map<string, (Terminal & { readonly y: number })[]>();
  const put = (part: number, w: string, level: boolean, y: number): void => {
    if (isRail(circuit, w)) return;
    on.set(w, [...(on.get(w) ?? []), { part, column: home[part], level, y }]);
  };
  parts.forEach((p, part) => {
    const y = row[part] * ROW;
    put(part, p.upper, false, y - REACH);
    put(part, p.lower, false, y + REACH);
    if (p.gate !== undefined) put(part, p.gate, true, y);
  });
  const middle = ((rows + 1) * ROW) / 2;
  terminals.forEach(({ node }, i) => {
    const part = parts.length + i;
    put(part, node, set[part] !== 'top' && set[part] !== 'bottom', middle);
  });
  const wires = new Map(
    [...on].map(([w, terminals]): [string, Wire] => {
      const ys = terminals.map((t) => t.y).sort((a, b) => a - b);
      const port = ports.get(w);
      return [
        w,
        {
          terminals,
          joins: [...new Set(terminals.map((t) => t.column))].filter((c) => c < placed),
          height: last(ys) - ys[0],
          y: ys[ys.length >> 1],
          port: port && (port.input ? 'input' : 'output'),
        },
      ];
    }),
  );
  const stacks = own.map((c, i): Stack => {
    const box = boxes.find((b) => b.column === i);
    if (box) {
      // Its height is not known before its terminals have their sides, so about half of them count.
      const half = Math.max(ROW / 2, box.box.terminals.length / 2);
      const [top, end] = [middle - half, middle + half];
      return { top, end, bias: false, load: false, inputs: 0, outputs: 0 };
    }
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
      j > i && j >= placed && a.top < b.end && b.top < a.end ? [[i, j]] : [],
    ),
  );
  return {
    circuit,
    rows,
    columns: own.map((c) => numbers(c.parts)),
    free: placed,
    between: centred.map((c) => [number.get(c)!, around.get(c)!.map((o) => number.get(o)!)]),
    parts,
    boxes,
    home,
    row,
    faces: [...faces, ...met],
    twin,
    set,
    matched: symmetry ? matchedColumns(circuit, parts, home) : [],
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

/** The side of the gate of each part, and of each terminal of a box: towards what drives it or shares it. The
 *  gates of two twins look outwards, or at each other where each is on the drain of the other one. */
export function sidesOf({ home, faces, twin, set }: Prepared, x: Float64Array): (1 | -1)[] {
  return faces.map((near, i) => {
    if (set[i]) return set[i] === 'right' ? 1 : -1;
    const at = x[home[i]];
    const own = twin[i];
    const away = own ? at - x[home[own.of]] : 0;
    if (away) return away > 0 === own!.isCrossed ? -1 : 1;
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
    if (!s.bias && !s.inputs && !s.load) continue;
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
  // Matched columns stand around one axis. It is where most of their parts are, so tall branches hold it.
  let askew = 0;
  for (const group of matched) {
    const placed = group.filter(({ columns: [a, b] }) => x[a] < end && x[b] < end);
    const middles = placed.map(({ columns: [a, b], parts }) => ({ at: (x[a] + x[b]) / 2, parts }));
    middles.sort((a, b) => a.at - b.at);
    let left = sum(middles.map(({ parts }) => parts)) / 2;
    const axis = middles.find(({ parts }) => (left -= parts) < 0)?.at ?? 0;
    for (const { at } of middles) askew += Math.abs(at - axis);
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
/** What it costs for each column that a matched pair stands off its axis. Longer lines and more crossings
 *  rarely cost as much, so an amplifier keeps its symmetry whatever the names of its parts. */
const ASKEW = 100;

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
  const at = ({ part, column, level }: Terminal): number =>
    x[column] * COLUMN + (level && x[column] < end ? REACH * side[part] : 0);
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
    const pass = (c: number): void => {
      const cx = x[c] * COLUMN;
      if (cx <= lo || cx >= hi || x[c] >= end) return;
      if (w.y < stacks[c].top || w.y > stacks[c].end) return;
      if (!w.terminals.some((t) => at(t) === cx)) cost += PASS;
    };
    // Most lines are short, so only the columns between their ends are looked at.
    for (let i = Math.max(0, Math.floor(lo / COLUMN)); i < end && i * COLUMN < hi; i++)
      pass(order[i]);
    for (let c = free; c < stacks.length; c++) pass(c);
  }
  return cost;
}

/** How many orders the search keeps at each step, each of other columns. A circuit with many columns keeps
 *  fewer, so that its search calculates about `EFFORT` estimates. */
const KEPT = 30;
const EFFORT = 15000;
/** From how many whole orders the search goes on to their neighbours. */
const STARTS = 4;

/** An order and its estimate. */
interface Priced {
  readonly order: Order;
  readonly cost: number;
}
const cheapest = (all: Iterable<Priced>): Priced[] => [...all].sort((a, b) => a.cost - b.cost);

/** The neighbours of an order. One column stands at another place, or two columns change places. Some columns side
 *  by side can also turn around, which keeps the axes in them. With many columns, only places that are near each
 *  other count. */
function neighbours(order: Order): Order[] {
  const far = Math.max(2, EFFORT / 4 / order.length);
  return order.flatMap((c, i) => {
    const others = order.filter((o) => o !== c);
    return others.flatMap((d, j) => {
      const at = j < i ? j : j + 1;
      if (Math.abs(at - i) > far) return [];
      const moved = [...others.slice(0, at), c, ...others.slice(at)];
      const swapped = order.map((o) => (o === c ? d : o === d ? c : o));
      if (at < i + 3) return [moved, swapped];
      const turned = [
        ...order.slice(0, i),
        ...order.slice(i, at + 1).reverse(),
        ...order.slice(at + 1),
      ];
      return [moved, swapped, turned];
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
 * stays, and of those the ones with the lowest estimates. From each of the best whole orders, the search
 * then takes the neighbour with the lowest estimate, again and again, until none is lower.
 */
export function ordersOf(p: Prepared): Orders {
  let kept: Priced[] = [{ order: [], cost: 0 }];
  const width = Math.max(1, Math.min(KEPT, Math.floor((2 * EFFORT) / p.free ** 2)));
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
    kept = cheapest(best.values()).slice(0, width);
  }

  const known = new Map(kept.map((o) => [o.order.join(), o]));
  const priced = (order: Order): Priced => {
    const key = order.join();
    let o = known.get(key);
    if (!o) known.set(key, (o = { order, cost: estimate(p, order) }));
    return o;
  };
  for (let at of kept.slice(0, STARTS))
    for (let better = true; better && known.size < EFFORT;) {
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
