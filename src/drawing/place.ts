// The places of the parts of a drawing: the columns side by side, each part in its row, and the parts that
// lie between two columns. The caller finds the lines of each layout (route.ts) and keeps the best. Pure;
// zero DOM.

import { isTransistor, type CircuitToDraw, type Column, type DrawnPart } from './circuit';
import { EDGE, MARGIN, apart, framed, type Placed } from './keep';
import {
  COLUMN,
  ROW,
  across,
  bestOrders,
  last,
  outward,
  prepare,
  rowsOf,
  sidesOf,
  unusual,
  type Prepared,
} from './order';
import { LETTER, REACH, nameBox, type PlacedPart } from './symbols';

/** How wide a gap gets for the names in it. */
const MOST = 18;

export interface Layout extends Placed {
  /** What the places cost to read beside their lines: an unusual order of the columns, and a
   *  differential pair that is not a mirror image. */
  readonly cost: number;
}

/** How far a part and its name reach to one side of its middle, and the name of its gate node where
 *  nothing else in the drawing meets that node. */
function reachOf({ faces }: Prepared, p: DrawnPart, side: 1 | -1, to: 1 | -1): number {
  const name = nameBox({ part: p, x: 0, y: 0, side });
  const alone = p.gate !== undefined && !faces.get(p)!.length;
  const gate =
    p.gate === undefined || side !== to ? 1 : REACH + 1 + (alone ? p.gate.length * LETTER : 0);
  return Math.max(gate, to === 1 ? name.x2 : -name.x1);
}

/** The places of the parts of a layout that stand in columns: the column of each, counted from 0, its row
 *  and the side of its gate. */
interface Standing {
  readonly step: ReadonlyMap<DrawnPart, number>;
  readonly row: ReadonlyMap<DrawnPart, number>;
  readonly side: ReadonlyMap<DrawnPart, 1 | -1>;
}

/** A run of parts that lies down in a gap between two columns. Gap 0 is on the left of all columns. */
interface Lying {
  readonly run: readonly DrawnPart[];
  readonly gap: number;
  readonly y: number;
  readonly turned: 1 | -1;
}

const yOf = (row: number): number => EDGE + ROW * (row - 1);

/** The gap and the height of each bridge: near what it connects, and between two rows. */
function bridgesOf(p: Prepared, gaps: number, { step, row, side }: Standing): Lying[] {
  const { circuit, rows } = p;
  const pinsOf = (w: string): { x: number; y: number }[] =>
    [...step].flatMap(([q, x]) => {
      const y = yOf(row.get(q)!);
      return [
        ...(q.upper === w ? [{ x, y: y - REACH }] : []),
        ...(q.lower === w ? [{ x, y: y + REACH }] : []),
        ...(q.gate === w ? [{ x: x + (REACH / COLUMN) * side.get(q)!, y }] : []),
      ];
    });
  const lanes = Array.from({ length: rows + 1 }, (_, r) => [
    yOf(r) + ROW / 2 + 1,
    yOf(r) + ROW / 2,
  ]).flat();
  const free = lanes.filter((y) => y >= REACH && y <= yOf(rows) + EDGE - REACH);
  const out: Lying[] = [];
  for (const run of circuit.bridges) {
    const [as, zs] = [pinsOf(run[0].upper), pinsOf(last(run).lower)];
    // An end that touches nothing else goes to a port, so it lies on the outside.
    const away = [{ x: as.length ? gaps : -1, y: yOf(1) }];
    let best: Lying = { run, gap: gaps, y: yOf(1), turned: 1 };
    let least = Infinity;
    for (const a of as.length ? as : away)
      for (const z of zs.length ? zs : away)
        for (let gap = 0; gap <= gaps; gap++)
          for (const y of free) {
            if (out.some((l) => l.gap === gap && Math.abs(l.y - y) < 2 * REACH)) continue;
            const x = gap - 0.5;
            const cost =
              COLUMN * (Math.abs(a.x - x) + Math.abs(z.x - x)) +
              Math.abs(a.y - y) +
              Math.abs(z.y - y) +
              (gap === 0 || gap === gaps ? OUTSIDE : 0);
            if (cost >= least) continue;
            least = cost;
            best = { run, gap, y, turned: a.x <= z.x ? 1 : -1 };
          }
    out.push(best);
  }
  return out;
}
/** What it costs a bridge to lie outside all columns. */
const OUTSIDE = 4;

/** The places for one order of the columns. */
function layOut(
  p: Prepared,
  order: readonly Column[],
  row: ReadonlyMap<DrawnPart, number>,
): Layout {
  const { circuit, rows } = p;
  const steps = across(p, order);
  const step = new Map<DrawnPart, number>();
  for (const [c, cx] of steps) for (const q of c.parts) step.set(q, cx);
  const side = sidesOf(p, step, row);
  const laid = bridgesOf(p, order.length, { step, row, side });

  // Two names in one gap stand side by side, with a bridge between them.
  const reach = (at: number, s: 1 | -1): number =>
    Math.max(
      0,
      ...[...step].flatMap(([q, sx]) => (sx === at ? [reachOf(p, q, side.get(q) ?? -1, s)] : [])),
    );
  const long = (gap: number): number =>
    Math.max(0, ...laid.filter((l) => l.gap === gap).map((l) => 2 * REACH * l.run.length));
  const beside = order.map((_, i) => ({ left: reach(i, -1), right: reach(i, 1) }));
  const wide = Array.from({ length: order.length + 1 }, (_, i) => {
    const names = (beside[i - 1]?.right ?? 0) + (beside[i]?.left ?? 0);
    if (long(i)) return Math.ceil(names + long(i) + 1);
    return i && i < order.length ? Math.ceil(Math.min(MOST, names + 1)) : 0;
  });
  const xs: number[] = [];
  let x = MARGIN + (wide[0] ? wide[0] - 2 : 0);
  order.forEach((_, i) => {
    if (i) x += Math.max(COLUMN, wide[i]);
    xs.push(x);
  });
  const place = (cx: number): number => {
    const [a, b] = [Math.floor(cx), Math.ceil(cx)];
    if (a < 0 || b >= xs.length) return x + COLUMN;
    return Math.round(xs[a] + (xs[b] - xs[a]) * (cx - a));
  };
  const parts: PlacedPart[] = [...step].map(([q, sx]) => ({
    part: q,
    x: place(sx),
    y: yOf(row.get(q)!),
    side: side.get(q) ?? -1,
  }));
  for (const { run, gap, y, turned } of laid) {
    const from = gap === 0 ? MARGIN - 2 : xs[gap - 1];
    const to = gap === order.length ? from + wide[gap] : gap === 0 ? xs[0] : xs[gap];
    const mid = Math.round(
      (from + to + (beside[gap - 1]?.right ?? 0) - (beside[gap]?.left ?? 0)) / 2,
    );
    run.forEach((q, i) => {
      const k = (i - (run.length - 1) / 2) * 2 * REACH * turned;
      parts.push({ part: q, x: mid + k, y, side: -1, turned });
    });
  }
  const outer = Math.max(x, ...parts.map((q) => q.x));
  const width = outer + MARGIN + (wide[order.length] ? 2 : 0) + 1;
  return {
    ...framed(apart([], parts), width, yOf(rows) + EDGE + 1),
    cost: unusual(p, steps) + unevenPairs(circuit, parts),
  };
}

/** The places of the parts for the orders of the columns with the lowest estimates. */
export function layouts(circuit: CircuitToDraw, count: number): Layout[] {
  const p = prepare(circuit);
  const row = rowsOf(p);
  return bestOrders(p, row, count).map((order) => layOut(p, order, row));
}

/** The same places with the gate of one part on its other side. */
export function mirrored(circuit: CircuitToDraw, l: Layout, part: DrawnPart): Layout {
  const parts = l.parts.map((q) => (q.part === part ? { ...q, side: -q.side as 1 | -1 } : q));
  const cost = l.cost - unevenPairs(circuit, l.parts) + unevenPairs(circuit, parts);
  return { ...l, parts, cost };
}

/** The cost of each differential pair whose two gates look the same way. */
function unevenPairs(circuit: CircuitToDraw, parts: readonly PlacedPart[]): number {
  const on = parts.filter((p) => isTransistor(p.part));
  const uneven = on.filter((a, i) =>
    on.some((b, j) => j > i && a.side === b.side && outward(circuit, a.part, b.part)),
  );
  return UNEVEN * uneven.length;
}
const UNEVEN = 25;
