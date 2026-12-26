// What the table of a transistor gives over a stretch of a searched value: each quantity as a range,
// with the range of its slope (span.ts). Pure; zero DOM.
//
// The engine reads every column straight between the points of a finer table, along each axis (see
// read/). So a column has its least and its greatest value at the corners of a cell, and so has its
// slope along an axis. A stretch that covers a part of a cell is read at the corners of that part.
//
// A gate voltage that the engine finds from another quantity follows from that quantity and from the
// voltages of the transistor. Between two points of V_GS, the engine runs straight in gm/ID and not in
// gm and ID. gm/ID is a quotient of two columns, so its slopes have a product of columns above the
// line. Such a product lies between its Bernstein coefficients over the cell.

import { derivedForm, metaScalars, tableHolds } from '../derive';
import { strides } from '../grid';
import { strongFirst } from '../lookup';
import { BASE_KEYS, PER_WIDTH_KEYS } from '../namespace';
import { columnOf, diodeGrid, dropBesideGaps, fineGrid, sliceGrid } from '../read';
import type { DeviceTable, Grid } from '../types';
import {
  NoSpan,
  hull,
  isPoint,
  plus,
  pointSpan,
  rangeOf,
  reciprocal,
  product,
  spanOfText,
  times,
  type Range,
  type Span,
  type SpanReason,
} from './span';
import { axisDirection } from './forms';
import type { Place, TableReason } from './tablecheck';

/** Why a table gives no span for a transistor. */
export type TableSpanReason =
  | SpanReason
  | TableReason
  /** The quantity that places the transistor turns back between two points of V_GS, so one value of it
   *  can stand for more than one gate voltage. */
  | {
      readonly kind: 'table-turns';
      readonly device: string;
      readonly quantity: string;
      readonly vgs: Range;
      readonly at: Place;
    }
  /** Nothing says how a quantity of the transistor moves. */
  | { readonly kind: 'no-rule'; readonly device: string; readonly quantity: string };

const refuse = (reason: TableSpanReason): never => {
  throw new NoSpan(reason);
};

/** What places the operating point of a transistor over a stretch. */
export interface PlacedBy {
  /** `vgs`, `gm_id`, or a current or a gm for each metre of width (`id_w`, `gm_w`). */
  readonly quantity: string;
  readonly at: Span;
}

export interface Transistor {
  readonly device: string;
  readonly table: DeviceTable;
  readonly L: number;
  readonly diode: boolean;
  readonly by: PlacedBy;
  /** V_DS and V_SB, where the table sweeps them. */
  readonly bias: Readonly<Record<string, Span>>;
}

/** How far beyond the end of an axis a value counts as at that end: the rounding of a voltage. */
const AT_END = 1e-9;

/** One axis of the finer table over a stretch. The columns are read at `nodes`: the two ends of the
 *  stretch, and each point of the table between them. */
interface Side {
  readonly name: string;
  readonly values: Float64Array;
  /** The distance in a column between two neighbours along the axis. */
  readonly step: number;
  readonly slope: Range;
  readonly nodes: readonly Pick[];
  /** Between two neighbouring nodes: what gives the slope of a column along the axis there. */
  readonly cells: readonly Pick[];
}

/** A value read off a column: `a` times the point `i` of an axis and `b` times the one after it. */
interface Pick {
  readonly i: number;
  readonly a: number;
  readonly b: number;
}

export type TableReach = Extract<TableReason, { kind: 'table-reach' }>;

/** That a transistor needs `axis` over `asked` where its table does not hold all of that. */
function reachOf(
  device: string,
  { axes }: Grid,
  axis: string,
  asked: Range,
): TableReach | undefined {
  const values = axes.find((a) => a.name === axis)?.values;
  if (!values) return refuse({ kind: 'table-shape', device, axis });
  const held: Range = [values[0], values[values.length - 1]];
  const slack = axis === 'l' ? 0 : AT_END;
  return asked[0] < held[0] - slack || asked[1] > held[1] + slack
    ? { kind: 'table-reach', device, axis, asked, held }
    : undefined;
}

function checkReach(...asked: Parameters<typeof reachOf>): void {
  const beyond = reachOf(...asked);
  if (beyond) refuse(beyond);
}

/** The axis `name` of `grid` over `at`, which lies within it. */
function sideOf(device: string, grid: Grid, name: string, { value, slope }: Span): Side {
  const d = grid.axes.findIndex((a) => a.name === name);
  if (d < 0) return refuse({ kind: 'table-shape', device, axis: name });
  const { values } = grid.axes[d];
  const last = values.length - 1;
  const [lo, hi] = value.map((x) => Math.min(Math.max(x, values[0]), values[last]));
  let from = 0;
  while (from + 1 < last && values[from + 1] <= lo) from++;
  const nodes: Pick[] = [];
  const cells: Pick[] = [];
  for (let i = from; ; i++) {
    const width = values[i + 1] - values[i];
    const [f, g] = [lo, hi].map((x) => Math.min(Math.max((x - values[i]) / width, 0), 1));
    nodes.push({ i, a: 1 - f, b: f });
    cells.push({ i, a: -1 / width, b: 1 / width });
    if (i + 1 < last && values[i + 1] < hi) continue;
    nodes.push({ i, a: 1 - g, b: g });
    break;
  }
  return { name, values, step: strides(grid.shape)[d], slope, nodes, cells };
}

/** A column at every combination of `picks`, one list for each side, the last side fastest. */
function lattice(
  y: Float64Array,
  sides: readonly Side[],
  picks: readonly (readonly Pick[])[],
): Float64Array {
  const { step } = sides[sides.length - 1];
  const fastest = picks[picks.length - 1];
  /** The combinations of the other sides, each as the places in the column to add up. */
  let rows: { at: number; weight: number }[][] = [[{ at: 0, weight: 1 }]];
  sides.slice(0, -1).forEach((side, s) => {
    rows = rows.flatMap((terms) =>
      picks[s].map(({ i, a, b }) =>
        terms.flatMap(({ at, weight }) =>
          [
            { at: at + i * side.step, weight: weight * a },
            { at: at + (i + 1) * side.step, weight: weight * b },
          ].filter((t) => t.weight !== 0),
        ),
      ),
    );
  });
  const out = new Float64Array(rows.length * fastest.length);
  rows.forEach((terms, r) => {
    for (const { at, weight } of terms)
      for (let j = 0; j < fastest.length; j++) {
        const { i, a, b } = fastest[j];
        const from = at + i * step;
        const v = (a && a * y[from]) + (b && b * y[from + step]);
        out[r * fastest.length + j] += weight * v;
      }
  });
  return out;
}

const nodesOf = (sides: readonly Side[]): (readonly Pick[])[] => sides.map((s) => s.nodes);

/** A column over the sides that move: its range, and the range of its slope. */
function columnOver(y: Float64Array, sides: readonly Side[]): Span {
  let slope: Range = [0, 0];
  sides.forEach((side, s) => {
    if (side.slope[0] === 0 && side.slope[1] === 0) return;
    const along = rangeOf(
      lattice(
        y,
        sides,
        sides.map((o, i) => (i === s ? o.cells : o.nodes)),
      ),
    );
    slope = plus(slope, times(side.slope, along));
  });
  return { value: rangeOf(lattice(y, sides, nodesOf(sides))), slope };
}

/**
 * The least and the greatest value over a cell of a sum of products of two columns, `f(x, y)` with one
 * of each at the corners `x` and `y`. Both run straight along each axis, so the sum is a square along
 * each, and it lies between its Bernstein coefficients: its values at the corners, and between two
 * corners the mean of the two mixed products. `corners` holds the place of each corner, the axis `k` at
 * its far end where the bit `k` of its index is set.
 */
function productsOver(corners: readonly number[], f: (x: number, y: number) => number): Range {
  const axes = Math.log2(corners.length);
  let out: Range = [Infinity, -Infinity];
  for (let near = 0; near < corners.length; near++)
    for (let mixed = 0; mixed < corners.length; mixed++) {
      if (near & mixed) continue;
      let total = 0;
      let count = 0;
      for (let x = 0; x < corners.length; x++) {
        if ((x & ~mixed) !== 0) continue;
        total += f(corners[near | x], corners[near | (mixed ^ x)]);
        count++;
      }
      out = hull(out, [total / count, total / count]);
    }
  return axes ? out : [f(corners[0], corners[0]), f(corners[0], corners[0])];
}

/** The two columns whose quotient places a transistor, or the one column that does. */
interface Curve {
  readonly over: Float64Array;
  readonly under?: Float64Array;
  /** 1 where the curve rises from the strongest inversion to the weakest, and -1 where it falls. */
  readonly way: 1 | -1;
  readonly scale: number;
}

function curveFor({ by, device, table }: Transistor, grid: Grid): Curve {
  const id = columnOf(grid, 'id');
  const gm = columnOf(grid, 'gm');
  const { W } = table.meta;
  if (!id || !gm || !W) return refuse({ kind: 'table-shape', device, axis: 'id' });
  switch (by.quantity) {
    case 'gm_id':
      return { over: gm, under: id, way: 1, scale: 1 };
    case 'id_w':
      return { over: id, way: -1, scale: 1 / W };
    case 'gm_w':
      return { over: gm, way: -1, scale: 1 / W };
    default:
      return refuse({ kind: 'no-rule', device, quantity: by.quantity });
  }
}

/** The gate voltage at which the curve of a transistor reaches what places it. */
function gateVoltage(t: Transistor, grid: Grid, bias: readonly Side[]): Span {
  const { device, by } = t;
  const { over, under, way, scale } = curveFor(t, grid);
  const target = by.at;
  const d = grid.axes.findIndex((a) => a.name === 'vgs');
  if (d < 0) return refuse({ kind: 'table-shape', device, axis: 'vgs' });
  const vgs = grid.axes[d].values;
  const n = vgs.length;
  const all: Side = {
    name: 'vgs',
    values: vgs,
    step: strides(grid.shape)[d],
    slope: [0, 0],
    nodes: Array.from(vgs, (_, i) => (i < n - 1 ? { i, a: 1, b: 0 } : { i: i - 1, a: 0, b: 1 })),
    cells: [],
  };
  const sides = [...bias, all];
  /** A column at the points `gates` of V_GS, or its slope along the bias axis `slopeOf`. */
  const read = (y: Float64Array, gates = all.nodes, slopeOf = -1): Float64Array =>
    lattice(y, sides, [...bias.map((s, i) => (i === slopeOf ? s.cells : s.nodes)), gates]);
  const top = read(over);
  const low = under && read(under);
  const ratio = (row: Float64Array, down: Float64Array | undefined): Float64Array =>
    row.map((v, i) => (scale * v) / (down ? down[i] : 1));
  const curve = ratio(top, low);
  const rows = bias.map((s) => s.nodes.length);
  const rowCount = rows.reduce((a, b) => a * b, 1);
  // The inverse lookup leaves out the points beside one where the table has no gm/ID.
  if (under)
    for (let r = 0; r < rowCount; r++)
      curve.set(dropBesideGaps(grid, curve.slice(r * n, (r + 1) * n)), r * n);

  /** The points of V_GS from the end of the sweep where the curve is lowest. */
  const walk = Array.from({ length: n }, (_, i) => (strongFirst(grid) === way > 0 ? i : n - 1 - i));
  const [least, greatest] = [walk, walk].map(() => new Float64Array(n));
  walk.forEach((k, i) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (let r = 0; r < rowCount; r++) {
      lo = Math.min(lo, curve[r * n + k]);
      hi = Math.max(hi, curve[r * n + k]);
    }
    [least[i], greatest[i]] = [lo, hi];
  });
  const [tlo, thi] = target.value;
  // A curve at V_DS = 0 has no gm/ID, and the others beside it still say what the table holds.
  const beyond = (): never =>
    refuse({
      kind: 'table-reach',
      device,
      axis: by.quantity,
      asked: target.value,
      held: rangeOf([...curve].filter(Number.isFinite)),
    });
  let first = 0;
  while (first < n && !(greatest[first] >= tlo)) {
    // A point with no value ends the curve.
    if (Number.isNaN(greatest[first])) return beyond();
    first++;
  }
  let last = first;
  while (last < n && !(least[last] >= thi)) {
    if (Number.isNaN(least[last])) return beyond();
    last++;
  }
  if (last >= n || (first === 0 && !(greatest[0] <= tlo))) return beyond();
  first = Math.max(first, 1);
  last = Math.max(last, first);
  // The inverse lookup sorts the points of a single column. So no point before the first one that is
  // read here can lie above it, and none after the last one below it.
  if (!under)
    for (let r = 0; r < rowCount; r++)
      walk.forEach((k, i) => {
        const kept = i < first ? first - 1 : last;
        const over = curve[r * n + k] - curve[r * n + walk[kept]];
        if ((i < first && over > 0) || (i > last && over < 0))
          refuse({
            kind: 'table-turns',
            device,
            quantity: by.quantity,
            vgs: rangeOf([vgs[k], vgs[walk[kept]]]),
            at: {},
          });
      });

  // The slope along each bias axis, for each of its cells, between the points of V_GS that are read.
  const [k0, k1] = rangeOf([walk[first - 1], walk[last]]);
  const gates = all.nodes.slice(k0, k1 + 1);
  const tilts = bias.map((_, a) => ({
    over: read(over, gates, a),
    under: under && read(under, gates, a),
  }));
  let found: Range = [Infinity, -Infinity];
  let slope: Range = [Infinity, -Infinity];
  const place = (row: readonly number[], along = -1): number =>
    row.reduce((s, r, a) => s * (a === along ? bias[a].cells.length : bias[a].nodes.length) + r, 0);
  const cellCounts = bias.map((s) => s.cells.length);
  const cells = cellCounts.reduce((a, b) => a * b, 1);
  const corner = (cell: readonly number[], x: number): number[] =>
    cell.map((c, a) => c + ((x >> a) & 1));
  for (let i = first; i <= last; i++) {
    const [p, q] = [walk[i - 1], walk[i]];
    const h = vgs[q] - vgs[p];
    for (let c = 0; c < cells; c++) {
      const cell: number[] = [];
      for (let a = bias.length - 1, rest = c; a >= 0; a--) {
        cell.unshift(rest % cellCounts[a]);
        rest = Math.floor(rest / cellCounts[a]);
      }
      const at = Array.from({ length: 1 << bias.length }, (_, x) => place(corner(cell, x)) * n);
      const [P, Q] = [p, q].map((k) => rangeOf(at.map((r) => curve[r + k])));
      if (Q[1] < tlo || P[0] > thi) continue;
      /** The slope of the curve with the bias axis `a` at the point `k` of V_GS. */
      const tilt = (a: number, k: number): Range => {
        const { over: dOver, under: dUnder } = tilts[a];
        const near = Array.from({ length: at.length }, (_, x) => x).filter((x) => !((x >> a) & 1));
        const slopes = near.map((x) => place(corner(cell, x), a) * gates.length + k - k0);
        if (!low || !dUnder) return times([scale, scale], rangeOf(slopes.map((o) => dOver[o])));
        const nodes = near.map((x) => at[x] + k);
        const above = productsOver(
          near.map((_, j) => j),
          (x, y) => dOver[slopes[y]] * low[nodes[x]] - top[nodes[x]] * dUnder[slopes[y]],
        );
        const under = rangeOf(at.map((r) => low[r + k]));
        return times(above, reciprocal(times(under, under)));
      };
      const currents = low && rangeOf(at.flatMap((r) => [low[r + p], low[r + q]]));
      if (currents && !(currents[0] > 0)) return refuse({ kind: 'table-id-not-positive', device });
      const rise = low
        ? times(
            productsOver(at, (x, y) => top[y + q] * low[x + p] - top[x + p] * low[y + q]),
            reciprocal(
              times(rangeOf(at.map((r) => low[r + p])), rangeOf(at.map((r) => low[r + q]))),
            ),
          )
        : times([scale, scale], rangeOf(at.map((r) => top[r + q] - top[r + p])));
      if (!(rise[0] > 0))
        return refuse({
          kind: 'table-turns',
          device,
          quantity: by.quantity,
          vgs: rangeOf([vgs[p], vgs[q]]),
          at: Object.fromEntries(
            bias.map((s, a) => {
              const { i, a: w, b } = s.nodes[cell[a]];
              return [s.name, w * s.values[i] + b * s.values[i + 1]];
            }),
          ),
        });
      // How far along the cell of V_GS the curve reaches the target.
      const reached = rangeOf(
        [tlo - P[1], tlo - P[0], thi - P[1], thi - P[0]]
          .flatMap((x) => [x / rise[0], x / rise[1]])
          .map((w) => Math.min(Math.max(w, 0), 1)),
      );
      found = hull(found, rangeOf(reached.map((w) => vgs[p] + w * h)));
      const gate = times([h, h], reciprocal(rise));
      let moved = times(target.slope, gate);
      bias.forEach((s, a) => {
        const [before, after] = [tilt(a, p), tilt(a, q)];
        // Between the two points of V_GS, the slope with the bias runs straight.
        const between = hull(
          ...reached.map((w): Range => plus(times([1 - w, 1 - w], before), times([w, w], after))),
        );
        moved = plus(moved, times(s.slope, times([-1, -1], times(between, gate))));
      });
      slope = hull(slope, moved);
    }
  }
  return found[0] <= found[1] ? { value: found, slope } : beyond();
}

/** Whether each curve of a table still falls as fast as in weak inversion at the end of the sweep of V_GS
 *  where the current is smallest: its gm/ID there is at least half of its peak. Where it is not, the current
 *  there can be a leakage current, which does not fall with V_GS. */
function endsInWeakInversion({ grid }: DeviceTable): boolean {
  let is = WEAK_ENDS.get(grid);
  if (is === undefined) WEAK_ENDS.set(grid, (is = readWeakEnds(grid)));
  return is;
}
const WEAK_ENDS = new WeakMap<Grid, boolean>();

function readWeakEnds(grid: Grid): boolean {
  const [id, gm] = ['id', 'gm'].map((q) => columnOf(grid, q));
  const d = grid.axes.findIndex((a) => a.name === 'vgs');
  if (!id || !gm || d < 0) return false;
  const n = grid.axes[d].values.length;
  const step = strides(grid.shape)[d];
  const weakest = strongFirst(grid) ? n - 1 : 0;
  for (let i = 0; i < id.length; i++) {
    if (Math.floor(i / step) % n) continue;
    const gmId = (k: number): number => gm[i + k * step] / id[i + k * step];
    let peak = -Infinity;
    let isEmpty = true;
    for (let k = 0; k < n; k++) {
      const x = gmId(k);
      if (x > peak && x < Infinity) peak = x;
      if (x === x) isEmpty = false;
    }
    // A curve at V_DS = 0 has no gm/ID.
    if (isEmpty) continue;
    if (!(gmId(weakest) >= peak / 2)) return false;
  }
  return true;
}

/**
 * That a transistor goes past an end of its table where its value at the end still says something. Past the
 * end of V_GS where the current is smallest, that is of its current. Past the last V_SB, it is of the V_GS of
 * a transistor with a stated gm/ID.
 */
export interface PastEnd {
  readonly device: string;
  readonly axis: 'vgs' | 'vsb';
  readonly end: number;
  readonly side: 'below' | 'above';
}
interface PastTable extends PastEnd {
  /** Why no other quantity has bounds there. */
  readonly reach: TableReach;
}

/**
 * Whether a stretch of V_GS goes past the end of the sweep where the current is smallest. Undefined too
 * where the table says nothing of the current there. Past this end the current lies between zero and twice
 * its value there. The factor of two covers the error of the table, which is about 25 mV of V_GS.
 */
function pastWeakEnd({ device, table, by, diode }: Transistor, grid: Grid): PastTable | undefined {
  const reach =
    by.quantity === 'vgs' && !diode ? reachOf(device, grid, 'vgs', by.at.value) : undefined;
  if (!reach) return undefined;
  const { asked, held } = reach;
  const isAbove = strongFirst(grid);
  const isPast = isAbove ? asked[1] > held[1] : asked[0] < held[0];
  return isPast && endsInWeakInversion(table)
    ? { device, axis: 'vgs', end: held[isAbove ? 1 : 0], side: isAbove ? 'above' : 'below', reach }
    : undefined;
}

/**
 * Whether a stretch of V_SB goes past the largest one of the table. At a constant gm/ID, V_GS rises with V_SB
 * because of the body effect. So past this end V_GS is at least its smallest value there, over the stretch of
 * V_DS. It can rise by more than V_SB does, so it has no largest value.
 */
function pastLastVsb({ device, table, by, diode, bias }: Transistor): PastTable | undefined {
  const way = axisDirection(table, 'vsb');
  if (by.quantity !== 'gm_id' || diode || !way || !bias.vsb) return undefined;
  const reach = reachOf(device, table.grid, 'vsb', bias.vsb.value);
  if (!reach) return undefined;
  const isAbove = way > 0;
  const end = reach.held[isAbove ? 1 : 0];
  return { device, axis: 'vsb', end, side: isAbove ? 'above' : 'below', reach };
}
const PAST_WEAK_END = 2;

/** The largest current of a transistor past the end of the sweep of V_GS where the current is smallest, as a
 *  multiple of its value there. Infinite where the table says nothing of it. */
export const mostPastWeakEnd = (table: DeviceTable): number =>
  endsInWeakInversion(table) ? PAST_WEAK_END : Infinity;
/** A slope that nothing bounds. */
const ANY: Range = [-Infinity, Infinity];
/** A current past the weak end is above zero. No sweep of V_GS is so wide that the current falls by this. */
const LEAST_PART = 1e-100;

/** What the table of a transistor gives over a stretch. */
export interface TableSpans {
  /** A quantity at the width that the table was taken at. Throws NoSpan where it can't be read. */
  at(name: string): Span;
  /** A quantity of a transistor `times` as wide. */
  sized(name: string, times: Span): Span;
  /** That the stretch goes past an end of the table. Only the quantity of PastEnd has bounds there, and
   *  nothing gives its slope. */
  readonly past?: PastTable;
}

/** Reads a transistor over a stretch. Throws NoSpan where its operating point can't be placed. */
export function tableSpans(t: Transistor): TableSpans {
  const { device, table, L, diode, by } = t;
  checkReach(device, table.grid, 'l', [L, L]);
  const whole = diode ? diodeGrid(table.grid).grid : table.grid;
  const past = pastWeakEnd(t, whole) ?? pastLastVsb(t);
  /** The part of a stretch of an axis that the table holds. */
  const inTable = (axis: string, s: Span): Span => {
    if (past?.axis !== axis) return s;
    const [lo, hi] = s.value.map((v) => (past.side === 'above' ? Math.min : Math.max)(v, past.end));
    return lo === hi ? pointSpan(lo) : { value: [lo, hi], slope: s.slope };
  };
  const swept = Object.entries(t.bias)
    .filter(([name]) => !(diode && name === 'vds'))
    .map(([name, s]) => [name, inTable(name, s)] as const);
  const isSwept = (name: string): boolean =>
    whole.axes.some((a) => a.name === name && a.values.length > 1);
  const moving = swept.filter(([name, s]) => {
    if (isPoint(s) && !isSwept(name)) return false;
    checkReach(device, whole, name, s.value);
    return isSwept(name) && !isPoint(s);
  });
  const still = swept.filter(([name, s]) => isPoint(s) && isSwept(name));
  const byGate = by.quantity === 'vgs';
  const gate = inTable('vgs', by.at);
  if (byGate) checkReach(device, whole, 'vgs', gate.value);
  const grid = fineGrid(
    sliceGrid(whole, { ...Object.fromEntries(still.map(([a, s]) => [a, s.value[0]])), l: L }),
    // One neighbour more where an end is a point of the table, because a slope needs two points.
    Object.fromEntries(
      [...moving, ...(byGate ? [['vgs', gate] as const] : [])].map(
        ([
          a,
          {
            value: [lo, hi],
          },
        ]) => [a, [lo - AT_END, hi + AT_END] as const],
      ),
    ),
  );
  const bias = moving.map(([name, s]) => sideOf(device, grid, name, s));
  const vgs = byGate ? gate : gateVoltage(t, grid, bias);
  /** V_GS over the whole stretch. */
  const asked = ((): Span => {
    if (byGate) return by.at;
    if (past?.axis !== 'vsb') return vgs;
    const [lo, hi] = vgs.value;
    return { value: strongFirst(whole) ? [-Infinity, hi] : [lo, Infinity], slope: ANY };
  })();
  const sides = [...bias, sideOf(device, grid, 'vgs', vgs)];
  /** A column over the stretch. */
  const overStretch = (name: string, column: Float64Array): Span => {
    if (!past) return columnOver(column, sides);
    if (past.axis !== 'vgs' || name !== 'id') return refuse(past.reach);
    const at = [...bias, sideOf(device, grid, 'vgs', pointSpan(past.end))];
    const [least, greatest] = rangeOf(lattice(column, at, nodesOf(at)));
    const most = PAST_WEAK_END * greatest;
    return {
      value: hull(columnOver(column, sides).value, [least > 0 ? LEAST_PART * most : least, most]),
      slope: ANY,
    };
  };
  const scalars = metaScalars(table.meta);
  const holds = tableHolds(grid, scalars);
  const W0 = pointSpan(table.meta.W ?? NaN);
  const none = (name: string): never => refuse({ kind: 'no-rule', device, quantity: name });
  /** The columns, and what the definitions give from them, with each extensive column `wider`. */
  const reader = (wider?: Span): ((name: string) => Span) => {
    const known = new Map<string, Span>([['vgs', asked]]);
    const make = (name: string): Span => {
      const column = columnOf(grid, name);
      const form = column && BASE_KEYS.has(name) ? undefined : derivedForm(name, holds);
      if (form) return spanOfText(form.compiled.src, read);
      const one =
        // What places the point is known better than the column that it is read from.
        name === 'id' && by.quantity === 'id_w'
          ? product(by.at, W0)
          : column
            ? overStretch(name, column)
            : Object.hasOwn(scalars, name)
              ? pointSpan(scalars[name])
              : none(name);
      return wider && PER_WIDTH_KEYS.has(name) ? product(one, wider) : one;
    };
    const read = (name: string): Span => {
      let s = known.get(name);
      if (!s) known.set(name, (s = make(name)));
      return s;
    };
    return read;
  };
  const at = reader();
  let last: { times: Span; read: (name: string) => Span } | undefined;
  return {
    at,
    ...(past ? { past } : {}),
    sized: (name, times) => {
      if (last?.times !== times) last = { times, read: reader(times) };
      return last.read(name);
    },
  };
}
