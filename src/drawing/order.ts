// The order of the columns of a drawing, the row of each part and the side of each gate. An estimate of
// the lines finds the orders that are worth drawing. Pure; zero DOM.

import { isTransistor, type CircuitToDraw, type Column, type DrawnPart } from './circuit';
import { isPair, matchesOf, type Match, type PlacedTransistor } from '../sheet/matched';
import { REACH } from './symbols';

/** The distance of two columns, and of two rows. */
export const COLUMN = 8;
export const ROW = 8;

export const last = <T>(xs: readonly T[]): T => xs[xs.length - 1];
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
function matchedColumns(circuit: CircuitToDraw): [Column, Column][][] {
  const home = new Map(circuit.columns.flatMap((c) => c.parts.map((p) => [p, c] as const)));
  const on = [...home.keys()].filter(isTransistor);
  const placed = on.map(placedOf);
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
      g
        .map((m): [Column, Column] => [home.get(on[m.a])!, home.get(on[m.b])!])
        .filter(([x, y]) => x !== y),
    )
    .filter((g) => g.length > 0);
}

/** What the estimate reads of a circuit, prepared once. */
export interface Prepared {
  readonly circuit: CircuitToDraw;
  readonly rows: number;
  /** The first and the last row that each part can stand in, from 1. */
  readonly range: ReadonlyMap<DrawnPart, readonly [number, number]>;
  /** For each transistor, the parts that its gate faces, and those that can pair with it. */
  readonly faces: ReadonlyMap<DrawnPart, readonly DrawnPart[]>;
  readonly twins: ReadonlyMap<DrawnPart, readonly DrawnPart[]>;
  readonly matched: readonly (readonly (readonly [Column, Column])[])[];
  readonly free: readonly Column[];
  readonly centred: readonly Column[];
}

export function prepare(circuit: CircuitToDraw): Prepared {
  const { columns } = circuit;
  const parts = columns.flatMap((c) => c.parts);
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
  const transistors = parts.filter(isTransistor);
  const faces = new Map<DrawnPart, DrawnPart[]>();
  const twins = new Map<DrawnPart, DrawnPart[]>();
  for (const p of transistors) {
    const gates = transistors.filter((q) => q !== p && q.gate === p.gate);
    const drives = parts.filter((q) => q !== p && (q.upper === p.gate || q.lower === p.gate));
    faces.set(p, gates.length ? gates : drives);
    twins.set(
      p,
      transistors.filter((q) => q !== p && outward(circuit, p, q)),
    );
  }
  const rows = Math.max(1, ...parts.map((p) => over.get(p)! + under.get(p)! - 1));
  return {
    circuit,
    rows,
    range: new Map(parts.map((p) => [p, [over.get(p)!, rows - under.get(p)! + 1] as const])),
    faces,
    twins,
    matched: matchedColumns(circuit),
    free: columns.filter((c) => !c.between.length),
    centred: columns.filter((c) => c.between.length),
  };
}

/** The row of each part: a p-channel transistor as high as it can stand, an n-channel one as low. */
export function rowsOf({ circuit, range }: Prepared): Map<DrawnPart, number> {
  const out = new Map<DrawnPart, number>();
  for (const { parts } of circuit.columns)
    parts.forEach((p) => {
      const [first, end] = range.get(p)!;
      const high =
        p.kind === 'p' || p.kind === 'C' || (p.kind !== 'n' && circuit.supplies.has(p.upper));
      out.set(p, high ? first : end);
    });
  // Where a bias column leaves a transistor room to move, it stands level with the gates that it sets.
  const gated = circuit.columns.filter((c) => !c.bias).flatMap((c) => c.parts);
  for (const { parts, bias } of circuit.columns)
    if (bias)
      parts.forEach((p, i) => {
        const [first, end] = range.get(p)!;
        const level = gated.find((q) => q.gate !== undefined && q.gate === p.gate);
        const at = level && out.get(level)!;
        if (at === undefined || at < first || at > end) return;
        const [over, under] = [parts[i - 1], parts[i + 1]];
        if ((!over || out.get(over)! < at) && (!under || out.get(under)! > at)) out.set(p, at);
      });
  return out;
}

/** The place of each column in an order of the free ones, in columns from 0. */
export function across({ centred }: Prepared, order: readonly Column[]): Map<Column, number> {
  const x = new Map(order.map((c, i) => [c, i]));
  const mid = (c: Column, open: ReadonlySet<Column>): number => {
    const had = x.get(c);
    if (had !== undefined) return had;
    const around = c.between.filter((s) => !open.has(s)).map((s) => mid(s, new Set([...open, s])));
    const at = around.length ? sum(around) / around.length : order.length;
    x.set(c, at);
    return at;
  };
  for (const c of centred) mid(c, new Set([c]));
  return x;
}

/** The side of each gate: towards what drives it or shares it, and outwards in a differential pair. */
export function sidesOf(
  { faces, twins }: Prepared,
  x: ReadonlyMap<DrawnPart, number>,
  row: ReadonlyMap<DrawnPart, number>,
): Map<DrawnPart, 1 | -1> {
  const out = new Map<DrawnPart, 1 | -1>();
  for (const [p, near] of faces) {
    const at = x.get(p)!;
    let pull = 0;
    for (const q of near) pull += Math.sign(x.get(q)! - at);
    const twin = twins.get(p)!.find((q) => row.get(q) === row.get(p));
    out.set(p, ((twin && Math.sign(at - x.get(twin)!)) || Math.sign(pull) || -1) as 1 | -1);
  }
  return out;
}

/** What an order of the columns costs where it departs from the usual one: bias on the left, and the
 *  signal from the inputs on the left to the outputs on the right. */
export function unusual({ circuit, matched }: Prepared, at: ReadonlyMap<Column, number>): number {
  const all = [...at];
  const inside = all.flatMap(([c, x]) =>
    c.bias ? all.filter(([o, ox]) => !o.bias && ox < x) : [],
  );
  const into: number[] = [];
  const out: number[] = [];
  for (const [c, x] of all)
    for (const p of c.parts) {
      if (p.gate !== undefined && circuit.ports.get(p.gate)?.input) into.push(x);
      for (const w of [p.upper, p.lower]) if (circuit.ports.get(w)?.input === false) out.push(x);
    }
  // A capacitor to a rail stands outside the transistors that it loads.
  const load = (c: Column): boolean => c.parts.every((p) => p.kind === 'C');
  const enclosed = all.map(([c, x]) => {
    if (!load(c)) return 0;
    const others = all.filter(([o]) => !load(o) && !o.bias).map(([, ox]) => Math.sign(ox - x));
    return Math.min(others.filter((d) => d < 0).length, others.filter((d) => d > 0).length);
  });
  // Matched columns stand around one axis.
  const askew = matched.map((group) => {
    const middles = group.map(([a, b]) => (at.get(a)! + at.get(b)!) / 2).sort((a, b) => a - b);
    return sum(middles.map((x) => Math.abs(x - middles[middles.length >> 1])));
  });
  const back = into.flatMap((i) => out.filter((o) => o < i)).length;
  return (
    BIAS_INSIDE * inside.length +
    LOAD_INSIDE * sum(enclosed) +
    ASKEW * sum(askew) +
    BACKWARDS * (back / (into.length * out.length || 1))
  );
}
const BIAS_INSIDE = 24;
const BACKWARDS = 80;
const LOAD_INSIDE = 20;
const ASKEW = 12;

/** What two parts at one place cost. */
const OVERLAP = 1e6;

/** An estimate of what the lines of an order cost: how far each node reaches, and how many columns
 *  its line passes. */
function estimate(
  p: Prepared,
  order: readonly Column[],
  row: ReadonlyMap<DrawnPart, number>,
): number {
  const { circuit } = p;
  const at = across(p, order);
  const x = new Map<DrawnPart, number>();
  for (const [c, cx] of at) for (const q of c.parts) x.set(q, cx * COLUMN);
  const side = sidesOf(p, x, row);
  const pins = new Map<string, [number, number][]>();
  const put = (w: string, px: number, py: number): void => {
    if (circuit.supplies.has(w) || circuit.grounds.has(w)) return;
    const list = pins.get(w);
    if (list) list.push([px, py]);
    else pins.set(w, [[px, py]]);
  };
  const spans: { x: number; top: number; end: number }[] = [];
  let cost = unusual(p, at);
  for (const [c, cx] of at) {
    const px = cx * COLUMN;
    const ys = c.parts.map((q) => row.get(q)! * ROW);
    const top = circuit.supplies.has(c.parts[0].upper) ? 0 : Math.min(...ys) - REACH;
    const end = circuit.grounds.has(last(c.parts).lower)
      ? (p.rows + 1) * ROW
      : Math.max(...ys) + REACH;
    spans.push({ x: px, top, end });
    for (const q of c.parts) {
      const y = row.get(q)! * ROW;
      put(q.upper, px, y - REACH);
      put(q.lower, px, y + REACH);
      if (q.gate !== undefined) put(q.gate, px + REACH * side.get(q)!, y);
    }
  }
  for (let i = 0; i < spans.length; i++)
    for (let j = i + 1; j < spans.length; j++) {
      const [a, b] = [spans[i], spans[j]];
      if (Math.abs(a.x - b.x) < COLUMN && a.top < b.end && b.top < a.end) cost += OVERLAP;
    }
  for (const run of circuit.bridges) {
    const [a, z] = [pins.get(run[0].upper), pins.get(last(run).lower)];
    if (!a || !z) continue;
    cost += Math.min(...a.flatMap(([ax]) => z.map(([zx]) => Math.abs(ax - zx) || COLUMN)));
  }
  const right = (order.length - 1) * COLUMN;
  for (const [w, list] of pins) {
    const xs = list.map(([a]) => a);
    const ys = list.map(([, b]) => b).sort((a, b) => a - b);
    let [lo, hi] = [Math.min(...xs), Math.max(...xs)];
    const y = ys[ys.length >> 1];
    const port = circuit.ports.get(w);
    if (port) {
      const [toLeft, toRight] = [lo + COLUMN, right - hi + COLUMN];
      if (port.input ? toLeft <= toRight : toLeft + 2 * COLUMN < toRight) lo = -COLUMN;
      else hi = right + COLUMN;
    }
    cost += hi - lo + (last(ys) - ys[0]);
    for (const s of spans)
      if (s.x > lo && s.x < hi && y >= s.top && y <= s.end && !xs.includes(s.x)) cost += 8;
  }
  return cost;
}

/** From how many orders the search for the best one starts. */
const STARTS = 5;

/** The orders of the free columns with the lowest estimates, the best first. */
export function bestOrders(
  p: Prepared,
  row: ReadonlyMap<DrawnPart, number>,
  count: number,
): Column[][] {
  const { free } = p;
  const found: { order: Column[]; cost: number }[] = [];
  const seen = new Map<string, number>();
  const index = new Map(free.map((c, i) => [c, i]));
  const costOf = (order: Column[]): number => {
    const key = order.map((c) => index.get(c)).join();
    let cost = seen.get(key);
    if (cost === undefined) {
      seen.set(key, (cost = estimate(p, order, row)));
      found.push({ order, cost });
    }
    return cost;
  };
  if (free.length <= 5) {
    const all = (done: Column[], rest: readonly Column[]): void => {
      if (!rest.length) costOf(done);
      rest.forEach((c) =>
        all(
          [...done, c],
          rest.filter((q) => q !== c),
        ),
      );
    };
    all([], free);
  } else {
    // From each start, move one column at a time to where the estimate falls the most.
    const turned = (k: number): Column[] => [...free.slice(k), ...free.slice(0, k)];
    for (let i = 0; i < STARTS; i++) {
      let order = turned(Math.floor((i * free.length) / STARTS));
      let cost = costOf(order);
      for (let better = true; better;) {
        better = false;
        let next = order;
        for (let i = 0; i < order.length; i++)
          for (let j = 0; j < order.length; j++) {
            if (i === j) continue;
            const moved = [...order];
            const [c] = moved.splice(i, 1);
            moved.splice(j, 0, c);
            const swapped = [...order];
            [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
            for (const o of [moved, swapped]) {
              const k2 = costOf(o);
              if (k2 < cost) {
                cost = k2;
                next = o;
                better = true;
              }
            }
          }
        order = next;
      }
    }
  }
  const least = Math.min(...found.map((f) => f.cost));
  return found
    .filter((f) => f.cost < least + OVERLAP / 2)
    .sort((a, b) => a.cost - b.cost)
    .slice(0, count)
    .map((f) => f.order);
}
