// The values of one column of a table, as the app keeps them. Every read gives the number of the file,
// to the last bit.
//
// Most curves along the last axis (V_GS) are smooth, so a cubic spline through a part of the points
// comes close to all the others. The column stores those points in full. For each other point it stores
// one byte: how far the spline misses the number, in units of its sixth digit. The import checks that
// every number comes back, and a point that does not is stored in full too.
//
// The spline is part of the stored data, because the browser keeps a table for longer than one version of
// this code. A change of what `Row.draw` or `sixDigits` gives needs a new version of the stored record
// (web/src/devstore.ts). Each read of a row also compares it with a checksum, so a table that is read in
// another way than it was stored gives an error and no wrong number.
//
// Pure and deterministic. Zero DOM imports.

import { ContentHash } from '../hash';

/** A column drawn along the last axis of its grid. It is plain data, which the browser can store and
 *  send. Read it through `valueAt` or `numbersOf`. */
export interface Drawn {
  /** The coordinates of the last axis. */
  readonly along: Float64Array;
  /** For each point, what to add to the spline in units of the sixth digit, or FULL. */
  readonly units: Int8Array;
  /** The values stored in full, row after row. In 32 bits, each one is the nearest to a number of at
   *  most six digits. */
  readonly full: Float32Array | Float64Array;
  /** Where each row starts in `full`, and the end of the last one. */
  readonly from: Uint32Array;
  /** A checksum of the values of each row. */
  readonly sums: Uint32Array;
}

export type Column = Float64Array | Drawn;

/** In `units`, a point that is stored in full. */
const FULL = -128;
const MOST_UNITS = 127;

// --- numbers of six digits ------------------------------------------------------------------------

/** The largest power of ten that is an exact number. */
const EXACT = 22;
/** Each power of ten: the number nearest to it, and what is left. */
const TEN = new Float64Array(300);
const TEN_REST = new Float64Array(300);
for (let k = 0; k < TEN.length; k++) {
  const power = 10n ** BigInt(k);
  TEN[k] = Number(power);
  TEN_REST[k] = Number(power - BigInt(TEN[k]));
}

// The exponent of a number tells how many places its sixth digit is after the point, up to one: `PLACES`
// for the smaller numbers with that exponent, and one place less from `NEXT` on.
const PLACES = new Int16Array(2048);
const NEXT = new Float64Array(2048);
for (let e = 0; e < PLACES.length; e++) {
  const digits = Math.floor((e - 1023) * Math.LOG10E * Math.LN2);
  PLACES[e] = Math.min(5 - digits, TEN.length - 1);
  NEXT[e] = Number(`1e${digits + 1}`);
}
const NUMBER = new Float64Array(1);
/** The upper half of the number, where a computer stores the lower half first, as every browser's does. */
const BITS = new Uint32Array(NUMBER.buffer);

/** How many places after the point the sixth digit of `a` is, for a number above zero. */
function placesOf(a: number): number {
  NUMBER[0] = a;
  const e = BITS[1] >>> 20;
  return a >= NEXT[e] ? PLACES[e] - 1 : PLACES[e];
}

/** How many units of its sixth digit a number above zero has. */
const inUnits = (a: number, places: number): number =>
  Math.round(places <= 0 ? a / TEN[-places] : a * TEN[places]);

/** The two halves of a number, so that their products are exact. */
const SPLIT = 2 ** 27 + 1;

/** The number of six digits nearest to `x`, moved away from zero by `units` of its sixth digit. */
function sixDigits(x: number, units = 0): number {
  const a = Math.abs(x);
  if (!(a > 0 && a < Infinity)) return x;
  const k = placesOf(a);
  // The six digits as a whole number. One division by an exact power of ten rounds once, as the
  // reading of the text does.
  const n = inUnits(a, k) + units;
  let v: number;
  if (k <= 0) v = n * TEN[-k];
  else {
    const d = TEN[k];
    v = n / d;
    if (k > EXACT) {
      // The power is rounded too. The remainder n - v * 10^k, calculated without rounding of the
      // product, corrects the quotient.
      const vs = SPLIT * v;
      const v1 = vs - (vs - v);
      const v2 = v - v1;
      const ds = SPLIT * d;
      const d1 = ds - (ds - d);
      const d2 = d - d1;
      const p = v * d;
      const rest = v1 * d1 - p + v1 * d2 + v2 * d1 + v2 * d2;
      v += (n - p - rest - v * TEN_REST[k]) / d;
    }
  }
  return x < 0 ? -v : v;
}

// --- the spline -----------------------------------------------------------------------------------

/** What drawing one row needs: the places of the points in full, their values `y`, the slopes there, and
 *  the spline at every point between them. */
class Row {
  readonly at: Int32Array;
  readonly y: Float64Array;
  readonly spline: Float64Array;
  readonly #width: Float64Array;
  readonly #rise: Float64Array;
  readonly #slope: Float64Array;
  readonly #c: Float64Array;
  readonly #r: Float64Array;

  constructor(readonly size: number) {
    this.at = new Int32Array(size);
    [this.y, this.spline, this.#width, this.#rise, this.#slope, this.#c, this.#r] = Array.from(
      { length: 7 },
      () => new Float64Array(size),
    );
  }

  /** Draws the cubic spline through the first `n` points, at least two, over the coordinates `x`. At each
   *  end its slope is that of the parabola through the last three points. */
  draw(x: Float64Array, n: number): void {
    const { at, y, spline } = this;
    const [h, d, m, c, r] = [this.#width, this.#rise, this.#slope, this.#c, this.#r];
    for (let i = 0; i + 1 < n; i++) {
      h[i] = x[at[i + 1]] - x[at[i]];
      d[i] = (y[i + 1] - y[i]) / h[i];
    }
    if (n === 2) m[0] = m[1] = d[0];
    else {
      const end = (i: number, j: number): number =>
        ((2 * h[i] + h[j]) * d[i] - h[i] * d[j]) / (h[i] + h[j]);
      m[0] = end(0, 1);
      m[n - 1] = end(n - 2, n - 3);
      // The slopes between them give the spline one second slope at each point: a system with three
      // diagonals, solved in one pass down and one up.
      c[0] = 0;
      r[0] = m[0];
      for (let i = 1; i < n - 1; i++) {
        const q = 2 * (h[i - 1] + h[i]) - h[i] * c[i - 1];
        c[i] = h[i - 1] / q;
        r[i] = (3 * (h[i] * d[i - 1] + h[i - 1] * d[i]) - h[i] * r[i - 1]) / q;
      }
      for (let i = n - 2; i > 0; i--) m[i] = r[i] - c[i] * m[i + 1];
    }
    for (let s = 0; s + 1 < n; s++) {
      const [a, b] = [at[s], at[s + 1]];
      const [below, above] = [m[s] - d[s], m[s + 1] - d[s]];
      for (let i = a + 1; i < b; i++) {
        const t = (x[i] - x[a]) / h[s];
        const u = 1 - t;
        spline[i] = y[s] + (t * d[s] + t * u * (u * below - t * above)) * h[s];
      }
    }
  }
}

let row = new Row(0);
/** The one row that is drawn at a time, with room for `size` points. */
const rowOf = (size: number): Row => (row.size < size ? (row = new Row(size)) : row);

/** The sign that the values [from, to) share, or 0 where they share none or one is zero or not finite. The
 *  spline runs on their logarithms where they have one. */
function signOf(values: ArrayLike<number>, from: number, to: number): number {
  const sign = Math.sign(values[from]) || 0;
  for (let i = from; i < to; i++)
    if (Math.sign(values[i]) !== sign || Math.abs(values[i]) === Infinity) return 0;
  return sign;
}

/** The value of a point from the spline there. */
const fromSpline = (sign: number, y: number): number => (sign ? sign * Math.exp(y) : y);

const sumOf = (row: Float64Array): number => new ContentHash().column(row).value;

/** Writes the values of row `i` of a column into `out`, which has the length of a row. Throws where they are
 *  not the values that were stored. */
function readRow(column: Drawn, i: number, out: Float64Array): void {
  if (!readsRow(column, i, out))
    throw new Error('The stored values of a table do not read back. Import the table again.');
}

/** Writes row `i` into `out`, and says whether it holds the values that were stored. */
function readsRow(column: Drawn, i: number, out: Float64Array): boolean {
  drawRow(column, i, out);
  return sumOf(out) === column.sums[i];
}

function drawRow({ along, units, full, from }: Drawn, i: number, out: Float64Array): void {
  const size = along.length;
  const first = i * size;
  const [start, end] = [from[i], from[i + 1]];
  const { at, y, spline } = rowOf(size);
  const isExact = full instanceof Float64Array;
  for (let k = 0, s = start; k < size && s < end; k++) {
    if (units[first + k] !== FULL) continue;
    at[s - start] = k;
    out[k] = isExact ? full[s] : sixDigits(full[s]);
    s++;
  }
  const n = end - start;
  if (n === size) return;
  const sign = signOf(full, start, end);
  for (let s = 0; s < n; s++) y[s] = sign ? Math.log(Math.abs(out[at[s]])) : out[at[s]];
  row.draw(along, n);
  for (let k = 0; k < size; k++) {
    const u = units[first + k];
    if (u !== FULL) out[k] = sixDigits(fromSpline(sign, spline[k]), u);
  }
}

// --- storing --------------------------------------------------------------------------------------

/** The points a row starts with, one in this many. A smaller part would only take more passes. */
const APART = 16;
/** A point comes back even if its spline moves by this share, because another browser can give a logarithm
 *  with another last bit. */
const SLACK = 1e-11;

/** Chooses which points of the row `values` are stored in full (FULL in `units`), and sets `units` at every
 *  other one. */
function storeRow(values: Float64Array, along: Float64Array, units: Int8Array): void {
  const size = values.length;
  const row = rowOf(size);
  const { at, y, spline } = row;
  const sign = signOf(values, 0, size);
  units.fill(0);
  for (let k = 0; k < size - 1; k += APART) units[k] = FULL;
  units[size - 1] = FULL;
  // The points in full tell a read whether the spline runs on logarithms, so one of each sign is there.
  if (!sign) {
    const other = values.findIndex((v) => Math.sign(v) !== Math.sign(values[0]));
    if (other > 0) units[other] = FULL;
  }
  const wanted = sign ? values.map((v) => Math.log(Math.abs(v))) : values;
  // How many units of its sixth digit a point is off for a miss of 1 in `wanted`.
  const perMiss = values.map((v) => {
    if (v === 0 || !Number.isFinite(v)) return Infinity;
    const places = placesOf(Math.abs(v));
    return (sign ? Math.abs(v) : 1) * (places < 0 ? 1 / TEN[-places] : TEN[places]);
  });
  for (let isDone = false; !isDone;) {
    let n = 0;
    for (let k = 0; k < size; k++)
      if (units[k] === FULL) {
        at[n] = k;
        y[n++] = wanted[k];
      }
    row.draw(along, n);
    // Between two points in full, the worst point past the reach of its byte is stored in full too.
    isDone = true;
    for (let s = 0; s + 1 < n; s++) {
      let worst = -1;
      let most = MOST_UNITS;
      for (let k = at[s] + 1; k < at[s + 1]; k++) {
        const miss = Math.abs(spline[k] - wanted[k]);
        const off = miss === 0 ? 0 : miss * perMiss[k];
        if (off <= most) continue;
        most = off;
        worst = k;
      }
      if (worst < 0) continue;
      units[worst] = FULL;
      isDone = false;
    }
    if (!isDone) continue;
    for (let k = 0; k < size; k++) {
      if (units[k] === FULL) continue;
      const u = unitsFrom(fromSpline(sign, spline[k]), values[k], sign !== 0);
      if (u === undefined) isDone = false;
      units[k] = u ?? FULL;
    }
    // One more point in full moves the spline, so the others are counted again.
    if (!isDone) for (let k = 0; k < size; k++) if (units[k] !== FULL) units[k] = 0;
  }
}

/** The units that lead from `x`, the spline at a point, back to its value `v`, or undefined where none do. */
function unitsFrom(x: number, v: number, isLogarithm: boolean): number | undefined {
  const places = x === 0 ? 0 : placesOf(Math.abs(x));
  const u = inUnits(Math.abs(v), places) - inUnits(Math.abs(x), places);
  if (!(Math.abs(u) <= MOST_UNITS)) return undefined;
  const isBack = (moved: number): boolean => Object.is(sixDigits(moved, u), v);
  if (!isBack(x)) return undefined;
  return isLogarithm && !(isBack(x * (1 + SLACK)) && isBack(x * (1 - SLACK))) ? undefined : u;
}

/** `values` in the smaller of the two forms: drawn along the coordinates `along` of the last axis, or as
 *  they are. Numbers with more than six digits stay as they are. */
export function storedColumn(values: Float64Array, along: Float64Array): Column {
  const size = along.length;
  if (size < 3) return values;
  const rows = values.length / size;
  const units = new Int8Array(values.length);
  const from = new Uint32Array(rows + 1);
  const sums = new Uint32Array(rows);
  for (let i = 0; i < rows; i++) {
    const own = units.subarray(i * size, (i + 1) * size);
    const row = values.subarray(i * size, (i + 1) * size);
    storeRow(row, along, own);
    sums[i] = sumOf(row);
    from[i + 1] = own.reduce((n, u) => (u === FULL ? n + 1 : n), from[i]);
  }
  const exact = new Float64Array(from[rows]);
  for (let i = 0, s = 0; i < units.length; i++) if (units[i] === FULL) exact[s++] = values[i];
  const half = new Float32Array(exact);
  const full = half.every((f, i) => Object.is(sixDigits(f), exact[i])) ? half : exact;
  const drawn: Drawn = { along, units, full, from, sums };
  return bytesOf(drawn) < values.byteLength ? drawn : values;
}

// --- reading --------------------------------------------------------------------------------------

/** A row that `valueAt` read, from the point `first` of the column on. */
interface ReadRow {
  readonly column: Drawn | undefined;
  readonly first: number;
  readonly values: Float64Array;
}
/** The rows that it read of each column, because a calculation comes back to the same curves many times. */
let known = new WeakMap<Drawn, Map<number, ReadRow>>();
/** The number of values in them, and the most that they can hold: 32 MB. */
let kept = 0;
const MOST_KEPT = 2 ** 22;
/** The row that it read last of all. */
let last: ReadRow = { column: undefined, first: 0, values: new Float64Array(0) };

/** The value of a column at one point. */
export function valueAt(column: Column, i: number): number {
  if (column instanceof Float64Array) return column[i];
  if (last.column !== column || i < last.first || i >= last.first + last.values.length)
    last = rowAt(column, i);
  return last.values[i - last.first];
}

/** The row of a column that holds the point `i`. */
function rowAt(column: Drawn, i: number): ReadRow {
  const size = column.along.length;
  const first = i - (i % size);
  const had = known.get(column)?.get(first);
  if (had) return had;
  const values = new Float64Array(size);
  readRow(column, first / size, values);
  kept += size;
  if (kept > MOST_KEPT) [known, kept] = [new WeakMap(), size];
  const read = { column, first, values };
  const rows = known.get(column);
  if (rows) rows.set(first, read);
  else known.set(column, new Map([[first, read]]));
  return read;
}

/** The sign that all values of a column at the points [from, to) have, a part of one row, or 0 where they
 *  have none in common or one of them is zero or not finite. It reads no more than it needs. */
export function signIn(column: Column, from: number, to: number): number {
  if (column instanceof Float64Array) return signOf(column, from, to);
  const row = Math.floor(from / column.along.length);
  // The spline runs on logarithms where the points in full have one sign, and gives every other point
  // that sign.
  const sign = signOf(column.full, column.from[row], column.from[row + 1]);
  return sign || signOf(numbersOf(column, from, to), 0, to - from);
}

/** The values of a column at the points [from, to). They are not to be changed: they can be the
 *  stored ones. */
export function numbersOf(column: Column, from = 0, to = lengthOf(column)): Float64Array {
  if (column instanceof Float64Array)
    return from === 0 && to === column.length ? column : column.subarray(from, to);
  const size = column.along.length;
  const [first, last] = [Math.floor(from / size), Math.ceil(to / size)];
  const out = new Float64Array((last - first) * size);
  for (let i = first; i < last; i++)
    readRow(column, i, out.subarray((i - first) * size, (i + 1 - first) * size));
  return out.subarray(from - first * size, to - first * size);
}

/** The arrays that hold a column, without the coordinates of its axis. */
export const arraysOf = (
  column: Column,
): readonly (Float64Array | Float32Array | Int8Array | Uint32Array)[] =>
  column instanceof Float64Array ? [column] : [column.units, column.full, column.from, column.sums];

/** The size of a column in bytes. */
export const bytesOf = (column: Column): number =>
  arraysOf(column).reduce((n, a) => n + a.byteLength, 0);

/** Whether every value of a column comes back as it was stored. */
export function readsBack(column: Column): boolean {
  if (column instanceof Float64Array) return true;
  const out = new Float64Array(column.along.length);
  return column.sums.every((_, i) => readsRow(column, i, out));
}

/** Whether `c`, from outside of this program, has the shape of a column with `points` points. */
export function isColumn(c: unknown, points: number): c is Column {
  if (c instanceof Float64Array) return c.length === points;
  const { along, units, full, from, sums } = (c ?? {}) as Partial<Drawn>;
  return (
    along instanceof Float64Array &&
    units instanceof Int8Array &&
    (full instanceof Float32Array || full instanceof Float64Array) &&
    from instanceof Uint32Array &&
    sums instanceof Uint32Array &&
    units.length === points &&
    sums.length * along.length === points &&
    from.length === sums.length + 1 &&
    from[0] === 0 &&
    from[sums.length] === full.length &&
    sums.every((_, i) => from[i] <= from[i + 1])
  );
}

/** The number of points of a column. */
export const lengthOf = (column: Column): number =>
  column instanceof Float64Array ? column.length : column.units.length;
