// The places of the parts of a drawing: the columns side by side, each part in its row, and the parts that
// lie between two columns. The caller finds the lines of each layout (route.ts) and keeps the best. Pure;
// zero DOM.

import { isTransistor, last, type CircuitToDraw, type DrawnPart } from './circuit';
import { EDGE, MARGIN, apart, framed, type Placed } from './keep';
import {
  COLUMN,
  ROW,
  ordersOf,
  outward,
  placesOf,
  prepare,
  sidesOf,
  unusual,
  type Order,
  type Prepared,
} from './order';
import type { Tight } from './route';
import { LETTER, REACH, nameBox, type PlacedPart } from './symbols';

/** How wide a gap gets for names in different rows. Names in one row always have their room. */
const MOST = 18;

export interface Layout extends Placed {
  readonly order: Order;
  /** The side of the gate of each part in a column, by the number of the part. */
  readonly side: readonly (1 | -1)[];
  /** How much wider than usual each gap is. Gap 0 is on the left of all columns. */
  readonly room: readonly number[];
  /** Where the columns of the order stand. */
  readonly xs: readonly number[];
  /** What the places cost to read beside their lines: an unusual order of the columns, and a
   *  differential pair that is not a mirror image. */
  readonly cost: number;
}

/** How far a part and its name reach to one side of its middle, and the name of its gate node where
 *  nothing else in the drawing meets that node. */
function reachOf({ parts, faces }: Prepared, i: number, side: 1 | -1, to: 1 | -1): number {
  const part = parts[i];
  const name = nameBox({ part, x: 0, y: 0, side });
  const alone = part.gate !== undefined && !faces[i].length;
  const gate =
    part.gate === undefined || side !== to
      ? 1
      : REACH + 1 + (alone ? part.gate.length * LETTER : 0);
  return Math.max(gate, to === 1 ? name.x2 : -name.x1);
}

/** A run of parts that lies down in a gap between two columns. Gap 0 is on the left of all columns. */
interface Lying {
  readonly run: readonly DrawnPart[];
  readonly gap: number;
  readonly y: number;
  readonly turned: 1 | -1;
}

/** How far apart the parts of a run stand: end to end, or as far as their names need. */
const pitchOf = (run: readonly DrawnPart[]): number =>
  2 * Math.max(REACH, ...run.map((p) => Math.ceil((p.name.length * LETTER) / 2)));

const yOf = (row: number): number => EDGE + ROW * (row - 1);

/** The gap and the height of each bridge: near what it connects, and between two rows. */
function bridgesOf(
  p: Prepared,
  gaps: number,
  steps: Float64Array,
  side: readonly (1 | -1)[],
): Lying[] {
  const { circuit, rows, parts, home, row } = p;
  const pinsOf = (w: string): { x: number; y: number }[] =>
    parts.flatMap((q, i) => {
      const [x, y] = [steps[home[i]], yOf(row[i])];
      return [
        ...(q.upper === w ? [{ x, y: y - REACH }] : []),
        ...(q.lower === w ? [{ x, y: y + REACH }] : []),
        ...(q.gate === w ? [{ x: x + (REACH / COLUMN) * side[i], y }] : []),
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

/** The places for one order of the columns. Each gate is on its usual side and each gap has its usual
 *  width, unless they are given. */
function layOut(
  p: Prepared,
  { order, side: given, room = [] }: { order: Order } & Partial<Pick<Layout, 'side' | 'room'>>,
): Layout {
  const { circuit, rows, columns, row } = p;
  const steps = placesOf(p, order);
  const side = given ?? sidesOf(p, steps);
  const more = (gap: number): number => room[gap] ?? 0;
  const laid = bridgesOf(p, order.length, steps, side);

  // Two names in one gap stand side by side, with a bridge between them.
  const standing = order.map((_, at) => columns.flatMap((c, i) => (steps[i] === at ? c : [])));
  const reach = (at: number, s: 1 | -1, inRow?: number): number => {
    const parts = standing[at].filter((q) => inRow === undefined || row[q] === inRow);
    return Math.max(0, ...parts.map((q) => reachOf(p, q, side[q], s)));
  };
  const long = (gap: number): number =>
    Math.max(0, ...laid.filter((l) => l.gap === gap).map((l) => pitchOf(l.run) * l.run.length));
  const beside = order.map((_, i) => ({ left: reach(i, -1), right: reach(i, 1) }));
  const wide = Array.from({ length: order.length + 1 }, (_, i) => {
    const names = (beside[i - 1]?.right ?? 0) + (beside[i]?.left ?? 0);
    if (long(i)) return Math.ceil(names + long(i) + 1);
    if (!i || i === order.length) return 0;
    const inRow = Array.from(
      { length: rows },
      (_, r) => reach(i - 1, 1, r + 1) + reach(i, -1, r + 1),
    );
    return Math.ceil(Math.max(Math.min(MOST, names + 1), ...inRow.map((n) => n + 1)));
  });
  const xs: number[] = [];
  let x = MARGIN + (wide[0] ? wide[0] - 2 : 0) + more(0);
  order.forEach((_, i) => {
    if (i) x += Math.max(COLUMN, wide[i]) + more(i);
    xs.push(x);
  });
  const place = (cx: number): number => {
    const [a, b] = [Math.floor(cx), Math.ceil(cx)];
    if (a < 0 || b >= xs.length) return x + COLUMN;
    return Math.round(xs[a] + (xs[b] - xs[a]) * (cx - a));
  };
  const inOrder = [...order, ...p.between.map(([c]) => c)];
  const parts: PlacedPart[] = inOrder.flatMap((c) =>
    columns[c].map((q) => ({
      part: p.parts[q],
      x: place(steps[c]),
      y: yOf(row[q]),
      side: side[q],
    })),
  );
  for (const { run, gap, y, turned } of laid) {
    const from = gap === 0 ? MARGIN - 2 : xs[gap - 1];
    const to = gap === order.length ? from + wide[gap] : gap === 0 ? xs[0] : xs[gap];
    const mid = Math.round(
      (from + to + (beside[gap - 1]?.right ?? 0) - (beside[gap]?.left ?? 0)) / 2,
    );
    run.forEach((q, i) => {
      const k = (i - (run.length - 1) / 2) * pitchOf(run) * turned;
      parts.push({ part: q, x: mid + k, y, side: -1, turned });
    });
  }
  const outer = Math.max(x, ...parts.map((q) => q.x));
  const width = outer + MARGIN + (wide[order.length] ? 2 : 0) + more(order.length) + 1;
  return {
    ...framed(apart([], parts), width, yOf(rows) + EDGE + 1),
    order,
    side,
    room,
    xs,
    cost: unusual(p, steps, order.length) + unevenPairs(circuit, parts),
  };
}

/** The layouts that are worth drawing. It gives each order of the columns once. */
export interface Layouts {
  /** Those with the lowest estimates, the best first. */
  readonly best: (count: number) => Layout[];
  /** Those with the lowest estimates in which one column moves, or two change places. */
  readonly near: (layout: Layout, count: number) => Layout[];
  /** One for each transistor: the layout with its gate on the other side. */
  readonly mirrored: ReadonlyArray<(layout: Layout) => Layout>;
  /** The layout with more room in the gaps where names have too little. */
  readonly wider: (layout: Layout, tight: readonly Tight[]) => Layout;
}

export function layoutsOf(circuit: CircuitToDraw): Layouts {
  const p = prepare(circuit);
  const orders = ordersOf(p);
  const layOutAll = (all: readonly Order[]): Layout[] => all.map((order) => layOut(p, { order }));
  return {
    best: (count) => layOutAll(orders.best(count)),
    near: ({ order }, count) => layOutAll(orders.near(order, count)),
    mirrored: p.parts.flatMap((part, i) => {
      const turn = (s: 1 | -1, j: number): 1 | -1 => (j === i ? (-s as 1 | -1) : s);
      return isTransistor(part) ? [(l) => layOut(p, { ...l, side: l.side.map(turn) })] : [];
    }),
    wider: (l, tight) => {
      const room = Array.from({ length: l.order.length + 1 }, (_, gap) => {
        const here = tight.filter((t) => l.xs.filter((x) => x <= t.x).length === gap);
        return (l.room[gap] ?? 0) + Math.max(0, ...here.map((t) => t.by));
      });
      return layOut(p, { ...l, room });
    },
  };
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
