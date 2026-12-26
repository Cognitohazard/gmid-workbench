// The places of the parts of a drawing: the columns side by side, each part in its row, and the parts that
// lie between two columns. The caller finds the lines of each layout (route.ts) and keeps the best. Pure;
// zero DOM.

import { last, type CircuitToDraw, type DrawnPart } from './circuit';
import { grouped } from './grouped';
import { isTransistor } from './parts';
import { EDGE, MARGIN, PORT_GAP, apart, framed, type Placed } from './keep';
import {
  COLUMN,
  ROW,
  ordersOf,
  placesOf,
  prepare,
  sidesOf,
  sum,
  unusual,
  type Order,
  type Prepared,
} from './order';
import type { Box, Side } from './parts';
import type { Tight } from './route';
import {
  REACH,
  BOX,
  boxShape,
  extentOf,
  lyingLong,
  nameBox,
  shapeBetween,
  type BoxShape,
  type Place,
  type PlacedPart,
} from './symbols';
import { widthOf } from './text';

/** How wide a gap gets for names in different rows. Names in one row always have their room. */
const MOST = 18;

export interface Layout extends Placed {
  readonly order: Order;
  /** The side of the gate of each part in a column, and of each terminal of a box beside the columns, by
   *  its number. */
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
  const shape = shapeBetween(part);
  if (shape) return shape.w + 2;
  const name = nameBox({ part, x: 0, y: 0, side });
  const alone = part.gate !== undefined && !faces[i].length;
  const gate =
    part.gate === undefined || side !== to
      ? 1
      : REACH + 1 + (alone ? widthOf(part.gate, 'node') : 0);
  return Math.max(gate, to === 1 ? name.x2 : -name.x1);
}

/** A run of parts that lies down in a gap between two columns and under a row. Gap 0 is on the left of all
 *  columns, and row 0 is over the first row. */
interface Lying {
  readonly run: readonly DrawnPart[];
  readonly gap: number;
  readonly row: number;
  /** How far under the row it lies, where it is alone there. */
  readonly under: number;
  readonly turned: 1 | -1;
}

/** How far apart the parts of a run stand: end to end, or as far as their names need with a step between. A
 *  port between two of them has a line of its own, which needs a step too. */
const pitchOf = ({ ports }: CircuitToDraw, run: readonly DrawnPart[]): number => {
  const half = (p: DrawnPart): number => {
    const shape = shapeBetween(p, 1);
    return shape ? shape.w + 1 : Math.ceil((lyingLong(p) + 1) / 2);
  };
  const isTapped = run.slice(1).some((p) => ports.has(p.upper));
  return 2 * Math.max(isTapped ? REACH + 1 : REACH, ...run.map(half));
};
/** How far a run that lies down reaches up to its names, and down. The gate of a transistor is at the lower
 *  side, with its line under it, or with the bar and the name of ground. Over another run, the name of the gate
 *  can stand there in place of a line. */
const heightOf = (
  { grounds }: CircuitToDraw,
  run: readonly DrawnPart[],
  isOver: boolean,
): [up: number, down: number] => {
  const boxes = run.map((p) => (shapeBetween(p, 1)?.h ?? 0) + 1);
  const gates = run.map(({ gate }) =>
    gate === undefined ? 0 : grounds.has(gate) || isOver ? REACH + 3 : REACH + 1,
  );
  return [Math.max(2, ...boxes), Math.max(...gates, ...boxes)];
};

/** The height of each row, by its number. Row 0 is over the first one. */
type Rows = readonly number[];
const usualRows = (rows: number): Rows =>
  Array.from({ length: rows + 1 }, (_, row) => EDGE + ROW * (row - 1));

/** The heights of the rows, and of the runs that lie down. Runs in one gap under one row lie under one
 *  another. The next row stands lower where they need the room, as a gap grows for the names in it. */
function heightsOf(
  { circuit, rows, columns, row }: Prepared,
  steps: Float64Array,
  laid: readonly Lying[],
): { rowAt: Rows; laidAt: ReadonlyMap<Lying, number> } {
  /** Whether a part stands in the middle of a gap, as a tail current does. */
  const isTaken = (gap: number, r: number): boolean =>
    columns.some((c, i) => steps[i] === gap - 0.5 && c.some((q) => row[q] === r));
  const rowAt = [EDGE - ROW];
  const laidAt = new Map<Lying, number>();
  for (let r = 0; r <= rows; r++) {
    let next = rowAt[r] + ROW;
    for (const stack of grouped(
      laid.filter((l) => l.row === r),
      (l) => `${l.gap}`,
    ).values()) {
      const [{ gap, under }] = stack;
      const [over, below] = [isTaken(gap, r), isTaken(gap, r + 1)];
      if (stack.length === 1 && !over && !below) {
        laidAt.set(stack[0], rowAt[r] + under);
        continue;
      }
      let y = rowAt[r] + (over ? REACH + 1 : 0);
      for (const l of stack) {
        const [up, down] = heightOf(circuit, l.run, l !== stack[stack.length - 1]);
        laidAt.set(l, y + up + 1);
        y += up + 1 + down;
      }
      next = Math.max(next, y + 1 + (below ? REACH + 1 : 0));
    }
    rowAt.push(next);
  }
  return { rowAt, laidAt };
}

/** The first and the last row of the ports at the edge that usually has the most of them, around the middle
 *  of the drawing. A few rows of parts with many inputs are lower than those ports. */
function portRows({ ports }: CircuitToDraw, rowAt: Rows, rows: number): [number, number] {
  const inputs = [...ports.values()].filter((p) => p.input).length;
  const reach = ((Math.max(inputs, ports.size - inputs) - 1) * PORT_GAP) / 2;
  const middle = (rowAt[1] + rowAt[rows]) / 2;
  return [middle - reach, middle + reach];
}

/** A box beside the columns, in a column of its own. */
interface Beside {
  readonly box: Box;
  readonly column: number;
  readonly y: number;
  readonly shape: BoxShape;
}

/** The heights at which a line from the side meets a node in the nearest column that has it. */
type Reached = readonly [from: number, to: number];

/** The boxes with their terminals at the given sides. The terminals have the order of what they connect to,
 *  from top to bottom, and a box stands where most of its lines go straight to the side. */
function besideOf(
  p: Prepared,
  side: readonly (1 | -1)[],
  steps: Float64Array,
  rowAt: Rows,
): Beside[] {
  const { boxes, faces, parts, home, row, rows, set } = p;
  const [top, bottom] = [rowAt[1], rowAt[rows]];
  const middle = (top + bottom) / 2;
  const heights = Array.from({ length: bottom - top + 1 }, (_, i) => top + i);
  return boxes.map(({ box, column, first }) => {
    const reached = box.terminals.map(({ node }, i): Reached | undefined => {
      const near = faces[first + i].filter((q) => q < parts.length);
      const far = (q: number): number => Math.abs(steps[home[q]] - steps[column]);
      const nearest = Math.min(...near.map(far));
      const ys = near.flatMap((q) => {
        if (far(q) > nearest) return [];
        const { upper, lower, gate } = parts[q];
        const y = rowAt[row[q]];
        return [
          ...(upper === node ? [y - REACH] : []),
          ...(lower === node ? [y + REACH] : []),
          ...(gate === node ? [y] : []),
        ];
      });
      return ys.length ? [Math.min(...ys), Math.max(...ys)] : undefined;
    });
    const sides = box.terminals.map(
      (_, i): Side => set[first + i] ?? (side[first + i] === 1 ? 'right' : 'left'),
    );
    // The names inside stand further apart than in a column, where the next part leaves no room for that.
    const upright = sides.some((s) => s === 'top' || s === 'bottom');
    const shape = boxShape(box, sides, upright ? BOX + 1 : BOX, (i) => {
      const [from, to] = reached[i] ?? [middle, middle];
      return from + to;
    });
    const bend = (y: number): number =>
      sum(
        shape.pins.map((q, i) => {
          const to = reached[i];
          if (!to || q.side === 'top' || q.side === 'bottom') return 0;
          return Math.max(0, to[0] - y - q.y, y + q.y - to[1]);
        }),
      );
    const costs = heights.map((y) => bend(y) + Math.abs(y - middle) / 100);
    return { box, column, shape, y: heights[costs.indexOf(Math.min(...costs))] };
  });
}

/** A part at its place, with its shape where it is a box. */
const placed = (part: DrawnPart, place: Place): PlacedPart => {
  const shape = shapeBetween(part, place.turned);
  return shape ? { part, ...place, shape } : { part, ...place };
};

/** The gap and the row of each bridge: near what it connects. */
function bridgesOf(
  p: Prepared,
  gaps: number,
  steps: Float64Array,
  side: readonly (1 | -1)[],
  beside: readonly Beside[],
  rowAt: Rows,
): Lying[] {
  const { circuit, rows, parts, home, row } = p;
  const pinsOf = (w: string): { x: number; y: number }[] => [
    ...beside.flatMap(({ column, shape, y }) =>
      shape.pins.flatMap((q) => (q.node === w ? [{ x: steps[column], y: y + q.y }] : [])),
    ),
    ...parts.flatMap((q, i) => {
      const [x, y] = [steps[home[i]], rowAt[row[i]]];
      return [
        ...(q.upper === w ? [{ x, y: y - REACH }] : []),
        ...(q.lower === w ? [{ x, y: y + REACH }] : []),
        ...(q.gate === w ? [{ x: x + (REACH / COLUMN) * side[i], y }] : []),
      ];
    }),
  ];
  const across = new Set(circuit.halves.flatMap((h) => h.crossing.flatMap((c) => c.parts)));
  const out: Lying[] = [];
  for (const run of circuit.bridges) {
    const isAcross = across.has(run[0].number);
    const middle = ROW / 2;
    // The line of a gate leaves over the next row.
    const lanes = run.some(isTransistor) ? [middle, middle - 1] : [middle + 1, middle];
    const [as, zs] = [pinsOf(run[0].upper), pinsOf(last(run).lower)];
    // An end that touches nothing else goes to a port, so it lies on the outside.
    const away = [{ x: as.length ? gaps : -1, y: rowAt[1] }];
    let best: Lying = { run, gap: gaps, row: 1, under: middle, turned: 1 };
    let least = Infinity;
    for (const a of as.length ? as : away)
      for (const z of zs.length ? zs : away)
        for (let gap = 0; gap <= gaps; gap++)
          for (let r = 0; r <= rows; r++) {
            const isStacked = out.some((l) => l.gap === gap && l.row === r);
            for (const under of lanes) {
              const [x, y] = [gap - 0.5, rowAt[r] + under];
              // Each gap between the two ends is as near to them, and the middle one shows the symmetry.
              const off = isAcross ? Math.abs(x - (a.x + z.x) / 2) : 0;
              const cost =
                off +
                COLUMN * (Math.abs(a.x - x) + Math.abs(z.x - x)) +
                Math.abs(a.y - y) +
                Math.abs(z.y - y) +
                (isStacked ? STACKED[isAcross ? 'across' : 'other'] : 0) +
                (gap === 0 || gap === gaps ? OUTSIDE : 0);
              if (cost >= least) continue;
              least = cost;
              best = { run, gap, row: r, under, turned: a.x <= z.x ? 1 : -1 };
            }
          }
    out.push(best);
  }
  return out;
}
/** What it costs a bridge to lie outside all columns. */
const OUTSIDE = 4;
/** What it costs a bridge to lie with others in one place. Those between two halves belong together, like
 *  the rungs of a ladder. */
const STACKED = { across: 4, other: 100 } as const;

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
  const usual = usualRows(rows);
  const laid = bridgesOf(p, order.length, steps, side, besideOf(p, side, steps, usual), usual);
  const { rowAt, laidAt } = heightsOf(p, steps, laid);
  const boxes = besideOf(p, side, steps, rowAt);

  // Two names in one gap stand side by side, with a bridge between them.
  const standing = order.map((_, at) => columns.flatMap((c, i) => (steps[i] === at ? c : [])));
  const reach = (at: number, s: 1 | -1, inRow?: number): number => {
    const parts = standing[at].filter((q) => inRow === undefined || row[q] === inRow);
    // A box can be as high as many rows, and each terminal at its side needs room for a line.
    const box = boxes.find((b) => steps[b.column] === at);
    const lines = box?.shape.pins.filter((q) => q.side === (s === 1 ? 'right' : 'left')).length;
    return Math.max(
      ...(box ? [box.shape.w + 1 + Math.max(1, lines ?? 0)] : [0]),
      ...parts.map((q) => reachOf(p, q, side[q], s)),
    );
  };
  const long = (gap: number): number =>
    Math.max(
      0,
      ...laid.filter((l) => l.gap === gap).map((l) => pitchOf(circuit, l.run) * l.run.length),
    );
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
  // The margin starts at the terminals of the first column, and a box is wider than a symbol.
  const box = boxes.find((b) => steps[b.column] === 0)?.shape;
  const shapes = [box, ...(standing[0] ?? []).map((q) => shapeBetween(p.parts[q]))];
  const first = Math.max(REACH, ...shapes.map((s) => (s ? s.w + 1 : 0)));
  let x = MARGIN - REACH + (wide[0] || first) + more(0);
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
    columns[c].map((q) =>
      placed(p.parts[q], { x: place(steps[c]), y: rowAt[row[q]], side: side[q] }),
    ),
  );
  for (const { box, column, y, shape } of boxes)
    parts.push({ part: box, x: place(steps[column]), y, side: -1, shape });
  for (const l of laid) {
    const { run, gap, turned } = l;
    const y = laidAt.get(l)!;
    const from = gap === 0 ? MARGIN - 2 : xs[gap - 1];
    const to = gap === order.length ? from + wide[gap] : gap === 0 ? xs[0] : xs[gap];
    const mid = Math.round(
      (from + to + (beside[gap - 1]?.right ?? 0) - (beside[gap]?.left ?? 0)) / 2,
    );
    run.forEach((q, i) => {
      const k = (i - (run.length - 1) / 2) * pitchOf(circuit, run) * turned;
      parts.push(placed(q, { x: mid + k, y, side: -1, turned }));
    });
  }
  const outer = Math.max(x + REACH, ...parts.map((q) => q.x + extentOf(q)[0]));
  const width = outer - REACH + MARGIN + (wide[order.length] ? 2 : 0) + more(order.length) + 1;
  const least = { left: 0, top: 0, width, height: rowAt[rows] + EDGE + 1 };
  return {
    ...framed(apart([], parts), least, portRows(circuit, rowAt, rows)),
    order,
    side,
    room,
    xs,
    cost: unusual(p, steps, order.length) + unevenTwins(p, side, steps),
  };
}

/** The layouts that are worth drawing. It gives each order of the columns once. */
export interface Layouts {
  /** Those with the lowest estimates, the best first. */
  readonly best: (count: number) => Layout[];
  /** Those with the lowest estimates in which one column moves, or two change places. */
  readonly near: (layout: Layout, count: number) => Layout[];
  /** One for each transistor, and for each terminal of a box that can stand on either side: the layout with
   *  its gate, or with that terminal, on the other side. */
  readonly mirrored: ReadonlyArray<(layout: Layout) => Layout>;
  /** One for each differential pair: the layout with both of its gates on the other side, so that the two
   *  stay mirror images. */
  readonly turned: ReadonlyArray<(layout: Layout) => Layout | undefined>;
  /** The layout with more room in the gaps where names have too little. */
  readonly wider: (layout: Layout, tight: readonly Tight[]) => Layout;
}

export function layoutsOf(circuit: CircuitToDraw, symmetry: boolean): Layouts {
  const p = prepare(circuit, symmetry);
  const orders = ordersOf(p);
  const layOutAll = (all: readonly Order[]): Layout[] => all.map((order) => layOut(p, { order }));
  return {
    best: (count) => layOutAll(orders.best(count)),
    near: ({ order }, count) => layOutAll(orders.near(order, count)),
    mirrored: p.faces.flatMap((_, i) => {
      const turn = (s: 1 | -1, j: number): 1 | -1 => (j === i ? (-s as 1 | -1) : s);
      const can = i < p.parts.length ? isTransistor(p.parts[i]) : !p.set[i];
      return can ? [(l) => layOut(p, { ...l, side: l.side.map(turn) })] : [];
    }),
    turned: p.twin.flatMap((twin, i) => {
      if (!twin || twin.of < i) return [];
      const { of } = twin;
      const turn = (s: 1 | -1, j: number): 1 | -1 => (j === i || j === of ? (-s as 1 | -1) : s);
      return [
        (l) => (l.side[i] === l.side[of] ? undefined : layOut(p, { ...l, side: l.side.map(turn) })),
      ];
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

/** The cost of the twins whose gates are no mirror images, and of those that are crossed and do not look at each
 *  other. */
function unevenTwins({ twin, home }: Prepared, side: readonly (1 | -1)[], x: Float64Array): number {
  return sum(
    twin.map((own, i) => {
      if (!own || own.of < i) return 0;
      const apart = x[home[own.of]] - x[home[i]];
      if (own.isCrossed) return side[i] * apart > 0 && side[own.of] * apart < 0 ? 0 : NOT_FACING;
      return side[i] === side[own.of] ? UNEVEN : 0;
    }),
  );
}
const UNEVEN = 25;
const NOT_FACING = 60;
