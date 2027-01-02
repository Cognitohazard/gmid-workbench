// The limit of a part against designs that are in it.

import { describe, expect, it } from 'vitest';
import type { Ranges } from '../divide';
import { loadLibrary } from '../library.fixtures';
import { asReached, opened, SLOW, type OpenDesign } from './mix.fixtures';
import { allOf, Part, readsOf } from './part';

/** The ranges around a design, which end where the ranges of its values end. */
const around = ({ at, ranges: { low, high } }: OpenDesign, by: number): Ranges => ({
  low: low.map((x, i) => Math.max(Math.min(x, at[i]), at[i] - by)),
  high: high.map((x, i) => Math.min(Math.max(x, at[i]), at[i] + by)),
});

/** A limit holds up to the error of the common search, which found the design. */
const EXACT = 1e-4;

describe('a part that holds a design', () => {
  it.each(loadLibrary())('is not ruled out at two points: $file', ({ doc }) => {
    const design = asReached(opened(doc, 100, [SLOW]));
    const reads = readsOf(design.places, design.ranges);
    for (const by of [0.03, Infinity]) {
      const { limit } = new Part(design.places, allOf(around(design, by)), reads).closest();
      expect(limit).toBeLessThan(EXACT);
    }
  });
});
