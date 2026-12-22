// How the values of a family (the axis whose values fan into curves) are placed on one scale from
// the smallest to the largest: the colour of each curve, and the curves a chart opens with. Channel
// lengths are placed by their logarithm, because a table stores them closer together where they are
// short. Every other family is placed linearly. Pure, DOM-free.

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

/** The stored value nearest to the middle of the scale, the two ends left out, or null where there
 *  is none between them. */
export function middleValue(name: string, values: readonly number[]): number | null {
  const inner = values.slice(1, -1);
  return inner.length ? nearest(name, inner, 0.5, values[0], values[values.length - 1]) : null;
}
