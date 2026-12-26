// Decimal numbers. A file writes a number in decimal digits, and the 64-bit number nearest to it stands for it.
//
// Pure; zero DOM.

/** The largest power of ten that is an exact number. */
const EXACT = 22;
/** Each power of ten: the number nearest to it, and what is left. */
export const TEN = new Float64Array(300);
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
export function placesOf(a: number): number {
  NUMBER[0] = a;
  const e = BITS[1] >>> 20;
  return a >= NEXT[e] ? PLACES[e] - 1 : PLACES[e];
}

/** How many units of its sixth digit a number above zero has. */
export const inUnits = (a: number, places: number): number =>
  Math.round(places <= 0 ? a / TEN[-places] : a * TEN[places]);

/** The two halves of a number, so that their products are exact. */
const SPLIT = 2 ** 27 + 1;

/** Whether `decimal` gives the nearest number for `n`, an exact whole number, at these places. */
export function isDecimal(n: number, places: number): boolean {
  // One operation on two exact numbers rounds once, as the reading of a text does. Beyond the exact powers, all
  // numbers of up to six digits were compared with what their texts give.
  return Math.abs(places) <= EXACT || (n < 1e6 && places > 0 && places < TEN.length);
}

/** The number nearest to `n` / 10^`places`, for a whole number `n` above or at zero (isDecimal). */
export function decimal(n: number, places: number): number {
  if (places <= 0) return n * TEN[-places];
  const d = TEN[places];
  const v = n / d;
  if (places <= EXACT) return v;
  // The power is rounded too. The remainder n - v * 10^places, calculated without rounding of the product,
  // corrects the quotient.
  const vs = SPLIT * v;
  const v1 = vs - (vs - v);
  const v2 = v - v1;
  const ds = SPLIT * d;
  const d1 = ds - (ds - d);
  const d2 = d - d1;
  const p = v * d;
  const rest = v1 * d1 - p + v1 * d2 + v2 * d1 + v2 * d2;
  return v + (n - p - rest - v * TEN_REST[places]) / d;
}

/** The number of six digits nearest to `x`, moved away from zero by `units` of its sixth digit. */
export function sixDigits(x: number, units = 0): number {
  const a = Math.abs(x);
  if (!(a > 0 && a < Infinity)) return x;
  const places = placesOf(a);
  const v = decimal(inUnits(a, places) + units, places);
  return x < 0 ? -v : v;
}
