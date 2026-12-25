// Finding every solution of several sums by cutting ranges, with formulas in place of a circuit.

import { describe, expect, it } from 'vitest';
import { solutionsOf, type CutOptions, type Problem, type Solutions, type Term } from './cut';

const OPTIONS: CutOptions = { narrow: 1e-5, finest: 1e-8, most: 2000 };

/** A term that rises with each value it reads. */
const rising = (reads: readonly number[], f: (...x: number[]) => number): Term => ({
  reads,
  limits: (low, high, out) => {
    out.low = f(...reads.map((x) => low[x]));
    out.high = f(...reads.map((x) => high[x]));
  },
});
const fixed = (x: number): Term => rising([], () => x);

/** The solutions of `sums`, each a list of terms with a number of times, for values from `low` to `high`. */
function solved(
  [low, high]: readonly [number, number],
  count: number,
  sums: readonly (readonly (readonly [number, Term])[])[],
  options: Partial<CutOptions> = {},
): Solutions {
  const terms = [...new Set(sums.flatMap((sum) => sum.map(([, term]) => term)))];
  const problem: Problem = {
    values: Array.from({ length: count }, () => ({ low, high, group: 0 })),
    terms,
    sums: sums.map((sum) => ({
      terms: sum.map(([times, term]) => ({ term: terms.indexOf(term), times })),
    })),
  };
  return solutionsOf(problem, { ...OPTIONS, ...options });
}

const x = rising([0], (a) => a);
const y = rising([1], (a) => a);
const cube = rising([0], (a) => a ** 3);
const square = [rising([0], (a) => a * a), rising([1], (a) => a * a)];

describe('the solutions of sums that have to be zero', () => {
  it('are one value where a sum only rises', () => {
    const { found, isAll } = solved([0, 2], 1, [
      [
        [1, cube],
        [-2, fixed(1)],
      ],
    ]);
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
    expect(found[0].values[0]).toBeCloseTo(Math.cbrt(2), 11);
    expect(found[0].error).toBeLessThan(1e-11);
  });

  it('are found together where the sums read the same values', () => {
    // A circle of radius 2 and the line on which both values are equal.
    const { found, isAll } = solved([0, 3], 2, [
      [
        [1, square[0]],
        [1, square[1]],
        [-4, fixed(1)],
      ],
      [
        [1, x],
        [-1, y],
      ],
    ]);
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
    for (const value of found[0].values) expect(value).toBeCloseTo(Math.SQRT2, 11);
  });

  it('are all found where there are several', () => {
    const { found, isAll } = solved([-2, 2], 1, [
      [
        [1, cube],
        [-1, x],
      ],
    ]);
    expect(isAll).toBe(true);
    const values = found.map((f) => f.values[0]).sort((a, b) => a - b);
    expect(values).toHaveLength(3);
    [-1, 0, 1].forEach((value, i) => expect(values[i]).toBeCloseTo(value, 11));
  });

  it('are none where a sum stays on one side of zero', () => {
    const { found, isAll } = solved([-2, 2], 2, [
      [
        [1, rising([0], Math.exp)],
        [1, rising([1], Math.exp)],
        [-0.2, fixed(1)],
      ],
    ]);
    expect(found).toEqual([]);
    expect(isAll).toBe(true);
  });

  it('are one where a solution lies between two parts of a range', () => {
    // The first cut of the range is at 1.
    const { found } = solved([0, 2], 1, [
      [
        [1, x],
        [-1, fixed(1)],
      ],
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].values[0]).toBeCloseTo(1, 11);
  });

  it('can be more than those found, where the search stops at its limit', () => {
    const { isAll, parts } = solved(
      [-2, 2],
      1,
      [
        [
          [1, cube],
          [-1, x],
        ],
      ],
      { most: 2 },
    );
    expect(isAll).toBe(false);
    expect(parts).toBe(2);
  });

  it('keep the limits of every term inside its sum, also of one that has none', () => {
    const open: Term = {
      reads: [0],
      limits: (low, _, out) => {
        out.low = low[0];
        out.high = Infinity;
      },
    };
    const none = solved([1, 2], 1, [[[1, open]]]);
    expect(none).toMatchObject({ found: [], isAll: true });
    const some = solved([-1, 1], 1, [
      [[1, open]],
      [
        [1, x],
        [-0.5, fixed(1)],
      ],
    ]);
    expect(some.found).toEqual([]);
    const both = solved([-1, 1], 1, [
      [[1, open]],
      [
        [1, x],
        [0.5, fixed(1)],
      ],
    ]);
    expect(both.found[0].values[0]).toBeCloseTo(-0.5, 11);
  });
});
