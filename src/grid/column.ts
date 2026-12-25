// The values of one column of a table. A simulator writes six digits, and a 32-bit number is enough
// to tell any two of them apart, so such a column takes half the memory. Every read gives the number
// of the file, to the last bit: the 32-bit number is only a shorter name for it.
//
// Pure and deterministic. Zero DOM imports.

/** A column whose numbers all have at most six digits, each one stored as the 32-bit number nearest
 *  to it. That is not the number itself, so read it through `valueAt` or `numbersOf`. */
export interface SixDigits {
  readonly six: Float32Array;
}

/** A column of a table as it is stored: plain data, which the browser can store and send. */
export type Column = Float64Array | SixDigits;

/** The largest power of ten that is an exact number. */
const EXACT = 22;
/** Each power of ten up to the smallest 32-bit number: the number nearest to it, and what is left. */
const TEN: Float64Array = new Float64Array(46);
const TEN_REST: Float64Array = new Float64Array(46);
for (let k = 0; k < TEN.length; k++) {
  const power = 10n ** BigInt(k);
  TEN[k] = Number(power);
  TEN_REST[k] = Number(power - BigInt(TEN[k]));
}

// The exponent of a 32-bit number tells how many places its sixth digit is after the point, up to one:
// `PLACES` for the smaller numbers with that exponent, and one place less from `NEXT` on.
const PLACES = new Int8Array(256);
const NEXT = new Float64Array(256);
for (let e = 0; e < 256; e++) {
  const digits = Math.floor((Math.max(e, 1) - 127) * Math.LOG10E * Math.LN2);
  PLACES[e] = 5 - digits;
  NEXT[e] = Number(`1e${digits + 1}`);
}
const NUMBER = new Float32Array(1);
const BITS = new Uint32Array(NUMBER.buffer);

/** The two halves of a number, so that their products are exact. */
const SPLIT = 2 ** 27 + 1;

/** The number of at most six digits that is stored as the 32-bit number `f`. */
function sixDigits(f: number): number {
  const a = Math.abs(f);
  if (!(a > 0 && a < Infinity)) return f;
  NUMBER[0] = a;
  const e = BITS[0] >>> 23;
  const k = a >= NEXT[e] ? PLACES[e] - 1 : PLACES[e];
  let v: number;
  if (k <= 0) v = Math.round(a / TEN[-k]) * TEN[-k];
  else {
    // The six digits as a whole number. One division by an exact power of ten rounds once, as the
    // reading of the text does.
    const n = Math.round(a * TEN[k]);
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
  return f < 0 ? -v : v;
}

/** `values` in half the memory where every one of them comes back exactly, and as they are where one
 *  does not: a number with more digits, or one too small for 32 bits, such as a noise density at
 *  almost no current. */
export function storedColumn(values: Float64Array): Column {
  const six = new Float32Array(values);
  for (let i = 0; i < six.length; i++) if (!Object.is(sixDigits(six[i]), values[i])) return values;
  return { six };
}

/** The value of a column at one point. */
export const valueAt = (column: Column, i: number): number =>
  'six' in column ? sixDigits(column.six[i]) : column[i];

/** The values of a column at the points [from, to). They are not to be changed: they can be the
 *  stored ones. */
export function numbersOf(column: Column, from = 0, to = lengthOf(column)): Float64Array {
  if (!('six' in column))
    return from === 0 && to === column.length ? column : column.subarray(from, to);
  const out = new Float64Array(to - from);
  for (let i = from; i < to; i++) out[i - from] = sixDigits(column.six[i]);
  return out;
}

/** The array that holds a column. */
export const arrayOf = (column: Column): Float64Array | Float32Array =>
  'six' in column ? column.six : column;

/** The number of points of a column. */
export const lengthOf = (column: Column): number => arrayOf(column).length;
