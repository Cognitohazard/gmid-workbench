// Quantities that are known by a number or by a text. A netlist can write a width as a name that the
// file gives no value, and two such widths still have a ratio when the name is the same.

import type { CircuitValue } from './types';

/** A number times a unit. The unit is the text of a value that the file does not determine, and it is
 *  empty for a number, so `{w1}` twice in parallel is 2 of the unit `w1`. */
export interface Amount {
  readonly n: number;
  readonly unit: string;
}

/** How far apart two sizes of one circuit may be and still be equal, for the rounding of a search. */
const EQUAL_TOL = 1e-6;

export const amount = (v: CircuitValue | undefined): Amount | undefined =>
  v === undefined
    ? undefined
    : v.value !== undefined
      ? { n: v.value, unit: '' }
      : { n: 1, unit: v.text.toLowerCase() };

export const times = (a: Amount | undefined, b: Amount | undefined): Amount | undefined =>
  a && b ? { n: a.n * b.n, unit: [a.unit, b.unit].filter(Boolean).join('*') } : undefined;

export const over = (a: Amount | undefined, b: Amount | undefined): Amount | undefined =>
  a && b
    ? a.unit === b.unit
      ? { n: a.n / b.n, unit: '' }
      : { n: a.n / b.n, unit: b.unit ? `${a.unit || 1}/${b.unit}` : a.unit }
    : undefined;

export const sum = (xs: readonly (Amount | undefined)[]): Amount | undefined =>
  xs.reduce((a, b) => (a && b && a.unit === b.unit ? { n: a.n + b.n, unit: a.unit } : undefined));

export const parallel = (xs: readonly (Amount | undefined)[]): Amount | undefined => {
  if (xs.length === 1) return xs[0];
  const g = sum(xs.map((x) => (x && !x.unit ? { n: 1 / x.n, unit: '' } : undefined)));
  return g && { n: 1 / g.n, unit: '' };
};

export const same = (a: Amount | undefined, b: Amount | undefined, tol = EQUAL_TOL): boolean =>
  !!a && !!b && a.unit === b.unit && Math.abs(a.n - b.n) <= tol * Math.abs(b.n);

export const known = (x: number | undefined): Amount | undefined =>
  x !== undefined && Number.isFinite(x) ? { n: x, unit: '' } : undefined;
