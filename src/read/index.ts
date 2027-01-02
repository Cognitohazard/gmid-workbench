// Reads a device table between its stored points. Pure and deterministic. Zero DOM imports.
//
// A table is read by straight lines on a finer table. Each interval between two stored points of an
// axis is divided into pieces (PIECES, BESIDE_ZERO), and the value at each extra point comes from a
// smooth curve through the stored points (axis.ts). Every quantity then runs straight between neighbouring
// points, stored and extra, along every axis. A statement about the read, such as "id only rises
// with vds here", is therefore decided exactly at the points.
//
// The curve runs on the logarithm of a value wherever the points it uses have one sign, because
// current, gm and gds change by factors along vgs, vsb and the length. gm and gds are drawn through
// a ratio (READ_PER), so that gm/ID and the intrinsic gain follow the stored points as smoothly as
// the current does. The logarithms of a ratio and of its inverse give the same curve, so the
// direction of each ratio is a matter of notation. Every other column is drawn through its own
// values. A gate capacitance changes little with bias, so it needs no ratio.
//
// At vds = 0 the current is zero and has no logarithm, and gm/ID is 0/0. The curves beside it start
// from what the stored gds says of the current there (zerovds.ts).
//
// The slopes of gm along vgs are read like columns. Their stored points are calculated from those of
// gm and id (slopes.ts), and their curves are drawn per siemens of gm.
//
// The curve is not linear in the stored values, so the order of the axes matters. Every read takes
// them in the grid's own order (l, vds, vsb, vgs), whichever of them a caller fixes first.
//
// An extra point is computed when a read first needs it, and kept while its table is in use.

import type { Axis, Grid, GridColumns, GridFacts, GridHeader, StoredRead } from '../types';
import {
  axisColumn,
  Held,
  lengthOf,
  numbersOf,
  signIn,
  sourceOf,
  strides,
  twinOf,
  valueAt,
  type Column,
} from '../grid';
import { SLOPES_OF_GM } from '../namespace';
import { axisRead, curveAt, locate, type AxisRead } from './axis';
import { acrossGap, leftOut, type LeftOut, type Shift } from './shift';
import {
  isSlopeOf,
  slopeEnd,
  slopesAt,
  slopesGiven,
  wideStep,
  type SlopeAt,
  type SlopeEnd,
} from './slopes';
import { PER_BESIDE_ZERO, ratiosAtZero, stepFromZero, type RatioAtZero } from './zerovds';

export { curveSlopes } from './axis';
export { gdsAtZero, stepFromZero } from './zerovds';
export { WIDEST_SLOPE_STEP, type SlopeEnd } from './slopes';
export {
  betweenAlong,
  betweenPoints,
  type Between,
  type MarkShift,
  type VerdictShift,
  type Shift,
  type ShiftBy,
} from './shift';

/** How many pieces an interval between two stored points is divided into, by axis: at most `most`,
 *  and no more than bring the widest interval of the axis down to pieces of `width` (V). Straight
 *  lines across pieces that small stay close to the curve, so a table stored in finer steps needs
 *  fewer of them. Any other axis is read by straight lines between its stored points. */
const PIECES: Readonly<Record<string, { readonly most: number; readonly width: number }>> = {
  l: { most: 64, width: 0 },
  vds: { most: 4, width: 0.00625 },
  vsb: { most: 16, width: 0.01875 },
  vgs: { most: 4, width: 0.00625 },
};

/** The widest piece beside vds = 0 [V]. The current runs straight from zero across it, which reads it
 *  too low by the width of the piece over twice the thermal voltage in weak inversion: 2 %. */
const BESIDE_ZERO = 0.001;

function piecesOf({ name, values }: Axis): number {
  const p = PIECES[name];
  if (!p || values.length === 1) return 1;
  let widest = 0;
  for (let i = 0; i + 1 < values.length; i++) widest = Math.max(widest, values[i + 1] - values[i]);
  // The allowance keeps the rounding of a step such as 0.35 - 0.325 from adding a piece.
  return Math.max(1, Math.min(p.most, Math.ceil(widest / p.width - 1e-6)));
}

/** Each quantity whose curve is drawn through its value per unit of another quantity. */
export const READ_PER: ReadonlyMap<string, string> = new Map([
  ['gm', 'id'],
  ['gds', 'gm'],
  ['dgm', 'gm'],
  ['d2gm', 'gm'],
]);
/** The columns that others are drawn per unit of. */
const UNITS: ReadonlySet<string> = new Set(READ_PER.values());

/** The quantities that a read of `grid` gives: its columns, its axes, and the slopes of gm that it
 *  calculates. */
export const quantitiesOf = (grid: GridHeader): string[] => [
  ...grid.quantities.keys(),
  ...grid.axes.map((a) => a.name),
  ...(ORIGINS.has(grid) ? [] : slopesGiven(grid)),
];

/** The column `key` of `grid` as a read gives it, and undefined where it gives none (quantitiesOf). */
export function columnOf(grid: Grid, key: string): Float64Array | undefined {
  const column = grid.quantities.get(key);
  if (column) return numbersOf(column);
  const along = axisColumn(grid, key);
  if (along || ORIGINS.has(grid) || !isSlopeOf(grid, key)) return along;
  return columnOf(storedSlice(originOf(grid)), key);
}

/** Whether a read of `grid` gives `key` (quantitiesOf). */
export const givesQuantity = (grid: GridColumns, key: string): boolean =>
  grid.quantities.has(key) ||
  grid.axes.some((a) => a.name === key) ||
  (!ORIGINS.has(grid) && isSlopeOf(grid, key));

/** The widest step of vgs [V] of the table behind `grid`, where the slopes of gm are calculated and it
 *  is too wide for them. */
export const wideSlopeStep = (grid: GridHeader): number | undefined =>
  wideStep(ORIGINS.get(grid)?.stored ?? grid);

/** The end of the vgs sweep of the table behind `grid` to which `vgs` is too close for a slope of gm. */
export const slopeEndAt = (grid: Grid, vgs: number): SlopeEnd | undefined =>
  slopeEnd(originOf(grid).stored, vgs);

// --- the finer table ------------------------------------------------------------------------------

/** One axis with its extra points: every point's coordinate, and its position among the stored
 *  points. */
interface FineAxis {
  readonly name: string;
  readonly values: Float64Array;
  readonly reads: readonly AxisRead[];
  /** The index of each stored point among them. */
  readonly storedAt: Int32Array;
}

/** Where the extra points of the interval from stored point `i` lie, from 0 to 1 across it: `pieces`
 *  equal pieces. The piece beside vds = 0 is halved until it is no wider than BESIDE_ZERO. */
function pointsInside({ name, values }: Axis, i: number, pieces: number): number[] {
  const at = Array.from({ length: pieces - 1 }, (_, k) => (k + 1) / pieces);
  if (name !== 'vds' || (values[i] !== 0 && values[i + 1] !== 0)) return at;
  const width = values[i + 1] - values[i];
  const halved: number[] = [];
  for (let t = 1 / pieces; t * width > BESIDE_ZERO; t /= 2) halved.unshift(t / 2);
  return values[i] === 0 ? [...halved, ...at] : [...at, ...halved.map((t) => 1 - t).reverse()];
}

function fineAxis(axis: Axis): FineAxis {
  const { name, values } = axis;
  const pieces = piecesOf(axis);
  const out: number[] = [];
  const reads: AxisRead[] = [];
  const storedAt = Int32Array.from(values, (v, i) => {
    const f = out.push(v) - 1;
    reads.push(axisRead(values, i, 0));
    if (i + 1 < values.length)
      for (const t of pointsInside(axis, i, pieces)) {
        out.push(v + (values[i + 1] - v) * t);
        reads.push(axisRead(values, i, t));
      }
    return f;
  });
  return { name, values: Float64Array.from(out), reads, storedAt };
}

/** Values a curve is drawn through. A value whose logarithm exists has it in `ln` and its sign in
 *  `v`; any other has NaN in `ln` and itself in `v`, which is NaN where the table has none. */
interface Points {
  /** The first stored point of the last axis that it holds. Its places count from the start of the axis. */
  readonly from: number;
  readonly ln: Float64Array;
  readonly v: Float64Array;
}

const points = (n: number, from = 0): Points => ({
  from,
  ln: new Float64Array(n),
  v: new Float64Array(n),
});
const endOf = (p: Points): number => p.from + p.v.length;

function put(p: Points, k: number, x: number): void {
  const ln = Math.log(Math.abs(x));
  const held = Number.isFinite(ln);
  p.ln[k - p.from] = held ? ln : NaN;
  p.v[k - p.from] = held ? Math.sign(x) : x;
}

const lnOf = (p: Points, k: number): number => p.ln[k - p.from];
const valueOf = (p: Points, k: number): number => {
  const ln = p.ln[k - p.from];
  return ln === ln ? p.v[k - p.from] * Math.exp(ln) : p.v[k - p.from];
};

/**
 * Draws one point of a curve at `r` into `out[k]`, and says whether it ran on the logarithms of the
 * stored points: it does where they have one sign, unless `onValues` says that a logarithm among
 * them has no meaning. The points are `b[ib]` and `c[ic]` at the ends of the interval, `a[ia]` below
 * them and `e[ie]` above. `slopeB` and `slopeC` are the slopes at the two ends, or NaN (see curveAt).
 * This is the innermost loop of every read, so the places are plain arguments.
 */
function drawPoint(
  r: AxisRead,
  a: Points | undefined,
  ia: number,
  b: Points,
  ib: number,
  c: Points,
  ic: number,
  e: Points | undefined,
  ie: number,
  onValues: boolean,
  slopeB: number,
  slopeC: number,
  out: Points,
  k: number,
): boolean {
  const sign = b.v[ib - b.from];
  // Past the ends of the axis, and where the table holds no value, there is no point.
  const hasA = a !== undefined && r.below > 0 && a.v[ia - a.from] === a.v[ia - a.from];
  const hasE = e !== undefined && r.above > 0 && e.v[ie - e.from] === e.v[ie - e.from];
  const lnA = hasA ? lnOf(a, ia) : NaN;
  const lnB = lnOf(b, ib);
  const lnC = lnOf(c, ic);
  const lnE = hasE ? lnOf(e, ie) : NaN;
  const logs =
    !onValues &&
    lnB === lnB &&
    lnC === lnC &&
    c.v[ic - c.from] === sign &&
    (!hasA || (lnA === lnA && a.v[ia - a.from] === sign)) &&
    (!hasE || (lnE === lnE && e.v[ie - e.from] === sign));
  if (logs) {
    out.ln[k - out.from] = curveAt(r, lnA, lnB, lnC, lnE);
    out.v[k - out.from] = sign;
  } else {
    const [yb, yc] = [valueOf(b, ib), valueOf(c, ic)];
    const [ya, ye] = [hasA ? valueOf(a, ia) : NaN, hasE ? valueOf(e, ie) : NaN];
    put(out, k, curveAt(r, ya, yb, yc, ye, slopeB, slopeC));
  }
  return logs;
}

/** A curve along the last axis, through the stored points `near` around each of its points. `start` holds
 *  gds at vds = 0 for a curve that takes it as its slope there. */
interface Curve {
  readonly name: string;
  readonly near: readonly Points[];
  readonly start: Points | undefined;
}

/** One quantity along the last axis, at one point of every other axis, over every point of it. */
interface Line {
  readonly out: Float64Array;
  readonly done: Uint8Array;
  /** Every point is computed. */
  full: boolean;
}

/** What a value that is kept takes besides its numbers [bytes]. */
const ENTRY = 256;

/** What a table keeps of its curves or its lines, by name and by the point of every axis but the last. `held`
 *  counts them. */
class Kept<T> {
  readonly #by = new Map<string, Map<number, T>>();
  readonly #numbersIn: (value: T) => number;
  readonly #held: Held;
  constructor(held: Held, numbersIn: (value: T) => number) {
    this.#held = held;
    this.#numbersIn = numbersIn;
  }
  get(name: string, outer: number): T | undefined {
    return this.#by.get(name)?.get(outer);
  }
  /** Keeps `value` and gives it back. Where the memory is full, that can drop everything that the table keeps. */
  set(name: string, outer: number, value: T): T {
    let m = this.#by.get(name);
    if (!m) this.#by.set(name, (m = new Map()));
    const old = m.get(outer);
    m.set(outer, value);
    const numbers = this.#numbersIn(value) - (old ? this.#numbersIn(old) : 0);
    this.#held.grow(numbers * 8 + (old ? 0 : ENTRY));
    return value;
  }
  clear(): void {
    this.#by.clear();
  }
}
const keptPoints = (held: Held): Kept<Points> => new Kept(held, (p) => 2 * p.v.length);
const keptLines = (held: Held): Kept<Line> => new Kept(held, (l) => (l.out.length * 9) / 8);

/** Before a column's name, that column where vds = vgs. */
const DIAGONAL = 'vds=vgs:';

/** A stored grid with its extra points. */
class FineTable {
  readonly axes: readonly FineAxis[];
  /** Steps of a point's index over every axis but the last, which counts for itself. */
  readonly step: readonly number[];
  readonly #stored: Grid;
  readonly #storedStep: readonly number[];
  readonly #last: number;
  readonly #vds: number;
  readonly #vgs: number;
  /** What counts all that this table keeps. */
  readonly #held = new Held(() => this.#drop());
  /** The stored points the curves are drawn through, by the index of the first one of a row. */
  readonly #storedPoints = keptPoints(this.#held);
  /** The curves already drawn along each axis but the last, at the stored points of the axes after. */
  readonly #drawn: readonly Kept<Points>[];
  readonly #lines = keptLines(this.#held);
  /** The lines on the diode diagonal. */
  readonly #diagonals = keptLines(this.#held);
  /** The last part that was read of each column in UNITS. A caller often reads the columns that need it one after
   *  another. */
  readonly #lastUnits = new Map<
    string,
    {
      readonly outer: number;
      readonly from: number;
      readonly to: number;
      readonly out: Float64Array;
    }
  >();
  readonly #one = points(1);
  readonly #without = points(1);
  /** For each point along vds, the place of vds = 0 among the stored points that its curve uses. */
  readonly #zeroIs: readonly ('end' | 'beyond' | undefined)[];
  /** The ratios at vds = 0, where the table holds what the curves beside it start from (zerovds.ts). */
  readonly #atZero: RatioAtZero | undefined;
  /** The place of vds = 0 among the stored points of vds, or -1. */
  readonly #zero: number;
  /** The quantities drawn through their own column in place of a ratio. */
  readonly #own: ReadonlySet<string>;
  /** The shift this table reads with, the place of its axis among the axes (-1 for none), and the
   *  table without it. */
  readonly #shift: Shift | undefined;
  readonly #shifted: number;
  readonly unshifted: FineTable | undefined;
  /** The stored point that the shift leaves out in each interval of its axis, where it does. */
  readonly #leftOut: readonly (LeftOut | undefined)[];
  /** The slopes of gm at the stored points, made when a read first needs one. */
  #slopeAt: SlopeAt | undefined;
  constructor(stored: Grid, shift?: Shift, unshifted?: FineTable) {
    this.#stored = stored;
    this.axes = unshifted?.axes ?? stored.axes.map(fineAxis);
    this.#shift = shift;
    this.#shifted = this.axes.findIndex((a) => a.name === shift?.axis);
    this.unshifted = unshifted;
    const by = shift?.by;
    const fromZero = stepFromZero(stored) !== undefined;
    const moved = stored.axes[this.#shifted];
    this.#leftOut =
      moved && (by === 'near' || by === 'far')
        ? Array.from(moved.values.subarray(1), (_, i) => leftOut(moved, i, by, fromZero))
        : [];
    this.#last = this.axes.length - 1;
    this.#storedStep = strides(stored.shape);
    this.step = [...strides(this.axes.slice(0, -1).map((a) => a.values.length)), 0];
    this.#vds = this.axes.findIndex((a) => a.name === 'vds');
    this.#vgs = this.axes.findIndex((a) => a.name === 'vgs');
    this.#drawn = this.axes.slice(0, -1).map(() => keptPoints(this.#held));
    const vds = stored.axes[this.#vds]?.values;
    this.#zeroIs = vds
      ? this.axes[this.#vds].reads.map(({ i, t }) =>
          vds[i] === 0 || (t > 0 && vds[i + 1] === 0)
            ? 'end'
            : t > 0 && (vds[i - 1] === 0 || vds[i + 2] === 0)
              ? 'beyond'
              : undefined,
        )
      : [];
    this.#zero = vds ? vds.indexOf(0) : -1;
    this.#atZero = fromZero ? ratiosAtZero(stored) : undefined;
    this.#own = new Set(storedReads(stored).map((q) => q.quantity));
  }

  /** Counts a read of this table. A shifted table reads the curves of the table without the shift too. */
  use(): void {
    this.#held.use();
    this.unshifted?.use();
  }

  /** Lets go of every curve and line. A later read computes what it needs again. */
  #drop(): void {
    this.#storedPoints.clear();
    for (const kept of this.#drawn) kept.clear();
    this.#lines.clear();
    this.#diagonals.clear();
    this.#lastUnits.clear();
  }

  /** The value of the line `name` (a column, or a column on the diode diagonal) at point `f` of the
   *  last axis and at `outer`, the index over every other axis. On the diagonal the index on vds
   *  is 0. */
  value(name: string, outer: number, f: number): number {
    const line = this.#line(name, outer);
    if (!line.done[f]) this.#fill(line, name, outer, f, f + 1);
    return line.out[f];
  }

  /** The same value for a caller that keeps it. The whole line then takes no memory. A line on the diagonal is
   *  kept, because it takes far longer than any other. */
  alone(name: string, outer: number, f: number): number {
    return name.startsWith(DIAGONAL)
      ? this.value(name, outer, f)
      : this.#part(name, outer, f, f + 1)[0];
  }

  /** The points [from, to) of a line for a caller that keeps them (alone). */
  partAlone(name: string, outer: number, from: number, to: number): Float64Array {
    return name.startsWith(DIAGONAL)
      ? this.#points(name, outer, from, to)
      : this.#part(name, outer, from, to);
  }

  /** The logarithms of the sizes of the column `name` at the stored points of the last axis, NaN where the value
   *  does not have this `sign`. */
  logs(name: string, outer: number, sign: 1 | -1): Float64Array {
    const { ln, v } = this.#along(name, outer, this.#last - 1, 0, this.#stored.shape[this.#last]);
    return v.every((own) => own === sign) ? ln : ln.map((x, k) => (v[k] === sign ? x : NaN));
  }

  /** The values of the line `name` at every point of the last axis. */
  whole(name: string, outer: number): Float64Array {
    return this.#points(name, outer, 0, this.axes[this.#last].values.length);
  }

  /** The points [from, to) of the line `name`. */
  #points(name: string, outer: number, from: number, to: number): Float64Array {
    const line = this.#line(name, outer);
    if (!line.full && line.done.subarray(from, to).includes(0))
      this.#fill(line, name, outer, from, to);
    if (to - from === line.out.length) line.full = true;
    return line.out.subarray(from, to);
  }

  #line(name: string, outer: number): Line {
    const lines = name.startsWith(DIAGONAL) ? this.#diagonals : this.#lines;
    const kept = lines.get(name, outer);
    if (kept) return kept;
    const n = this.axes[this.#last].values.length;
    const line = { out: new Float64Array(n), done: new Uint8Array(n), full: false };
    return lines.set(name, outer, line);
  }

  #indexOf(outer: number, d: number): number {
    return Math.floor(outer / this.step[d]) % this.axes[d].values.length;
  }

  /** Computes the points [from, to) of a line. */
  #fill(line: Line, name: string, outer: number, from: number, to: number): void {
    const out = line.out.subarray(from, to);
    if (name.startsWith(DIAGONAL))
      this.#onDiagonal(name.slice(DIAGONAL.length), outer, from, to, out);
    else this.#read(name, outer, from, to, out, (per) => this.#points(per, outer, from, to));
    line.done.fill(1, from, to);
  }

  /** Reads the points [from, to) of a column into `out`. `unitsOf` gives the same points of the column
   *  that it is drawn per unit of. */
  #read(
    name: string,
    outer: number,
    from: number,
    to: number,
    out: Float64Array,
    unitsOf: (per: string) => Float64Array,
  ): void {
    const { reads } = this.axes[this.#last];
    const stored = this.#storedLine(name, outer);
    let [ratio, own]: (Curve | undefined)[] = [];
    let units: Float64Array | undefined;
    for (let f = from; f < to; f++) {
      // A stored point is what the table holds.
      if (stored && reads[f].t === 0) {
        out[f - from] = valueAt(
          stored.column,
          stored.at + reads[f].i * this.#storedStep[this.#last],
        );
        continue;
      }
      const per = this.#perAt(name, outer, f);
      const r = per
        ? this.#onCurve((ratio ??= this.#curve(`${name}/${per}`, outer, from, to)), f)
        : NaN;
      out[f - from] =
        r === r
          ? r * (units ??= unitsOf(per!))[f - from]
          : this.#onCurve((own ??= this.#curve(name, outer, from, to)), f);
    }
  }

  /** The points [from, to) of a column, without a line that keeps them. */
  #part(name: string, outer: number, from: number, to: number): Float64Array {
    const line = this.#lines.get(name, outer);
    if (line?.full) return line.out.subarray(from, to);
    const last = this.#lastUnits.get(name);
    if (last?.outer === outer && last.from === from && last.to === to) return last.out;
    const out = new Float64Array(to - from);
    this.#read(name, outer, from, to, out, (per) => this.#part(per, outer, from, to));
    if (UNITS.has(name)) this.#lastUnits.set(name, { outer, from, to, out });
    return out;
  }

  /** The quantity that `name` is drawn per unit of at one point, or undefined where it is drawn through
   *  its own column. At vds = 0 itself every ratio is 0/0. */
  #perAt(name: string, outer: number, f: number): string | undefined {
    const v = this.#vds < 0 ? -1 : this.#vds === this.#last ? f : this.#indexOf(outer, this.#vds);
    const beside = v >= 0 && this.#zeroIs[v] !== undefined;
    if (beside && (!this.#atZero || this.axes[this.#vds].reads[v].t === 0)) return undefined;
    const per = (beside ? PER_BESIDE_ZERO : READ_PER).get(name);
    return per && this.#stored.quantities.has(per) && !this.#own.has(name) ? per : undefined;
  }

  /** The stored column `key` and where `outer` starts in it, where every axis but the last is on a
   *  stored point. Undefined for a slope of gm that the table has no column of. */
  #storedLine(key: string, outer: number): { column: Column; at: number } | undefined {
    let at = 0;
    for (let d = 0; d < this.#last; d++) {
      const { i, t } = this.axes[d].reads[this.#indexOf(outer, d)];
      if (t !== 0) return undefined;
      at += i * this.#storedStep[d];
    }
    const column = this.#stored.quantities.get(key);
    return column && { column, at };
  }

  /** Reads `key` where vds = vgs into `out`, at the points [from, to) of the last axis. Each value is on
   *  the straight line along vds between the two points around it, or at the nearest end of vds. */
  #onDiagonal(key: string, outer: number, from: number, to: number, out: Float64Array): void {
    const vds = this.axes[this.#vds].values;
    const vgs = this.axes[this.#vgs].values;
    const gates =
      this.#vgs === this.#last
        ? vgs.subarray(from, to)
        : new Float64Array(to - from).fill(vgs[this.#indexOf(outer, this.#vgs)]);
    if (key === 'vds')
      return void gates.forEach((v, k) => {
        out[k] = Math.min(Math.max(v, vds[0]), vds[vds.length - 1]);
      });
    // Each point of vds serves the gate voltages up to the next point on both sides of it.
    const places = Array.from(gates, (v) => locate(vds, v));
    const weight = (v: number, k: number): number => {
      const { i, w } = places[k];
      return i === v ? 1 - w : i + 1 === v ? w : 0;
    };
    const served = new Map<number, { first: number; end: number }>();
    places.forEach(({ i }, k) => {
      for (const v of [i, i + 1])
        if (weight(v, k) > 0) served.set(v, { first: served.get(v)?.first ?? k, end: k + 1 });
    });
    out.fill(0);
    for (const [v, { first, end }] of served) {
      const y =
        this.#vds === this.#last
          ? new Float64Array(end - first).fill(this.#part(key, outer, v, v + 1)[0])
          : this.#part(key, outer + v * this.step[this.#vds], from + first, from + end);
      for (let k = first; k < end; k++) if (weight(v, k) > 0) out[k] += weight(v, k) * y[k - first];
    }
  }

  /** The curve called `name` (a column, or one column per another) along the last axis, for a read of its
   *  points [from, to). */
  #curve(name: string, outer: number, from: number, to: number): Curve {
    const { reads } = this.axes[this.#last];
    // A point uses the stored points from two below it to three above.
    const lo = Math.max(reads[from].i - 2, 0);
    const hi = Math.min(reads[to - 1].i + 4, this.#stored.shape[this.#last]);
    const along = (key: string): Points => this.#along(key, outer, this.#last - 1, lo, hi);
    const p = along(name);
    const starts = this.#hasStart(name, this.#last);
    return { name, near: [p, p, p, p, p, p], start: starts ? along('gds') : undefined };
  }

  /** One point of a curve along the last axis. */
  #onCurve({ name, near, start }: Curve, f: number): number {
    const { i, t } = this.axes[this.#last].reads[f];
    if (t === 0) return valueOf(near[0], i);
    this.#draw(name, this.#last, f, near, i, 1, start, this.#one, 0);
    return valueOf(this.#one, 0);
  }

  /**
   * The curve `name` drawn along every axis up to `d`, at the stored points of the last axis from `lo` up
   * to `hi` at least. The axes from `d` + 1 to the last but one are on the stored points that `outer`
   * names.
   */
  #along(name: string, outer: number, d: number, lo: number, hi: number): Points {
    // Up to the shifted axis, the curves are the unshifted table's.
    if (this.unshifted && d < this.#shifted) return this.unshifted.#along(name, outer, d, lo, hi);
    if (d < 0) {
      let at = 0;
      for (let e = 0; e < this.#last; e++)
        at += this.axes[e].reads[this.#indexOf(outer, e)].i * this.#storedStep[e];
      return (
        this.#storedPoints.get(name, at) ?? this.#storedPoints.set(name, at, this.#row(name, at))
      );
    }
    const f = this.#indexOf(outer, d);
    const { i, t } = this.axes[d].reads[f];
    if (t === 0) return this.#along(name, outer, d - 1, lo, hi);
    const { storedAt } = this.axes[d];
    const first = outer - f * this.step[d];
    const kept = this.#drawn[d].get(name, outer);
    if (kept && kept.from <= lo && hi <= endOf(kept)) return kept;
    const [from, to] = kept ? [Math.min(lo, kept.from), Math.max(hi, endOf(kept))] : [lo, hi];
    const last = this.#stored.shape[d] - 1;
    const near = [i - 2, i - 1, i, i + 1, i + 2, i + 3].map((k, n) =>
      k < 0 || k > last || ((n === 0 || n === 5) && d !== this.#shifted)
        ? undefined
        : this.#along(name, first + storedAt[k] * this.step[d], d - 1, from, to),
    );
    const start =
      this.#hasStart(name, d) && this.#zeroIs[f] !== undefined
        ? this.#along('gds', first + storedAt[this.#zero] * this.step[d], d - 1, from, to)
        : undefined;
    const out = points(to - from, from);
    for (let k = from; k < to; k++) {
      if (kept && k >= kept.from && k < endOf(kept)) {
        out.ln[k - from] = lnOf(kept, k);
        out.v[k - from] = kept.v[k - kept.from];
      } else this.#draw(name, d, f, near, k, 0, start, out, k);
    }
    return this.#drawn[d].set(name, outer, out);
  }

  /** Whether the slope of the curve `name` along axis `d` is known at vds = 0: the current has the slope
   *  gds there. */
  #hasStart(name: string, d: number): boolean {
    return name === 'id' && d === this.#vds && this.#atZero !== undefined;
  }

  /**
   * Draws one point of a curve along axis `d` into `out[k]`. `near` holds the curves through the
   * stored points around it, from two below the interval to two above (`undefined` where the axis
   * ends, and for the outer two where this table does not shift the axis). A point is at `at` in
   * each, and `apart` further on in each than in the one before. `start` holds gds at vds = 0 for a
   * curve that takes it as its slope there (#hasStart).
   */
  #draw(
    name: string,
    d: number,
    f: number,
    near: readonly (Points | undefined)[],
    at: number,
    apart: number,
    start: Points | undefined,
    out: Points,
    k: number,
  ): void {
    const r = this.axes[d].reads[f];
    const zero = d === this.#vds ? this.#zeroIs[f] : undefined;
    const onValues = zero !== undefined && !this.#hasLogarithms(name, zero === 'end');
    const [, a, b, c, e] = near;
    const [ia, ic, ie] = [at - apart, at + apart, at + 2 * apart];
    const gds = start ? valueOf(start, apart ? this.#zero : at) : NaN;
    const slopeB = r.i === this.#zero ? gds : NaN;
    const slopeC = r.i + 1 === this.#zero ? gds : NaN;
    const logs = drawPoint(r, a, ia, b!, at, c!, ic, e, ie, onValues, slopeB, slopeC, out, k);
    if (d === this.#shifted) this.#move(name, r, near, at, apart, gds, logs, out, k);
  }

  /** Whether a curve that uses the stored point vds = 0, as an end of its interval (`end`) or as a point
   *  beyond it, can run on logarithms. The current there is zero up to the simulator's last digits, so
   *  its logarithm says nothing. A ratio and gds are not zero. A compact model leaves gds flat at vds = 0
   *  and bends it down right after, which the values follow better in the interval beside it. */
  #hasLogarithms(name: string, end: boolean): boolean {
    return name.includes('/') || (name === 'gds' && !end);
  }

  /** Moves `out[k]`, the point of a curve along the shifted axis at `r`, as this table's shift says.
   *  It moves in the space the curve was drawn in: the logarithms (`logs`) or the values. The other
   *  arguments are #draw's. */
  #move(
    name: string,
    r: AxisRead,
    near: readonly (Points | undefined)[],
    at: number,
    apart: number,
    gds: number,
    logs: boolean,
    out: Points,
    k: number,
  ): void {
    const { i, t } = r;
    const y = (p: Points, q: number): number => (logs ? lnOf(p, q) : valueOf(p, q));
    const [y0, y1] = [y(near[2]!, at), y(near[3]!, at + apart)];
    const now = y(out, k);
    const shift = this.#shift!.by;
    let by: number;
    switch (shift) {
      case 'straight':
        by = (1 - t) * y0 + t * y1 - now;
        break;
      case 'lower':
        by = y0 - now;
        break;
      case 'upper':
        by = y1 - now;
        break;
      case 'below':
        if (!near[1]) return;
        by = y0 + ((y0 - y(near[1], at - apart)) / r.below) * t * r.width - now;
        break;
      case 'above':
        if (!near[4]) return;
        by = y1 - ((y(near[4], at + 2 * apart) - y1) / r.above) * (1 - t) * r.width - now;
        break;
      default: {
        const left = this.#leftOut[i];
        if (!left) return;
        const miss = this.#miss(
          name,
          left,
          near.slice(left.j - i),
          at + (left.j - i) * apart,
          apart,
          gds,
          logs,
        );
        by = miss * left.share * acrossGap(t);
      }
    }
    // Where the table lacks a value the miss needs, there is nothing to move by.
    if (by !== by) return;
    if (logs) out.ln[k - out.from] = now + by;
    else put(out, k, now + by);
  }

  /**
   * What the curve `name` gives for a stored point that it is drawn without, less the stored value,
   * on the logarithms (`logs`) or on the values. NaN where the table lacks a value it needs. `near`
   * holds the curves through the stored points from two below the point to two above it, and the
   * point is at `at`. `gds` is the slope at vds = 0, or NaN (see #hasStart).
   */
  #miss(
    name: string,
    { j, read }: LeftOut,
    near: readonly (Points | undefined)[],
    at: number,
    apart: number,
    gds: number,
    logs: boolean,
  ): number {
    const { values } = this.#stored.axes[this.#shifted];
    const isZero = (q: number): boolean => this.#shifted === this.#vds && values[q] === 0;
    const end = isZero(j - 1) || isZero(j + 1);
    const onValues = (end || isZero(j - 2) || isZero(j + 2)) && !this.#hasLogarithms(name, end);
    const [ia, ib, ic, ie] = [at - 2 * apart, at - apart, at + apart, at + 2 * apart];
    const one = this.#without;
    const [slopeB, slopeC] = [isZero(j - 1) ? gds : NaN, isZero(j + 1) ? gds : NaN];
    const [a, b, , c, e] = near;
    drawPoint(read, a, ia, b!, ib, c!, ic, e, ie, onValues, slopeB, slopeC, one, 0);
    const p = near[2]!;
    return logs ? one.ln[0] - lnOf(p, at) : valueOf(one, 0) - valueOf(p, at);
  }

  /** The stored points of a column, or of one column per another, along the last axis from the
   *  stored point `at`. */
  #row(name: string, at: number): Points {
    const point = this.#pointsOf(name);
    const p = points(this.#stored.shape[this.#last]);
    for (let k = 0; k < p.v.length; k++) put(p, k, point(at + k));
    return p;
  }

  /** The stored value of a column, or of one column per another, at each stored point. */
  #pointsOf(name: string): (at: number) => number {
    const [key, per] = name.split('/');
    const { quantities, axes } = this.#stored;
    const vds = axes[this.#vds]?.values;
    const step = this.#storedStep[this.#vds];
    const vdsAt = (at: number): number | undefined => vds?.[Math.floor(at / step) % vds.length];
    const column = quantities.get(key);
    if (per === undefined) {
      if (column) return (at) => valueAt(column, at);
      // At vds = 0 no vgs gives a current, so gm and its slopes are zero there.
      const [slope, gm] = [this.#slope(key), quantities.get('gm')!];
      return (at) => (vdsAt(at) === 0 ? 0 : slope(at) * valueAt(gm, at));
    }
    const unit = quantities.get(per)!;
    const ratio = column
      ? (at: number) => valueAt(column, at) / valueAt(unit, at)
      : this.#slope(key);
    return (at) => {
      if (vdsAt(at) !== 0) return ratio(at);
      const r = this.#atZero && PER_BESIDE_ZERO.get(key) === per ? this.#atZero(key, at) : NaN;
      return typeof r === 'number' ? r : ratio(r.next);
    };
  }

  /** A slope of gm that the table has no column of, for each siemens of gm. */
  #slope(key: string): (at: number) => number {
    const slope = (this.#slopeAt ??= slopesAt(this.#stored));
    return (at) => slope(key, at);
  }
}

/** Each grid that reads as another one with a shift (shiftedGrid). */
const SHIFTED = new WeakMap<Grid, { readonly of: Grid; readonly shift: Shift }>();

/**
 * A stored grid that holds the same points as `grid` and reads between them with one shift: every
 * curve along the axis of `shift` is moved by its own miss (see shift.ts), and the curves along the
 * later axes run through the moved points.
 */
export function shiftedGrid(grid: Grid, shift: Shift): Grid {
  const out = twinOf(grid);
  SHIFTED.set(out, { of: grid, shift });
  return out;
}

const FINE = new WeakMap<Grid, FineTable>();
function fineOf(stored: Grid): FineTable {
  let fine = FINE.get(stored);
  if (!fine) {
    const s = SHIFTED.get(stored);
    fine = s ? new FineTable(stored, s.shift, fineOf(s.of)) : new FineTable(stored);
    FINE.set(stored, fine);
  }
  fine.use();
  return fine;
}

const STORED_READS = new WeakMap<Grid, readonly StoredRead[]>();

/** The quantities of `grid` drawn through their own columns in place of the ratio in READ_PER. */
export function storedReads(grid: Grid): readonly StoredRead[] {
  const read = originOf(grid).stored;
  const stored = SHIFTED.get(read)?.of ?? read;
  const known = sourceOf(stored)?.facts;
  if (known) return joinedReads(known);
  let out = STORED_READS.get(stored);
  if (!out) STORED_READS.set(stored, (out = readStoredReads(stored)));
  return out;
}

/** The same quantities from what is known of each length. */
export const joinedReads = ({ storedReads: byLength }: GridFacts): StoredRead[] =>
  [...READ_PER].flatMap(([quantity, per]) => {
    const points = byLength
      .flat()
      .reduce((n, read) => (read.quantity === quantity ? n + read.points : n), 0);
    return points > 0 ? [{ quantity, per, points }] : [];
  });

function readStoredReads(stored: Grid): StoredRead[] {
  const dVds = stored.axes.findIndex((a) => a.name === 'vds');
  const vds = stored.axes[dVds]?.values;
  const step = strides(stored.shape)[dVds];
  const bad: StoredRead[] = [];
  for (const [quantity, per] of READ_PER) {
    // A slope of gm can have either sign.
    if (SLOPES_OF_GM.has(quantity)) continue;
    const [over, under] = [stored.quantities.get(quantity), stored.quantities.get(per)];
    if (!over || !under) continue;
    const size = stored.shape[stored.shape.length - 1];
    let points = 0;
    for (let from = 0; from < lengthOf(over); from += size) {
      const to = from + size;
      // Where each column has one sign, every ratio is above zero or every one is below it.
      if (signIn(over, from, to) * signIn(under, from, to) > 0) continue;
      const [x, y] = [numbersOf(over, from, to), numbersOf(under, from, to)];
      for (let k = 0; k < size; k++) {
        const r = x[k] / y[k];
        if (r > 0 && r < Infinity) continue;
        if (!vds || vds[Math.floor((from + k) / step) % vds.length] !== 0) points++;
      }
    }
    if (points > 0) bad.push({ quantity, per, points });
  }
  return bad;
}

// --- slices ---------------------------------------------------------------------------------------

/** What a slice reads: a stored grid, the coordinates fixed on it, and the points of each axis left.
 *  Slicing a slice reads the stored grid again, so no read is ever taken of a read. */
interface Origin {
  readonly stored: Grid;
  readonly at: Readonly<Record<string, number>>;
  /** vds follows vgs (see diodeGrid). */
  readonly diode: boolean;
}

const ORIGINS = new WeakMap<GridColumns, Origin>();
const originOf = (grid: Grid): Origin =>
  ORIGINS.get(grid) ?? { stored: grid, at: {}, diode: false };

/** The columns of a slice, each computed when it is first asked for. */
class SliceColumns implements ReadonlyMap<string, Float64Array> {
  readonly #made = new Map<string, Float64Array | undefined>();
  readonly #read: (key: string) => Float64Array;
  constructor(names: Iterable<string>, read: (key: string) => Float64Array) {
    for (const n of names) this.#made.set(n, undefined);
    this.#read = read;
  }
  get size(): number {
    return this.#made.size;
  }
  has(key: string): boolean {
    return this.#made.has(key);
  }
  get(key: string): Float64Array | undefined {
    const made = this.#made.get(key);
    if (made || !this.#made.has(key)) return made;
    const col = this.#read(key);
    this.#made.set(key, col);
    return col;
  }
  keys(): MapIterator<string> {
    return this.#made.keys();
  }
  *values(): MapIterator<Float64Array> {
    for (const k of this.#made.keys()) yield this.get(k)!;
  }
  *entries(): MapIterator<[string, Float64Array]> {
    for (const k of this.#made.keys()) yield [k, this.get(k)!];
  }
  [Symbol.iterator](): MapIterator<[string, Float64Array]> {
    return this.entries();
  }
  forEach(f: (v: Float64Array, k: string, m: ReadonlyMap<string, Float64Array>) => void): void {
    for (const [k, v] of this) f(v, k, this);
  }
}

/** The points of one axis that a slice keeps: `count` of them from point `from` of the finer table,
 *  or its stored points alone. */
interface Cut {
  readonly from: number;
  readonly count: number;
  readonly of?: Int32Array;
}

const ONE: Cut = { from: 0, count: 1 };

/** The grid that reads `o` at the points `cut` of each axis left. */
function sliceOf(o: Origin, cut: (axis: FineAxis) => Cut): Grid {
  const fine = fineOf(o.stored);
  const live = fine.axes.map((a) => !(a.name in o.at) && !(o.diode && a.name === 'vds'));
  const cuts = fine.axes.map((a, d): Cut => (live[d] ? cut(a) : ONE));
  const axes = fine.axes
    .map((a, d) => ({
      name: a.name,
      values:
        cuts[d].of === undefined
          ? a.values.subarray(cuts[d].from, cuts[d].from + cuts[d].count)
          : o.stored.axes[d].values,
    }))
    .filter((_, d) => live[d]);
  const keys = [...o.stored.quantities.keys(), ...slopesGiven(o.stored)];
  if (o.diode) keys.push('vds');
  const shape = axes.map((a) => a.values.length);
  const quantities = new SliceColumns(keys, (key) => column(o, cuts, key));
  const grid: Grid = Object.freeze({
    axes: Object.freeze(axes.map((a) => Object.freeze(a))),
    shape: Object.freeze(shape),
    quantities,
  });
  ORIGINS.set(grid, o);
  return grid;
}

/** A point of a finer table that a read at fixed coordinates uses: an index over every axis but the last, the
 *  index on the last axis, and a weight. */
interface Corner {
  readonly outer: number;
  readonly f: number;
  readonly w: number;
}

/** The points around the fixed coordinates `at`, two along each axis that `at` puts between two points. */
function cornersAt({ axes, step }: FineTable, at: Readonly<Record<string, number>>): Corner[] {
  let corners: Corner[] = [{ outer: 0, f: 0, w: 1 }];
  const last = axes.length - 1;
  for (let d = 0; d <= last; d++) {
    const x = at[axes[d].name];
    if (x === undefined) continue;
    const { i, w } = locate(axes[d].values, x);
    const split: Corner[] = [];
    for (const c of corners) {
      if (w < 1)
        split.push({ outer: c.outer + i * step[d], f: d === last ? i : c.f, w: c.w * (1 - w) });
      if (w > 0)
        split.push({
          outer: c.outer + (i + 1) * step[d],
          f: d === last ? i + 1 : c.f,
          w: c.w * w,
        });
    }
    corners = split;
  }
  return corners;
}

/** `key` at every point of a slice, in row-major order: along each fixed axis the straight line
 *  between the two points of the finer table around the coordinate. */
function column(o: Origin, cuts: readonly Cut[], key: string): Float64Array {
  const fine = fineOf(o.stored);
  const { axes, step } = fine;
  const last = axes.length - 1;
  const size = cuts.reduce((n, c) => n * c.count, 1);
  const out = new Float64Array(size);

  const corners = cornersAt(fine, o.at);
  const line = o.diode ? DIAGONAL + key : key;
  // Row by row along the last axis: every row of a corner is one line of the finer table.
  const { from, count, of } = cuts[last];
  const idx = cuts.map(() => 0);
  for (let row = 0; row < size; row += count) {
    let outer = 0;
    for (let d = 0; d < last; d++)
      outer += (cuts[d].of?.[idx[d]] ?? cuts[d].from + idx[d]) * step[d];
    for (const c of corners) {
      if (count === 1) {
        out[row] += c.w * fine.value(line, outer + c.outer, from + c.f);
        continue;
      }
      const y = fine.whole(line, outer + c.outer);
      for (let k = 0; k < count; k++) out[row + k] += c.w * y[of ? of[k] : from + k];
    }
    for (let d = last - 1; d >= 0 && ++idx[d] === cuts[d].count; d--) idx[d] = 0;
  }
  return out;
}

/** The slice at the stored points of every axis left. */
const storedSlice = (o: Origin): Grid =>
  sliceOf(o, (a) => ({
    from: 0,
    count: a.storedAt.length,
    of: a.storedAt,
  }));

/**
 * The grid read at the `fixed` coordinates, at the stored points of the axes that remain. A
 * coordinate outside its axis is read at the nearest end. A column is read when it is asked for.
 */
export function sliceGrid(grid: Grid, fixed: Readonly<Record<string, number>>): Grid {
  const o = originOf(grid);
  const at = { ...o.at };
  for (const a of grid.axes) if (a.name in fixed) at[a.name] = fixed[a.name];
  return storedSlice({ ...o, at });
}

/**
 * The same grid with its extra points: between neighbouring points of the result, every quantity
 * runs straight. An axis named in `within` keeps only the points that cover that range, from the
 * last one at or below its low end to the first one at or above its high end.
 */
export function fineGrid(
  grid: Grid,
  within: Readonly<Record<string, readonly [number, number]>> = {},
): Grid {
  return sliceOf(originOf(grid), ({ name, values }) => {
    const [lo, hi] = within[name] ?? [-Infinity, Infinity];
    let from = 0;
    while (from + 1 < values.length && values[from + 1] <= lo) from++;
    let to = values.length - 1;
    while (to > from && values[to - 1] >= hi) to--;
    return { from, count: to - from + 1 };
  });
}

/** One axis of fineLines: its points, and the place of each stored point among them. */
export interface PointAxis {
  readonly name: string;
  readonly values: Float64Array;
  readonly storedAt: Int32Array;
}

/** One quantity of a fineGrid, for a caller that reads its points one after another. Only what is asked for is
 *  calculated. `places` gives the place of each axis but the last. */
export interface FineLines {
  /** The axes of the grid, the last one at the end. */
  readonly axes: readonly PointAxis[];
  /** The value at one point of the last axis. It is not kept. */
  readonly value: (places: readonly number[], last: number) => number;
  /** The values at the points [from, to) of the last axis. They are not kept either. */
  readonly part: (places: readonly number[], from: number, to: number) => Float64Array;
  /** The logarithms at the stored points of the last axis. Between two points along a fixed coordinate, it
   *  gives those of both. They are NaN where the value is not above zero. With a `sign` of -1, they are those of
   *  the sizes of the values below zero, and NaN for the others. The caller must not change them. A grid along
   *  V_DS = V_GS has none, because its curve does not run through stored points alone. */
  readonly logs: (places: readonly number[], sign?: 1 | -1) => readonly Float64Array[];
}

/** `key` in the fineGrid of `grid` at the `fixed` coordinates, as fineGrid(sliceGrid(grid, fixed)) has it. */
export function fineLines(
  grid: Grid,
  fixed: Readonly<Record<string, number>>,
  key: string,
): FineLines {
  const from = originOf(grid);
  const at = { ...from.at };
  for (const a of grid.axes) if (a.name in fixed) at[a.name] = fixed[a.name];
  const fine = fineOf(from.stored);
  const name = from.diode ? DIAGONAL + key : key;
  const corners = cornersAt(fine, at);
  const left = fine.axes.flatMap((a, d) =>
    a.name in at || (from.diode && a.name === 'vds') ? [] : [d],
  );
  const steps = left.slice(0, -1).map((d) => fine.step[d]);
  const outerOf = (places: readonly number[]): number =>
    steps.reduce((sum, step, n) => sum + step * places[n], 0);
  return {
    axes: left.map((d) => fine.axes[d]),
    value: (places, last) => {
      fine.use();
      const outer = outerOf(places);
      return corners.reduce((sum, c) => sum + c.w * fine.alone(name, outer + c.outer, last), 0);
    },
    part: (places, from, to) => {
      fine.use();
      const outer = outerOf(places);
      const out = new Float64Array(to - from);
      for (const c of corners) {
        const own = fine.partAlone(name, outer + c.outer, from, to);
        for (let k = 0; k < out.length; k++) out[k] += c.w * own[k];
      }
      return out;
    },
    logs: (places, sign = 1) => {
      if (from.diode) throw new Error('A grid along vds = vgs has no curve of its own.');
      fine.use();
      const outer = outerOf(places);
      return corners.map((c) => fine.logs(key, outer + c.outer, sign));
    },
  };
}

/**
 * `column` over the vgs points of a fineGrid that sweeps vgs alone, without the extra points beside
 * a stored one where it has no finite value (gm/ID where the table holds id = 0). Those points lie
 * on a curve toward a value the table does not have. The result is `column` itself where it has none.
 */
export function dropBesideGaps(grid: Grid, column: Float64Array): Float64Array {
  const at = fineOf(originOf(grid).stored).axes.find((a) => a.name === 'vgs')!.storedAt;
  let out = column;
  at.forEach((f, i) => {
    if (Number.isFinite(column[f])) return;
    if (out === column) out = Float64Array.from(column);
    out.fill(NaN, i > 0 ? at[i - 1] + 1 : 0, at[i + 1] ?? column.length);
  });
  return out;
}

/** The diode fold and whether it had to clamp. Returned together, deliberately: the clamp is the
 *  one thing about this operation a caller must not miss, and a separate predicate they have to
 *  remember to ask is a warning waiting to be dropped. */
export interface DiodeFold {
  readonly grid: Grid;
  /** True where part of the vgs sweep lies outside the characterized vds range, so the diagonal
   *  read the table's edge rather than the point the connection implies. */
  readonly clamped: boolean;
}

/**
 * Collapse the `vds` axis onto the diode diagonal: gate tied to drain, so at every vgs point the
 * table is read at vds = vgs, or at the nearest end of the stored vds. Works for either polarity: a
 * signed PMOS table sweeps both axes negative and the identity holds unchanged. `vds` survives as a
 * quantity column carrying the coordinate read, so a caller can still see where it landed.
 *
 * Returns the grid untouched when there is no live vds axis (already collapsed, or never swept) or
 * no vgs axis to follow; the caller decides whether that is an error in context.
 */
export function diodeGrid(grid: Grid): DiodeFold {
  const vds = grid.axes.find((a) => a.name === 'vds' && a.values.length > 1)?.values;
  const vgs = grid.axes.find((a) => a.name === 'vgs')?.values;
  if (!vds || !vgs) return { grid, clamped: false };
  return {
    grid: storedSlice({ ...originOf(grid), diode: true }),
    clamped: vgs[0] < vds[0] || vgs[vgs.length - 1] > vds[vds.length - 1],
  };
}

/**
 * The value of each of `keys` (default: quantitiesOf) at `point`. One value per axis name; a missing
 * axis is read at its first stored value, and a coordinate outside an axis at the nearest end.
 */
export function interpolate(
  grid: Grid,
  point: Readonly<Record<string, number>>,
  keys: Iterable<string> = quantitiesOf(grid),
): Record<string, number> {
  const at: Record<string, number> = {};
  for (const { name, values } of grid.axes)
    at[name] = Math.min(Math.max(point[name] ?? values[0], values[0]), values[values.length - 1]);
  const o = originOf(grid);
  const full = { ...o, at: { ...o.at, ...at } };
  const none = o.stored.axes.map(() => ONE);
  const out: Record<string, number> = {};
  for (const key of keys) {
    if (!givesQuantity(grid, key)) throw new Error(`grid: unknown quantity "${key}"`);
    out[key] = key in at ? at[key] : column(full, none, key)[0];
  }
  return out;
}
