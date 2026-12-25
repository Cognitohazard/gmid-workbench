// Reads a device table between its stored points. Pure and deterministic. Zero DOM imports.
//
// A table is read by straight lines on a finer table. Each interval between two stored points of an
// axis is divided into equal pieces (PIECES), and the value at each extra point comes from a smooth
// curve through the stored points (axis.ts). Every quantity then runs straight between neighbouring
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
// The slopes of gm along vgs are read like columns. Their stored points are calculated from those of
// gm and id (slopes.ts), and their curves are drawn per siemens of gm.
//
// The curve is not linear in the stored values, so the order of the axes matters. Every read takes
// them in the grid's own order (l, vds, vsb, vgs), whichever of them a caller fixes first.
//
// An extra point is computed when a read first needs it, and kept while its table is in use.

import type { Axis, Grid, GridHeader, StoredRead } from '../types';
import { makeGrid, strides } from '../grid';
import { SLOPES_OF_GM } from '../namespace';
import { axisRead, curveAt, locate, type AxisRead } from './axis';
import { leftOut, type LeftOut, type Shift } from './shift';
import {
  isSlopeOf,
  slopeEnd,
  slopesAt,
  slopesGiven,
  wideStep,
  type SlopeAt,
  type SlopeEnd,
} from './slopes';

export { WIDEST_SLOPE_STEP, type SlopeEnd } from './slopes';
export {
  betweenAlong,
  betweenPoints,
  type Between,
  type MarkShift,
  type ProofShift,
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

/** The quantities that a read of `grid` gives: its columns, and the slopes of gm that it calculates. */
export const quantitiesOf = (grid: GridHeader): string[] => [
  ...grid.quantities.keys(),
  ...(ORIGINS.has(grid) ? [] : slopesGiven(grid)),
];

/** The column `key` of `grid` as a read gives it, and undefined where it gives none (quantitiesOf). */
export const columnOf = (grid: Grid, key: string): Float64Array | undefined =>
  grid.quantities.get(key) ??
  (ORIGINS.has(grid) || !isSlopeOf(grid, key)
    ? undefined
    : storedSlice(originOf(grid)).quantities.get(key));

/** Whether a read of `grid` gives `key` (quantitiesOf). */
export const givesQuantity = (grid: GridHeader, key: string): boolean =>
  grid.quantities.has(key) || (!ORIGINS.has(grid) && isSlopeOf(grid, key));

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
  /** Points per stored interval: point `f` is a stored one where `f` is a multiple of it. */
  readonly pieces: number;
}

function fineAxis(axis: Axis): FineAxis {
  const { name, values } = axis;
  const pieces = piecesOf(axis);
  const n = (values.length - 1) * pieces + 1;
  const out = new Float64Array(n);
  const reads: AxisRead[] = [];
  for (let f = 0; f < n; f++) {
    const i = Math.floor(f / pieces);
    const t = (f % pieces) / pieces;
    out[f] = t === 0 ? values[i] : values[i] + (values[i + 1] - values[i]) * t;
    reads.push(axisRead(values, i, t));
  }
  return { name, values: out, reads, pieces };
}

/** Values a curve is drawn through. A value whose logarithm exists has it in `ln` and its sign in
 *  `v`; any other has NaN in `ln` and itself in `v`, which is NaN where the table has none. */
interface Points {
  readonly ln: Float64Array;
  readonly v: Float64Array;
}

const points = (n: number): Points => ({ ln: new Float64Array(n), v: new Float64Array(n) });

function put(p: Points, k: number, x: number): void {
  const ln = Math.log(Math.abs(x));
  const held = Number.isFinite(ln);
  p.ln[k] = held ? ln : NaN;
  p.v[k] = held ? Math.sign(x) : x;
}

const valueOf = (p: Points, k: number): number =>
  p.ln[k] === p.ln[k] ? p.v[k] * Math.exp(p.ln[k]) : p.v[k];

/**
 * Draws one point of a curve at `r` into `out[k]`, and says whether it ran on the logarithms of the
 * stored points: it does where they have one sign, unless `onValues` says that a logarithm among
 * them has no meaning. The points are `b[ib]` and `c[ic]` at the ends of the interval, `a[ia]` below
 * them and `e[ie]` above. This is the innermost loop of every read, so the places are plain
 * arguments.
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
  out: Points,
  k: number,
): boolean {
  const sign = b.v[ib];
  // Past the ends of the axis, and where the table holds no value, there is no point.
  const hasA = a !== undefined && r.below > 0 && a.v[ia] === a.v[ia];
  const hasE = e !== undefined && r.above > 0 && e.v[ie] === e.v[ie];
  const logs =
    !onValues &&
    b.ln[ib] === b.ln[ib] &&
    c.ln[ic] === c.ln[ic] &&
    c.v[ic] === sign &&
    (!hasA || (a.ln[ia] === a.ln[ia] && a.v[ia] === sign)) &&
    (!hasE || (e.ln[ie] === e.ln[ie] && e.v[ie] === sign));
  if (logs) {
    out.ln[k] = curveAt(r, hasA ? a.ln[ia] : NaN, b.ln[ib], c.ln[ic], hasE ? e.ln[ie] : NaN);
    out.v[k] = sign;
  } else {
    const [yb, yc] = [valueOf(b, ib), valueOf(c, ic)];
    put(out, k, curveAt(r, hasA ? valueOf(a, ia) : NaN, yb, yc, hasE ? valueOf(e, ie) : NaN));
  }
  return logs;
}

/** One quantity along the last axis, at one point of every other axis, over every point of it. */
interface Line {
  readonly out: Float64Array;
  readonly done: Uint8Array;
  /** Every point is computed. */
  full: boolean;
}

/** What a table keeps of its curves or its lines, by name and by the point of every axis but the
 *  last. Past `CAP` all are dropped, and those still in use are computed again. */
const CAP = 4096;
class Kept<T> {
  readonly #by = new Map<string, Map<number, T>>();
  #size = 0;
  get(name: string, outer: number): T | undefined {
    return this.#by.get(name)?.get(outer);
  }
  set(name: string, outer: number, value: T): T {
    if (this.#size >= CAP) this.clear();
    let m = this.#by.get(name);
    if (!m) this.#by.set(name, (m = new Map()));
    m.set(outer, value);
    this.#size++;
    return value;
  }
  clear(): void {
    this.#by.clear();
    this.#size = 0;
  }
}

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
  /** The stored points the curves are drawn through, by the index of the first one of a row. */
  readonly #storedPoints = new Kept<Points>();
  /** The curves already drawn along each axis but the last, at the stored points of the axes after. */
  readonly #drawn: readonly Kept<Points>[];
  readonly #lines = new Kept<Line>();
  readonly #one = points(1);
  readonly #without = points(1);
  /** For each point along vds, whether its curve uses the point vds = 0. */
  readonly #usesZero: readonly boolean[];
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
  /** The number of the last read that used this table (see fineOf). */
  lastRead = 0;

  constructor(stored: Grid, shift?: Shift, unshifted?: FineTable) {
    this.#stored = stored;
    this.axes = unshifted?.axes ?? stored.axes.map(fineAxis);
    this.#shift = shift;
    this.#shifted = this.axes.findIndex((a) => a.name === shift?.axis);
    this.unshifted = unshifted;
    const by = shift?.by;
    const moved = stored.axes[this.#shifted];
    this.#leftOut =
      moved && (by === 'near' || by === 'far')
        ? Array.from(moved.values.subarray(1), (_, i) => leftOut(moved, i, by))
        : [];
    this.#last = this.axes.length - 1;
    this.#storedStep = strides(stored.shape);
    this.step = [...strides(this.axes.slice(0, -1).map((a) => a.values.length)), 0];
    this.#vds = this.axes.findIndex((a) => a.name === 'vds');
    this.#vgs = this.axes.findIndex((a) => a.name === 'vgs');
    this.#drawn = this.axes.slice(0, -1).map(() => new Kept<Points>());
    const vds = stored.axes[this.#vds]?.values;
    this.#usesZero = vds
      ? this.axes[this.#vds].reads.map(({ i, t }) =>
          (t === 0 ? [i] : [i - 1, i, i + 1, i + 2]).some((k) => vds[k] === 0),
        )
      : [];
    this.#own = new Set(storedReads(stored).map((q) => q.quantity));
  }

  /** Lets go of every curve and line. A later read computes what it needs again. */
  drop(): void {
    this.#storedPoints.clear();
    for (const kept of this.#drawn) kept.clear();
    this.#lines.clear();
  }

  /** The value of the line `name` (a column, or a column on the diode diagonal) at point `f` of the
   *  last axis and at `outer`, the index over every other axis. On the diagonal the index on vds
   *  is 0. */
  value(name: string, outer: number, f: number): number {
    const line = this.#line(name, outer);
    if (!line.done[f]) this.#fill(line, name, outer, f, f + 1);
    return line.out[f];
  }

  /** The values of the line `name` at every point of the last axis. */
  whole(name: string, outer: number): Float64Array {
    const line = this.#line(name, outer);
    if (!line.full) {
      this.#fill(line, name, outer, 0, line.out.length);
      line.full = true;
    }
    return line.out;
  }

  #line(name: string, outer: number): Line {
    const kept = this.#lines.get(name, outer);
    if (kept) return kept;
    const n = this.axes[this.#last].values.length;
    const line = { out: new Float64Array(n), done: new Uint8Array(n), full: false };
    return this.#lines.set(name, outer, line);
  }

  #indexOf(outer: number, d: number): number {
    return Math.floor(outer / this.step[d]) % this.axes[d].values.length;
  }

  /** Computes the points [from, to) of a line. */
  #fill(line: Line, name: string, outer: number, from: number, to: number): void {
    const { out, done } = line;
    if (name.startsWith(DIAGONAL)) {
      const key = name.slice(DIAGONAL.length);
      for (let f = from; f < to; f++) out[f] = this.#onDiagonal(key, outer, f);
    } else {
      // A stored point is what the table holds.
      const { pieces } = this.axes[this.#last];
      const stored = this.#storedLine(name, outer);
      const per = READ_PER.get(name);
      const ratio = per && this.#stored.quantities.has(per) && !this.#own.has(name);
      for (let f = from; f < to; f++) {
        if (stored && f % pieces === 0) {
          out[f] = stored[(f / pieces) * this.#storedStep[this.#last]];
          continue;
        }
        const r = ratio ? this.#curve(`${name}/${per}`, outer, f) : NaN;
        out[f] = r === r ? r * this.value(per!, outer, f) : this.#curve(name, outer, f);
      }
    }
    done.fill(1, from, to);
  }

  /** The stored values of `key` at `outer`, where every axis but the last is on a stored point.
   *  Undefined for a slope of gm that the table has no column of. */
  #storedLine(key: string, outer: number): Float64Array | undefined {
    let at = 0;
    for (let d = 0; d < this.#last; d++) {
      const { i, t } = this.axes[d].reads[this.#indexOf(outer, d)];
      if (t !== 0) return undefined;
      at += i * this.#storedStep[d];
    }
    return this.#stored.quantities.get(key)?.subarray(at);
  }

  /** The value of `key` where vds = vgs, on the straight line along vds between the two points
   *  around it, or at the nearest end of vds. */
  #onDiagonal(key: string, outer: number, f: number): number {
    const onLast = this.#vgs === this.#last;
    const vgs = this.axes[this.#vgs].values[onLast ? f : this.#indexOf(outer, this.#vgs)];
    const vds = this.axes[this.#vds].values;
    if (key === 'vds') return Math.min(Math.max(vgs, vds[0]), vds[vds.length - 1]);
    const { i, w } = locate(vds, vgs);
    const at = (up: number): number =>
      this.#vds === this.#last
        ? this.value(key, outer, i + up)
        : this.value(key, outer + (i + up) * this.step[this.#vds], f);
    return (w < 1 ? (1 - w) * at(0) : 0) + (w > 0 ? w * at(1) : 0);
  }

  /** The curve called `name` (a column, or one column per another) at one point. */
  #curve(name: string, outer: number, f: number): number {
    const p = this.#along(name, outer, this.#last - 1);
    const { i, t } = this.axes[this.#last].reads[f];
    if (t === 0 && !(this.#last === this.#vds && name.includes('/'))) return valueOf(p, i);
    this.#draw(name, this.#last, f, [p, p, p, p, p, p], i, 1, this.#one, 0);
    return valueOf(this.#one, 0);
  }

  /**
   * The curve `name` drawn along every axis up to `d`, at the stored points of the last axis. The
   * axes from `d` + 1 to the last but one are on the stored points that `outer` names.
   */
  #along(name: string, outer: number, d: number): Points {
    // Up to the shifted axis, the curves are the unshifted table's.
    if (this.unshifted && d < this.#shifted) return this.unshifted.#along(name, outer, d);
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
    const step = this.step[d] * this.axes[d].pieces;
    const first = outer - f * this.step[d];
    // Nothing to draw on a stored point, except that a ratio at vds = 0 has to be dropped.
    if (t === 0 && !(d === this.#vds && this.#usesZero[f] && name.includes('/')))
      return this.#along(name, outer, d - 1);
    const kept = this.#drawn[d].get(name, outer);
    if (kept) return kept;
    const n = this.#stored.shape[this.#last];
    const last = this.#stored.shape[d] - 1;
    const near = [i - 2, i - 1, i, i + 1, i + 2, i + 3].map((k, n) =>
      k < 0 || k > last || ((n === 0 || n === 5) && d !== this.#shifted)
        ? undefined
        : this.#along(name, first + k * step, d - 1),
    );
    const out = points(n);
    for (let k = 0; k < n; k++) this.#draw(name, d, f, near, k, 0, out, k);
    return this.#drawn[d].set(name, outer, out);
  }

  /**
   * Draws one point of a curve along axis `d` into `out[k]`. `near` holds the curves through the
   * stored points around it, from two below the interval to two above (`undefined` where the axis
   * ends, and for the outer two where this table does not shift the axis). A point is at `at` in
   * each, and `apart` further on in each than in the one before.
   */
  #draw(
    name: string,
    d: number,
    f: number,
    near: readonly (Points | undefined)[],
    at: number,
    apart: number,
    out: Points,
    k: number,
  ): void {
    // At vds = 0 the current is zero, up to the simulator's last digits. Its logarithm there says
    // nothing, so the curve runs on the values themselves. A ratio there is 0/0 on every table, so
    // it has no curve, and the quantity is drawn through its own column. That is no warning.
    const zero = d === this.#vds && this.#usesZero[f];
    if (zero && name.includes('/')) return put(out, k, NaN);
    const r = this.axes[d].reads[f];
    const [, a, b, c, e] = near;
    const [ia, ic, ie] = [at - apart, at + apart, at + 2 * apart];
    const logs = drawPoint(r, a, ia, b!, at, c!, ic, e, ie, zero, out, k);
    if (d === this.#shifted) this.#move(name, r, near, at, apart, logs, out, k);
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
    logs: boolean,
    out: Points,
    k: number,
  ): void {
    const { i, t } = r;
    const y = (p: Points, q: number): number => (logs ? p.ln[q] : valueOf(p, q));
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
          logs,
        );
        by = miss * left.share * 4 * t * (1 - t);
      }
    }
    // Where the table lacks a value the miss needs, there is nothing to move by.
    if (by !== by) return;
    if (logs) out.ln[k] = now + by;
    else put(out, k, now + by);
  }

  /**
   * What the curve `name` gives for a stored point that it is drawn without, less the stored value,
   * on the logarithms (`logs`) or on the values. NaN where the table lacks a value it needs. `near`
   * holds the curves through the stored points from two below the point to two above it, and the
   * point is at `at`.
   */
  #miss(
    name: string,
    { j, read }: LeftOut,
    near: readonly (Points | undefined)[],
    at: number,
    apart: number,
    logs: boolean,
  ): number {
    const { values } = this.#stored.axes[this.#shifted];
    const isZero = (q: number): boolean => this.#shifted === this.#vds && values[q] === 0;
    // A ratio has no point at vds = 0, and a current there no logarithm (see #draw).
    const ratio = name.includes('/');
    const a = ratio && isZero(j - 2) ? undefined : near[0];
    const e = ratio && isZero(j + 2) ? undefined : near[4];
    const zero = !ratio && [j - 2, j - 1, j + 1, j + 2].some(isZero);
    const [ia, ib, ic, ie] = [at - 2 * apart, at - apart, at + apart, at + 2 * apart];
    const one = this.#without;
    drawPoint(read, a, ia, near[1]!, ib, near[3]!, ic, e, ie, zero, one, 0);
    const p = near[2]!;
    return logs ? one.ln[0] - p.ln[at] : valueOf(one, 0) - valueOf(p, at);
  }

  /** The stored points of a column, or of one column per another, along the last axis from the
   *  stored point `at`. */
  #row(name: string, at: number): Points {
    const [key, per] = name.split('/');
    const x = this.#stored.quantities.get(key);
    if (!x) return this.#slopeRow(key, per !== undefined, at);
    const y = per ? this.#stored.quantities.get(per)! : undefined;
    const p = points(this.#stored.shape[this.#last]);
    for (let k = 0; k < p.v.length; k++) put(p, k, y ? x[at + k] / y[at + k] : x[at + k]);
    return p;
  }

  /** The points of a slope of gm that the table has no column of, per siemens of gm or as it is. At
   *  vds = 0 no vgs gives a current, so gm and its slopes are zero there. */
  #slopeRow(key: string, perGm: boolean, at: number): Points {
    const slope = (this.#slopeAt ??= slopesAt(this.#stored));
    const gm = this.#stored.quantities.get('gm')!;
    const vds = this.#stored.axes[this.#vds]?.values;
    const step = this.#storedStep[this.#vds];
    const p = points(this.#stored.shape[this.#last]);
    for (let k = at; k < at + p.v.length; k++) {
      const zero = !perGm && vds?.[Math.floor(k / step) % vds.length] === 0;
      put(p, k - at, zero ? 0 : slope(key, k) * (perGm ? 1 : gm[k]));
    }
    return p;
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
  const out: Grid = { ...grid };
  SHIFTED.set(out, { of: grid, shift });
  return out;
}

const FINE = new WeakMap<Grid, FineTable>();
/** Every table that a read has used. */
const TABLES = new Set<WeakRef<FineTable>>();
/** A table keeps its curves and lines until this many reads in a row use other tables only. The tables
 *  that one design reads in turn then keep theirs for the next design, and those of another condition
 *  go. A design shown to be infeasible needs the most: its proof is repeated on each shifted table, so up
 *  to 20 000 reads lie between two uses of a table. */
const KEEP_READS = 20_000;
let reads = 0;
function fineOf(stored: Grid): FineTable {
  let fine = FINE.get(stored);
  if (!fine) {
    const s = SHIFTED.get(stored);
    fine = s ? new FineTable(stored, s.shift, fineOf(s.of)) : new FineTable(stored);
    FINE.set(stored, fine);
    TABLES.add(new WeakRef(fine));
  }
  reads++;
  // A shifted table reads the curves of the table without the shift too.
  for (let t: FineTable | undefined = fine; t; t = t.unshifted) t.lastRead = reads;
  if (reads % KEEP_READS === 0)
    for (const ref of TABLES) {
      const table = ref.deref();
      if (!table) TABLES.delete(ref);
      else if (reads - table.lastRead >= KEEP_READS) table.drop();
    }
  return fine;
}

const STORED_READS = new WeakMap<Grid, readonly StoredRead[]>();

/** The quantities of `grid` drawn through their own columns in place of the ratio in READ_PER. */
export function storedReads(grid: Grid): readonly StoredRead[] {
  const read = originOf(grid).stored;
  const stored = SHIFTED.get(read)?.of ?? read;
  let out = STORED_READS.get(stored);
  if (!out) {
    const dVds = stored.axes.findIndex((a) => a.name === 'vds');
    const vds = stored.axes[dVds]?.values;
    const step = strides(stored.shape)[dVds];
    const bad: StoredRead[] = [];
    for (const [quantity, per] of READ_PER) {
      // A slope of gm can have either sign.
      if (SLOPES_OF_GM.has(quantity)) continue;
      const x = stored.quantities.get(quantity);
      const y = stored.quantities.get(per);
      if (!x || !y) continue;
      let points = 0;
      for (let k = 0; k < x.length; k++) {
        const r = x[k] / y[k];
        if (r > 0 && r < Infinity) continue;
        if (!vds || vds[Math.floor(k / step) % vds.length] !== 0) points++;
      }
      if (points > 0) bad.push({ quantity, per, points });
    }
    STORED_READS.set(stored, (out = bad));
  }
  return out;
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

const ORIGINS = new WeakMap<GridHeader, Origin>();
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
 *  `every` apart. */
interface Cut {
  readonly from: number;
  readonly count: number;
  readonly every: number;
}

const ONE: Cut = { from: 0, count: 1, every: 1 };

/** The grid that reads `o` at the points `cut` of each axis left. */
function sliceOf(o: Origin, cut: (axis: FineAxis) => Cut): Grid {
  const fine = fineOf(o.stored);
  const live = fine.axes.map((a) => !(a.name in o.at) && !(o.diode && a.name === 'vds'));
  const cuts = fine.axes.map((a, d): Cut => (live[d] ? cut(a) : ONE));
  const axes = fine.axes
    .map((a, d) => ({
      name: a.name,
      values:
        cuts[d].every === 1
          ? a.values.subarray(cuts[d].from, cuts[d].from + cuts[d].count)
          : o.stored.axes[d].values,
    }))
    .filter((_, d) => live[d]);
  const gone = new Set(o.stored.axes.filter((_, d) => !live[d]).map((a) => a.name));
  if (o.diode) gone.delete('vds');
  const keys = quantitiesOf(o.stored).filter((k) => !gone.has(k));
  if (o.diode) keys.push('vds');
  const shape = axes.map((a) => a.values.length);
  let coords: Grid | undefined;
  const quantities = new SliceColumns(new Set([...keys, ...axes.map((a) => a.name)]), (key) =>
    axes.some((a) => a.name === key)
      ? (coords ??= makeGrid(axes, new Map())).quantities.get(key)!
      : column(o, cuts, key),
  );
  const grid: Grid = Object.freeze({
    axes: Object.freeze(axes.map((a) => Object.freeze(a))),
    shape: Object.freeze(shape),
    quantities,
  });
  ORIGINS.set(grid, o);
  return grid;
}

/** `key` at every point of a slice, in row-major order: along each fixed axis the straight line
 *  between the two points of the finer table around the coordinate. */
function column(o: Origin, cuts: readonly Cut[], key: string): Float64Array {
  const fine = fineOf(o.stored);
  const { axes, step } = fine;
  const last = axes.length - 1;
  const size = cuts.reduce((n, c) => n * c.count, 1);
  const out = new Float64Array(size);

  // The corners of the fixed coordinates: an index over every axis but the last, the index on the
  // last axis, and a weight.
  let corners = [{ outer: 0, f: 0, w: 1 }];
  for (let d = 0; d <= last; d++) {
    const x = o.at[axes[d].name];
    if (x === undefined) continue;
    const { i, w } = locate(axes[d].values, x);
    const split: typeof corners = [];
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

  const line = o.diode ? DIAGONAL + key : key;
  // Row by row along the last axis: every row of a corner is one line of the finer table.
  const { from, count, every } = cuts[last];
  const idx = cuts.map(() => 0);
  for (let row = 0; row < size; row += count) {
    let outer = 0;
    for (let d = 0; d < last; d++) outer += (cuts[d].from + idx[d] * cuts[d].every) * step[d];
    for (const c of corners) {
      if (count === 1) {
        out[row] += c.w * fine.value(line, outer + c.outer, from + c.f);
        continue;
      }
      const y = fine.whole(line, outer + c.outer);
      for (let k = 0; k < count; k++) out[row + k] += c.w * y[from + k * every];
    }
    for (let d = last - 1; d >= 0 && ++idx[d] === cuts[d].count; d--) idx[d] = 0;
  }
  return out;
}

/** The slice at the stored points of every axis left. */
const storedSlice = (o: Origin): Grid =>
  sliceOf(o, (a) => ({
    from: 0,
    count: (a.values.length - 1) / a.pieces + 1,
    every: a.pieces,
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
    return { from, count: to - from + 1, every: 1 };
  });
}

/**
 * `column` over the vgs points of a fineGrid that sweeps vgs alone, without the extra points beside
 * a stored one where it has no finite value (gm/ID where the table holds id = 0). Those points lie
 * on a curve toward a value the table does not have. The result is `column` itself where it has none.
 */
export function dropBesideGaps(grid: Grid, column: Float64Array): Float64Array {
  const pieces = fineOf(originOf(grid).stored).axes.find((a) => a.name === 'vgs')?.pieces ?? 1;
  let out = column;
  for (let f = 0; f < column.length; f += pieces) {
    if (Number.isFinite(column[f])) continue;
    if (out === column) out = Float64Array.from(column);
    out.fill(NaN, Math.max(0, f - pieces + 1), f + pieces);
  }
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
