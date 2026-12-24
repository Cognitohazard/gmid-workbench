// How the values of a family (the axis whose values fan into curves) are placed on one scale from
// the smallest to the largest: the colour of each curve, and the curves a chart opens with. Channel
// lengths are placed by their logarithm, because a table stores them closer together where they are
// short. Every other family is placed linearly. Pure, DOM-free.

import { LENGTH_AXIS, MAX_SLOTS } from './dashboard';

/** The most values a family can have for its curves to be picked one by one with buttons. A denser
 *  family is drawn on the colour scale or sampled. */
export const PICK_MAX = 16;

/** Whether the family is placed by its logarithm. `min` is its smallest value. */
export const isLogFamily = (name: string, min: number): boolean => name === 'l' && min > 0;

/** Where `v` lies between `min` and `max` on the family's scale: 0 at `min`, 1 at `max`. */
export function familyFraction(name: string, v: number, min: number, max: number): number {
  if (!(max > min)) return 0.5;
  return isLogFamily(name, min) ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
}

/** The value nearest to fraction `at` of the family's scale; the smaller one of two equally near. */
function nearest(name: string, values: readonly number[], at: number, lo: number, hi: number) {
  const off = (v: number) => Math.abs(familyFraction(name, v, lo, hi) - at);
  return values.reduce((best, v) => (off(v) < off(best) ? v : best));
}

/**
 * The `n` values a chart opens with: the smallest, the largest, and between them the stored values
 * nearest to equal steps of the family's scale. `values` ascend. No value is taken twice, so a
 * family with more than `n` values always gives `n`.
 */
export function openingValues(name: string, values: readonly number[], n: number): number[] {
  if (values.length <= n) return [...values];
  const lo = values[0];
  const hi = values[values.length - 1];
  const taken = new Set([lo, hi]);
  for (let i = 1; i < n - 1; i++) {
    const free = values.filter((v) => !taken.has(v));
    taken.add(nearest(name, free, i / (n - 1), lo, hi));
  }
  return [...taken].sort((a, b) => a - b);
}

/** The values that a chart opens with where it can draw `values` of several tables: those that the
 *  bench's own table stores (`own`), and others only in the places that fewer than `n` of them leave.
 *  So drawing another table over a chart does not change the curves it opened with. */
export function openingFamily(
  name: string,
  values: readonly number[],
  own: readonly number[],
  n: number,
): number[] {
  const first = openingValues(
    name,
    values.filter((v) => own.includes(v)),
    n,
  );
  const rest = values.filter((v) => !own.includes(v)).slice(0, n - first.length);
  return [...first, ...rest].sort((a, b) => a - b);
}

/** The lengths chosen in a viewer tab: the `stored` ones where a loaded table holds one of them, else
 *  those a chart opens with. `held` ascend, and `own` are those of the bench's own table. An empty
 *  choice holds no length. */
export const chosenLengths = (
  stored: readonly number[] | undefined,
  held: readonly number[],
  own: readonly number[],
): readonly number[] =>
  stored && (!stored.length || stored.some((v) => held.includes(v)))
    ? stored
    : openingFamily(LENGTH_AXIS, held, own, MAX_SLOTS / 2);

/** The stored value nearest to the middle of the scale, the two ends left out, or null where there
 *  is none between them. */
export function middleValue(name: string, values: readonly number[]): number | null {
  const inner = values.slice(1, -1);
  return inner.length ? nearest(name, inner, 0.5, values[0], values[values.length - 1]) : null;
}
