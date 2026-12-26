// The values of one column of a table, as the app keeps them. Every read gives the number of the file,
// to the last bit.
//
// A column has one part for each length of its table, so that a calculation can hold only the lengths that
// it reads (block.ts). Most curves along the last axis (V_GS) are smooth, so a cubic spline through some of
// the points comes close to all the others. A part stores those points in full. For each other point it
// stores one byte: how far the spline misses the number, in units of its sixth digit. The import checks that
// every number comes back, and a point that does not is stored in full too.
//
// The spline is part of the stored data, because the browser keeps a table for longer than one version of
// this code. A change of what `Row.draw` or `sixDigits` gives needs a new version of the stored record
// (web/src/devstore.ts). Each read of a row also compares it with a checksum, so a table that is read in
// another way than it was stored gives an error and no wrong number.
//
// Pure and deterministic. Zero DOM imports.

import { sumOf } from '../hash';
import { Held } from './held';

/** The values of a column at one length, row after row along the last axis of the grid. */
export interface Part {
  /** The coordinates of the last axis. */
  readonly along: Float64Array;
  /** For each point, what to add to the spline in units of the sixth digit, or FULL. Empty where every value
   *  is in `full`. */
  readonly units: Int8Array;
  /** The values stored in full, row after row. In 32 bits, each one is the nearest to a number of at
   *  most six digits. */
  readonly full: Float32Array | Float64Array;
  /** Where each row starts in `full`, and the end of the last one. Empty with `units`. */
  readonly from: Uint32Array;
  /** A checksum of the values of each row. */
  readonly sums: Uint32Array;
}

/** The values of a column: the numbers themselves, or its parts. Read it through `valueAt` or `numbersOf`. */
export type Column = Float64Array | Parts;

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

/** Writes the values of row `i` of a part into `out`, which has the length of a row. Throws where they are not
 *  the values that were stored. */
export function readRow(part: Part, i: number, out: Float64Array): void {
  drawRow(part, i, out);
  if (sumOf(out) !== part.sums[i])
    throw new Error('The stored values of a table do not read back. Import the table again.');
}

function drawRow({ along, units, full, from }: Part, i: number, out: Float64Array): void {
  const size = along.length;
  const first = i * size;
  if (!units.length) return out.set(full.subarray(first, first + size));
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

/** The part with these values, drawn along the coordinates `along` of the last axis where that is smaller. */
export function storedPart(values: Float64Array, along: Float64Array): Part {
  const size = along.length;
  const rows = values.length / size;
  const units = new Int8Array(values.length);
  const from = new Uint32Array(rows + 1);
  const sums = new Uint32Array(rows);
  for (let i = 0; i < rows; i++) {
    const own = units.subarray(i * size, (i + 1) * size);
    const row = values.subarray(i * size, (i + 1) * size);
    if (size > 2) storeRow(row, along, own);
    sums[i] = sumOf(row);
    from[i + 1] = own.reduce((n, u) => (u === FULL ? n + 1 : n), from[i]);
  }
  const exact = new Float64Array(from[rows]);
  for (let i = 0, s = 0; i < units.length; i++) if (units[i] === FULL) exact[s++] = values[i];
  const half = new Float32Array(exact);
  const full = half.every((f, i) => Object.is(sixDigits(f), exact[i])) ? half : exact;
  const isSmaller = units.length + from.byteLength + full.byteLength < values.byteLength;
  return size > 2 && isSmaller
    ? { along, units, full, from, sums }
    : { along, units: new Int8Array(0), full: values, from: new Uint32Array(0), sums };
}

/** The sign that all values [from, to) of row `i` of a part have, or 0 where they have none in common or one of
 *  them is zero or not finite. `row` gives the values of the row, where the stored ones do not tell. */
function signInRow(
  { units, full, from: starts }: Part,
  i: number,
  from: number,
  to: number,
  row: () => Float64Array,
): number {
  // The spline runs on logarithms where the points in full have one sign, and gives every other point
  // that sign.
  const sign = units.length ? signOf(full, starts[i], starts[i + 1]) : 0;
  return sign || signOf(row(), from, to);
}

// --- reading --------------------------------------------------------------------------------------

/** A part that a calculation reads, with the rows that it read. */
interface OpenPart {
  readonly part: Part;
  readonly rows: Map<number, Float64Array>;
  readonly held: Held;
}

/** What takes more memory than the numbers of a row that is kept [bytes]. */
const ENTRY = 128;

/** A column in parts. It keeps those that a calculation reads for as long as the memory allows (held.ts). */
export class Parts {
  readonly #open: (OpenPart | undefined)[] = [];
  readonly #read: (i: number) => { readonly part: Part; readonly bytes: number };
  readonly #failed: ((why: unknown) => void) | undefined;

  /** `size` is the number of points of one part, `count` that of the parts, and `row` that of the last axis.
   *  `read` gives a part, and the memory that it takes. `failed` hears why a part could not be read, because
   *  a calculation can go on after an error. */
  constructor(
    readonly size: number,
    readonly count: number,
    readonly row: number,
    read: (i: number) => { readonly part: Part; readonly bytes: number },
    failed?: (why: unknown) => void,
  ) {
    this.#read = read;
    this.#failed = failed;
  }

  #at(i: number): OpenPart {
    let open = this.#open[i];
    if (!open) {
      const { part, bytes } = this.#read(i);
      const held = new Held(() => (this.#open[i] = undefined));
      this.#open[i] = open = { part, rows: new Map(), held };
      held.grow(bytes);
    }
    open.held.use();
    return open;
  }

  #orFail<T>(read: () => T): T {
    try {
      return read();
    } catch (why) {
      this.#failed?.(why);
      throw why;
    }
  }

  /** The values of row `i` of the column. They are kept, because a calculation comes back to the same curves
   *  many times. */
  rowAt(i: number): Float64Array {
    return this.#orFail(() => {
      const inPart = this.size / this.row;
      const open = this.#at(Math.floor(i / inPart));
      const own = i % inPart;
      let values = open.rows.get(own);
      if (!values) {
        values = new Float64Array(this.row);
        readRow(open.part, own, values);
        open.rows.set(own, values);
        open.held.grow(values.byteLength + ENTRY);
      }
      return values;
    });
  }

  /** Writes row `i` of the column into `out`, without keeping it. */
  readInto(i: number, out: Float64Array): void {
    this.#orFail(() => {
      const inPart = this.size / this.row;
      readRow(this.#at(Math.floor(i / inPart)).part, i % inPart, out);
    });
  }

  /** The sign of the values [from, to) of the column, a part of one row (see `signIn`). */
  signIn(from: number, to: number): number {
    const i = Math.floor(from / this.row);
    const inPart = this.size / this.row;
    const { part } = this.#orFail(() => this.#at(Math.floor(i / inPart)));
    const first = i * this.row;
    return signInRow(part, i % inPart, from - first, to - first, () => this.rowAt(i));
  }
}

/** The row that `valueAt` read last of all: the values from the point `first` of the column on. */
let last: { column?: Parts; first: number; values: Float64Array } = {
  first: 0,
  values: new Float64Array(0),
};

/** The value of a column at one point. */
export function valueAt(column: Column, i: number): number {
  if (column instanceof Float64Array) return column[i];
  if (last.column !== column || i < last.first || i >= last.first + last.values.length) {
    const row = Math.floor(i / column.row);
    last = { column, first: row * column.row, values: column.rowAt(row) };
  }
  return last.values[i - last.first];
}

/** The sign that all values of a column at the points [from, to) have, a part of one row, or 0 where they
 *  have none in common or one of them is zero or not finite. It reads no more than it needs. */
export const signIn = (column: Column, from: number, to: number): number =>
  column instanceof Float64Array ? signOf(column, from, to) : column.signIn(from, to);

/** The values of a column at the points [from, to). They are not to be changed: they can be the
 *  stored ones. */
export function numbersOf(column: Column, from = 0, to = lengthOf(column)): Float64Array {
  if (column instanceof Float64Array)
    return from === 0 && to === column.length ? column : column.subarray(from, to);
  const size = column.row;
  const [first, last] = [Math.floor(from / size), Math.ceil(to / size)];
  const out = new Float64Array((last - first) * size);
  for (let i = first; i < last; i++)
    column.readInto(i, out.subarray((i - first) * size, (i + 1 - first) * size));
  return out.subarray(from - first * size, to - first * size);
}

/** The number of points of a column. */
export const lengthOf = (column: Column): number =>
  column instanceof Float64Array ? column.length : column.size * column.count;
