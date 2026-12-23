// The symbols of units, such as `V`, `ohm` and `MHz`, as powers of V, A, s, m, K and ten. Pure, and it
// imports nothing, because the parser and the reader of units both use it.

/** The powers of V, A, s, m, K and ten that a unit is the product of. */
export type Powers = readonly number[];

export const NONE: Powers = [0, 0, 0, 0, 0, 0];
const V: Powers = [1, 0, 0, 0, 0, 0];
const A: Powers = [0, 1, 0, 0, 0, 0];
const s: Powers = [0, 0, 1, 0, 0, 0];
const m: Powers = [0, 0, 0, 1, 0, 0];
const K: Powers = [0, 0, 0, 0, 1, 0];
export const ten = (n: number): Powers => [0, 0, 0, 0, 0, n];

/** The product of `a` and the `k`-th power of `b`. */
export const times = (a: Powers, b: Powers, k = 1): Powers => a.map((x, i) => x + k * b[i]);
export const equal = (a: Powers, b: Powers): boolean =>
  a.every((x, i) => Math.abs(x - b[i]) < 1e-9);

/** The units that take a prefix. */
export const UNITS: Readonly<Record<string, Powers>> = {
  V,
  A,
  s,
  m,
  K,
  S: times(A, V, -1),
  ohm: times(V, A, -1),
  Ohm: times(V, A, -1),
  F: times(times(A, s), V, -1),
  H: times(times(V, s), A, -1),
  Hz: times(NONE, s, -1),
  C: times(A, s),
  W: times(V, A),
  J: times(times(V, A), s),
};
const PURE_UNITS: Readonly<Record<string, Powers>> = {
  rad: NONE,
  deg: NONE,
  dB: NONE,
  percent: ten(-2),
  ppm: ten(-6),
};
const PREFIXES: Readonly<Record<string, number>> = {
  a: -18,
  f: -15,
  p: -12,
  n: -9,
  u: -6,
  m: -3,
  k: 3,
  M: 6,
  G: 9,
  T: 12,
};

export const own = <T>(r: Readonly<Record<string, T>>, k: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined;

/** The unit of one symbol: `V`, `Hz`, or either with a prefix, such as `mV`. */
export function symbolUnit(name: string): Powers | undefined {
  const whole = own(UNITS, name) ?? own(PURE_UNITS, name);
  if (whole) return whole;
  const prefix = own(PREFIXES, name.slice(0, 1));
  const unit = own(UNITS, name.slice(1));
  return prefix !== undefined && unit ? times(unit, ten(prefix)) : undefined;
}

/** A unit's spelling with the letters that the table of units has. */
export const plainLetters = (unit: string): string =>
  unit.replace(/[µμ]/g, 'u').replace(/[ΩΩ]/g, 'ohm');

/** The prefix in the letters after a number that spell a unit: `M` in `MHz`, nothing in `V`.
 *  Undefined for letters that spell none. */
export function withoutUnit(letters: string): string | undefined {
  const prefix = /^(?:[mM][eE][gG]|[fpnuµμmkMGT])/.exec(letters)?.[0] ?? '';
  return [prefix, ''].find((p) => {
    const unit = plainLetters(letters.slice(p.length));
    return own(UNITS, unit) ?? own(PURE_UNITS, unit);
  });
}
