// Dense N-D grid on typed arrays. Row-major: first axis slowest, last fastest.
// Pure and deterministic. Zero DOM imports.

import type { Axis, Grid, GridFacts } from '../types';
import { blockOf, columnsOf, type Block } from './block';
import { lengthOf, type Column } from './column';

export * from './column';
export {
  blockOf,
  bytesOfBlock,
  inMemory,
  isBlockList,
  isIntact,
  type Block,
  type BlockList,
  type BlockSource,
} from './block';
export { bytesKept, Held, keepAtMost } from './held';

/** Row-major flat index into a column over `shape`. */
export function flatIndex(shape: readonly number[], idx: readonly number[]): number {
  let flat = 0;
  for (let d = 0; d < shape.length; d++) {
    flat = flat * shape[d] + idx[d];
  }
  return flat;
}

/** Row-major strides for `shape` (last axis fastest): flat = Σ idx[d]·strides[d]. */
export function strides(shape: readonly number[]): number[] {
  const s = new Array<number>(shape.length);
  let acc = 1;
  for (let d = shape.length - 1; d >= 0; d--) {
    s[d] = acc;
    acc *= shape[d];
  }
  return s;
}

/** Product of axis lengths (= number of grid samples). */
function gridSize(shape: readonly number[]): number {
  let n = 1;
  for (const s of shape) n *= s;
  return n;
}

/**
 * The coordinate along the axis `name` at every point of the grid, in row-major order, and undefined
 * for a name that is no axis. It is made on each call.
 */
export function axisColumn(
  grid: Pick<Grid, 'axes' | 'shape'>,
  name: string,
): Float64Array | undefined {
  const { axes, shape } = grid;
  const dim = axes.findIndex((a) => a.name === name);
  if (dim < 0) return undefined;
  const total = gridSize(shape);
  const col = new Float64Array(total);
  if (total === 0) return col;
  // stride = product of lengths of axes after `dim` (how often this axis index advances)
  let stride = 1;
  for (let d = dim + 1; d < shape.length; d++) stride *= shape[d];
  const len = shape[dim];
  // Row-major: the column is `total / (len·stride)` repeats of each axis value written `stride`
  // times in turn, so it is filled run by run rather than decoded sample by sample.
  const repeats = total / (len * stride);
  let i = 0;
  for (let o = 0; o < repeats; o++) {
    for (let a = 0; a < len; a++) {
      const v = axes[dim].values[a];
      for (let s = 0; s < stride; s++) col[i++] = v;
    }
  }
  return col;
}

/**
 * Build a frozen dense grid. Validates every provided column length equals prod(shape). A column
 * named like an axis is left out, because the axis gives it (axisColumn).
 */
export function makeGrid(axes: Axis[], quantities: ReadonlyMap<string, Column>): Grid {
  const frozenAxes: readonly Axis[] = Object.freeze(axes.map((a) => Object.freeze({ ...a })));
  const shape: readonly number[] = Object.freeze(frozenAxes.map((a) => a.values.length));
  const total = gridSize(shape);
  const own = [...quantities].filter(([key]) => !axes.some((a) => a.name === key));
  for (const [key, col] of own) {
    if (lengthOf(col) !== total) {
      throw new Error(
        `grid: column "${key}" length ${lengthOf(col)} !== product of axis lengths ${total}`,
      );
    }
  }
  return Object.freeze({ axes: frozenAxes, shape, quantities: new Map(own) });
}

/** What a grid was made from (gridIn). It stands beside the grid and not in it, so a copy with another column
 *  doesn't take it along. */
interface GridSource {
  /** The block that holds the columns. */
  readonly block: Block;
  readonly facts: GridFacts;
}

const SOURCES = new WeakMap<Grid, GridSource>();
export const sourceOf = (grid: Grid): GridSource | undefined => SOURCES.get(grid);

/** The grid whose columns are in a block, by the names `names` in their order. */
export function gridIn(axes: readonly Axis[], names: Iterable<string>, source: GridSource): Grid {
  const grid = makeGrid([...axes], columnsOf(axes, names, source.block));
  SOURCES.set(grid, source);
  return grid;
}

/** Another grid with the same columns. */
export function twinOf(grid: Grid): Grid {
  const twin: Grid = { ...grid };
  const source = SOURCES.get(grid);
  if (source) SOURCES.set(twin, source);
  return twin;
}

/**
 * One monotone curve oriented for inversion: the finite (x, y) pairs ordered by
 * ascending X, plus the X range and a monotonicity flag. The shared substrate for
 * 1-D inverse lookup — the sizer (lookup.lookupByGmId, gm/ID → vgs) and the cursor
 * (series.invertX, an X-expression → its sweep coordinate) both build one of these
 * and read it back with interp1, so their endpoint/ULP handling is identical.
 */
export interface Oriented {
  readonly nx: number[]; // finite X values, ascending
  readonly ny: number[]; // matching Y values
  readonly xmin: number; // nx[0] (NaN when empty)
  readonly xmax: number; // nx[last] (NaN when empty)
  readonly mono: boolean; // X traces a single direction along the sweep (no real fold)
}

// A monotone curve's total variation equals its span; a folded one doubles back
// (tv ≈ 2·span). Allow this much excess for sweep noise before calling it folded —
// generous, so valid (slightly noisy) silicon data is never false-flagged.
const FOLD_TOL = 0.25;

/**
 * Keep finite (x, y) pairs, order them by ascending X (so interp1 can bracket), and
 * decide whether X is a usable monotone axis — true unless the curve genuinely folds
 * back on itself (total variation along the sweep exceeds the span by > FOLD_TOL).
 * Sorting handles a descending sweep (gm/ID falls as vgs rises) and minor wiggles
 * uniformly; the fold test, not the sort, is what flags a non-monotone X. Dropping
 * the non-finite pairs is also the guard against a divide-by-zero node (e.g. an id==0
 * sample whose gm/ID is ±∞): such a node never widens [xmin, xmax] or matches a bracket.
 */
export function orient(xs: Float64Array, ys: Float64Array): Oriented {
  const fx: number[] = [];
  const fy: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) {
      fx.push(xs[i]);
      fy.push(ys[i]);
    }
  }
  let tv = 0; // total variation of X in sweep order
  for (let i = 1; i < fx.length; i++) tv += Math.abs(fx[i] - fx[i - 1]);
  const order = fx.map((_, i) => i).sort((a, b) => fx[a] - fx[b]);
  const nx = order.map((i) => fx[i]);
  const ny = order.map((i) => fy[i]);
  const n = nx.length;
  const span = n ? nx[n - 1] - nx[0] : NaN;
  const mono = n < 2 ? true : tv <= (1 + FOLD_TOL) * span;
  return { nx, ny, xmin: n ? nx[0] : NaN, xmax: n ? nx[n - 1] : NaN, mono };
}

// A query this far (relative to the curve's span) past either end is float rounding
// from the X expression, not a real gap — clamp it in rather than return NaN.
const EDGE_SNAP_REL = 1e-9;

/** A stretch where a curve read from one end turns back before it goes on (see orientFrom). */
export interface Fold {
  /** Where X turns back, and Y there. */
  readonly turn: { readonly x: number; readonly y: number };
  /** The X that it turns back to. */
  readonly dip: number;
}

/**
 * One curve oriented for inversion where X can turn back along the sweep: at each X, the Y that a
 * walk from the `end` of the sweep meets first. X rises along that walk (`way` 1) or falls (-1).
 * Where X turns back, the walk passes over the points up to the place where X is past the turn
 * again, and Y jumps there. So interp1 never gives a Y between the two sides of a turn. X runs from
 * its value at that end to the furthest value it reaches, and `folds` lists each turn in the order
 * of the walk.
 */
export function orientFrom(
  xs: Float64Array,
  ys: Float64Array,
  end: 'first' | 'last',
  way: 1 | -1,
): Oriented & { readonly folds: readonly Fold[] } {
  const nx: number[] = [];
  const ny: number[] = [];
  const folds: Fold[] = [];
  let dip = NaN; // the furthest X has turned back since the last point kept
  let [px, py] = [NaN, NaN]; // the point before
  for (let k = 0; k < xs.length; k++) {
    const i = end === 'first' ? k : xs.length - 1 - k;
    const [x, y] = [xs[i], ys[i]];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const m = nx.length - 1;
    if (m >= 0 && way * (x - nx[m]) <= 0) {
      if (!(way * (x - dip) >= 0)) dip = x;
    } else {
      if (dip === dip) {
        const turn = nx[m];
        folds.push({ turn: { x: turn, y: ny[m] }, dip });
        // The jump. An X past the turn by rounding only is the turn, as at the ends of a curve
        // (interp1), and the far side starts at the next number.
        const edge = turn + way * Math.abs(turn) * EDGE_SNAP_REL;
        const after = edge + way * Math.abs(edge) * Number.EPSILON;
        if (way * (x - after) > 0) {
          nx.push(edge, after);
          ny.push(ny[m], py + ((y - py) * (turn - px)) / (x - px));
        }
        dip = NaN;
      }
      nx.push(x);
      ny.push(y);
    }
    [px, py] = [x, y];
  }
  if (way < 0) {
    nx.reverse();
    ny.reverse();
  }
  const n = nx.length;
  return { nx, ny, xmin: n ? nx[0] : NaN, xmax: n ? nx[n - 1] : NaN, mono: true, folds };
}

/**
 * Whether `v` lies outside an ascending axis's range by more than float rounding — the same
 * tolerance `interp1` snaps in. An expression such as `0.3 - (0.1 + 0.2)` lands a few ULP below
 * zero; reading the axis's first node for it is not reading the table somewhere else, and must
 * not be reported as if it were.
 *
 * An axis with a single value answers a narrower question — is `v` the one coordinate the table
 * was taken at — and has no span to scale the rounding allowance by, so that value's own
 * magnitude stands in: `1.1 * 3` is 3.3 here exactly as `0.1 * 3` is 0.3.
 */
export function offHull(values: ArrayLike<number>, v: number): boolean {
  const lo = values[0];
  const hi = values[values.length - 1];
  const scale = hi > lo ? hi - lo : Math.abs(lo);
  const tol = scale * EDGE_SNAP_REL + Number.EPSILON;
  return v < lo - tol || v > hi + tol;
}

/**
 * Linear interpolation of an ascending (nx, ny) curve at xq. Returns NaN outside the
 * native range — a gap, never an extrapolation. A query a few ULP past either end (from
 * float rounding in the X expression, which can differ curve-to-curve at a shared bias)
 * is clamped in rather than dropped, so curves that share a range don't get spurious
 * one-point gaps; a genuine gap (query well outside) still returns NaN.
 */
export function interp1(nx: number[], ny: number[], xq: number): number {
  const n = nx.length;
  if (n === 0) return NaN;
  const tol = (nx[n - 1] - nx[0]) * EDGE_SNAP_REL + Number.EPSILON;
  if (xq < nx[0] - tol || xq > nx[n - 1] + tol) return NaN;
  const q = xq <= nx[0] ? nx[0] : xq >= nx[n - 1] ? nx[n - 1] : xq; // clamp the ULP overshoot
  if (n === 1) return ny[0];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (nx[mid] <= q) lo = mid;
    else hi = mid;
  }
  const x0 = nx[lo];
  const x1 = nx[hi];
  if (x1 === x0) return ny[lo];
  return ny[lo] + ((ny[hi] - ny[lo]) * (q - x0)) / (x1 - x0);
}
