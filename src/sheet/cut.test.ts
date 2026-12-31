// Finding every solution of several sums by cutting ranges, with formulas in place of a circuit.

import { describe, expect, it } from 'vitest';
import {
  isSomeLeft,
  solutionsOf,
  type CutOptions,
  type Problem,
  type Solutions,
  type Term,
} from './cut';

const OPTIONS: CutOptions = { narrow: 1e-5, finest: 1e-8, most: 20_000 };

/** A term that rises with each value it reads. `slope` is its slope along each of them where it is a straight line. The
 *  slopes of the others are known at one point alone, from a small move up, or down where they have no number above. */
const rising = (reads: readonly number[], f: (...x: number[]) => number, slope?: number): Term => ({
  reads,
  limits: (low, high, out) => {
    out.low = f(...reads.map((x) => low[x]));
    out.high = f(...reads.map((x) => high[x]));
  },
  line: (low, high, out) => {
    const at = reads.map((x) => (low[x] + high[x]) / 2);
    out[0] = out[1] = f(...at);
    const moved = (i: number, by: number): number =>
      (f(...at.map((v, k) => (k === i ? v + by : v))) - out[0]) / by;
    reads.forEach((_, i) => {
      out[2 * i + 2] = out[2 * i + 3] =
        slope ?? [moved(i, 1e-9), moved(i, -1e-9)].find(Number.isFinite) ?? NaN;
    });
    const isPoint = reads.every((x) => low[x] === high[x]);
    return (slope !== undefined || isPoint) && out.every(Number.isFinite);
  },
});
const fixed = (x: number): Term => rising([], () => x, 0);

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
    // The last sums set the values.
    setBy: Array.from({ length: count }, (_, i) => Math.max(-1, sums.length - count + i)),
  };
  return solutionsOf(problem, { ...OPTIONS, ...options });
}

const x = rising([0], (a) => a, 1);
const y = rising([1], (a) => a, 1);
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
    const at = (most: number): Solutions =>
      solved(
        [-2, 2],
        1,
        [
          [
            [1, cube],
            [-1, x],
          ],
        ],
        { most },
      );
    const [all, some] = [at(Infinity), at(20)];
    expect([all.isAll, some.isAll]).toEqual([true, false]);
    expect(some.reads).toBeLessThan(all.reads / 2);
  });

  it('are exact where a sum hardly tells two values apart', () => {
    const { found, isAll, reads } = solved([0, 3], 2, [
      [
        [1, x],
        [1, y],
        [-2, fixed(1)],
      ],
      [
        [1, x],
        [1.01, y],
        [-2.01, fixed(1)],
      ],
    ]);
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
    for (const value of found[0].values) expect(value).toBeCloseTo(1, 11);
    expect(reads).toBeLessThan(OPTIONS.most);
  });

  it('are found where a small term beside large ones sets a value', () => {
    // As a node that only a leakage of 1e-8 of the other currents sets, so their rounding moves it by about 1e-10. The
    // limits of a second leakage are all that is known of it.
    const leakage: Term = {
      reads: [0],
      limits: (_low, _high, out) => void ([out.low, out.high] = [0, 1e-13]),
      line: () => false,
    };
    const inverse: Term['inverse'] = (low, high, out) => void ([out.low, out.high] = [low, high]);
    const [one, other] = [
      { ...x, inverse },
      { ...x, inverse },
    ];
    const small = rising([1], (b) => 1e-8 * Math.exp((b - 0.5) / 0.026));
    const { found, isAll } = solved([0, 1], 2, [
      [
        [12.41, one],
        [11.68, other],
        [-12.045, fixed(1)],
        [-1, leakage],
      ],
      [
        [-8.03, one],
        [-16.79, other],
        [12.41 + 1e-8, fixed(1)],
        [-1, small],
      ],
    ]);
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
    for (const value of found[0].values) expect(value).toBeCloseTo(0.5, 5);
  });

  it('are exact where the slopes of the sums leave wide ranges around the only one', () => {
    /** A term of one value whose slope is known at that value, and to `least` and `most` over a range. */
    const sloped = (
      place: number,
      f: (a: number) => number,
      slope: (a: number) => number,
      [least, most]: readonly [number, number],
    ): Term => ({
      reads: [place],
      limits: (low, high, out) => {
        const [half, at] = [(high[place] - low[place]) / 2, f((low[place] + high[place]) / 2)];
        const by = Math.max(-least, most) * half;
        [out.low, out.high] = [at - by, at + by];
      },
      line: (low, high, out) => {
        const at = (low[place] + high[place]) / 2;
        const isPoint = low[place] === high[place];
        out.set([f(at), f(at), ...(isPoint ? [slope(at), slope(at)] : [least, most])]);
        return true;
      },
    });
    const itself = [0, 1].map((place) =>
      sloped(
        place,
        (a) => a,
        () => 1,
        [1, 1],
      ),
    );
    const bowed = [0, 1].map((place) =>
      sloped(
        place,
        (a) => 2 * a * a,
        (a) => 4 * a,
        [-0.95, 0.95],
      ),
    );
    const sum: Term = { ...fixed(0.047872), line: (_low, _high, out) => !!out.fill(0.047872) };
    const { found, isAll } = solved(
      [0, 0.09],
      2,
      [0, 1].map((place) => [
        [1, itself[place]],
        [1, bowed[1 - place]],
        [-1, sum],
      ]),
    );
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
    expect(found[0].around.high[0] - found[0].around.low[0]).toBeGreaterThan(0.05);
    for (const value of found[0].values) expect(value).toBeCloseTo(0.044, 11);
  });

  it('are all found where several lie close together in one place', () => {
    // The two sums together leave (y - 1)³ = (y - 1) * squared.
    const at = (squared: number): Solutions => {
      const near = rising([1], (b) => 1e3 * (b - 1) ** 3);
      const sum = [[1, x] as const, [1, y] as const, [-2, fixed(1)] as const];
      const other = [
        [1, x] as const,
        [1 - 1e3 * squared, y] as const,
        [1, near] as const,
        [1e3 * squared - 2, fixed(1)] as const,
      ];
      return solved([0, 2], 2, [sum, other], { most: 100_000 });
    };
    const { found, isAll } = at(1e-6);
    expect(isAll).toBe(true);
    const ys = found.map(({ values }) => values[1]).sort((a, b) => a - b);
    expect(ys).toHaveLength(3);
    [0.999, 1, 1.001].forEach((y, i) => expect(ys[i]).toBeCloseTo(y, 9));
    // Each one has limits that hold only itself.
    const [first, ...others] = [...found].sort((a, b) => a.values[1] - b.values[1]);
    for (const { around } of others) expect(around.low[1]).toBeGreaterThan(first.around.high[1]);
    expect(at(-1e-6).found).toHaveLength(1);
  });

  it.each([
    // The cut ends with one range around one of them, and the steps from beside it lead to it again.
    [0.662, 19.8e-6],
    [0.901, 16.6e-6],
    // Each one has a range of its own, and the two are closer than a narrow range is wide.
    [0.853, 7.86e-6],
    [0.949, 9.82e-6],
  ])('are listed once each where two lie close together, at %d and %d above it', (at, apart) => {
    const curve: Term = {
      ...rising([0], (a) => a * a),
      line: ([low], [high], out) => {
        [out[0], out[1], out[2], out[3]] = [((low + high) / 2) ** 2, 0, 2 * low, 2 * high];
        out[1] = out[0];
        return true;
      },
    };
    const sum = [
      [1, curve] as const,
      [-2 * at - apart, x] as const,
      [at * (at + apart), fixed(1)] as const,
    ];
    const { found, isAll } = solved([0, 2], 1, [sum]);
    const values = found.map((f) => f.values[0]).sort((a, b) => a - b);
    expect(isAll).toBe(true);
    expect(values).toHaveLength(2);
    [at, at + apart].forEach((value, i) => expect(values[i]).toBeCloseTo(value, 8));
  });

  it('are one of two that are too close to tell apart, and there can be others', () => {
    // The two sums together leave |y - 1| = apart, as at a point of a table where the slope changes.
    const at = (apart: number): Solutions => {
      const bend = rising([1], (b) => 2 * Math.max(b - 1, 0));
      const sum = [[1, x] as const, [1, y] as const, [-2, fixed(1)] as const];
      const other = [[1, x] as const, [1, bend] as const, [-1 - apart, fixed(1)] as const];
      return solved([0, 2], 2, [sum, other]);
    };
    expect(at(1e-4)).toMatchObject({ found: [{}, {}], isAll: true });
    expect(at(2e-6)).toMatchObject({ found: [{}], isAll: false });
  });

  it('are found beside an end past which a term has no number', () => {
    // As the output of an inverter, which is close to a supply.
    const inTable = rising([0], (a) => (a < 0 ? -Infinity : a > 2 ? Infinity : a));
    const other = [
      [1, y],
      [-1, x],
    ] as const;
    // The middle of a narrow range that is left can lie past the end.
    for (const [at, low] of [
      [1e-9, 0],
      [1, 0],
      [2 - 1e-9, 0],
      [1e-6, -1.5e-5],
    ]) {
      const { found, isAll } = solved([low, 2], 2, [
        [
          [1, inTable],
          [-at, fixed(1)],
        ],
        other,
      ]);
      expect(isAll).toBe(true);
      expect(found).toHaveLength(1);
      for (const value of found[0].values) expect(value).toBeCloseTo(at, 11);
    }
  });

  it('are none where one sum too many is not zero', () => {
    const at = (rest: number): Solutions =>
      solved([0, 2], 1, [
        [
          [1, x],
          [-1 - rest, fixed(1)],
        ],
        [
          [1, x],
          [-1, fixed(1)],
        ],
      ]);
    expect(at(0).found).toHaveLength(1);
    expect(at(1e-7)).toMatchObject({ found: [], isAll: true });
  });

  it('are not known where a sum jumps over zero', () => {
    const jump = rising([0], (a) => a + Math.sign(a));
    const { found, isAll, isJump } = solved([-2, 2], 1, [
      [
        [1, jump],
        [-0.1, fixed(1)],
      ],
    ]);
    expect(found).toEqual([]);
    expect({ isAll, isJump }).toEqual({ isAll: false, isJump: true });
  });

  it('are not all known beside a place where a sum of one term touches zero', () => {
    // a²(a - 1) is zero at 1, and it touches zero at 0.
    const touch: Term = {
      reads: [0],
      limits: ([a], [b], out) => {
        const least = a <= 0 && b >= 0 ? 0 : Math.min(a * a, b * b);
        const all = [least, Math.max(a * a, b * b)].flatMap((sq) => [sq * (a - 1), sq * (b - 1)]);
        [out.low, out.high] = [Math.min(...all), Math.max(...all)];
      },
      line: ([a], [b], out) => {
        const at = (a + b) / 2;
        const slope = (v: number): number => 3 * v * v - 2 * v;
        out[0] = out[1] = at * at * (at - 1);
        const slopes = [slope(a), slope(b), ...(a <= 1 / 3 && b >= 1 / 3 ? [slope(1 / 3)] : [])];
        [out[2], out[3]] = [Math.min(...slopes), Math.max(...slopes)];
        return true;
      },
    };
    const { found, isAll, isAllButJumps } = solved([-2.1, 2], 1, [[[1, touch]]]);
    expect(found.map(({ values }) => values[0])).toEqual([expect.closeTo(1, 9)]);
    expect({ isAll, isAllButJumps }).toEqual({ isAll: false, isAllButJumps: false });
  });

  it('are not known where a value has no range, and the search still ends', () => {
    const { found, isAll } = solved([NaN, NaN], 1, [
      [
        [1, x],
        [-0.1, fixed(1)],
      ],
    ]);
    expect({ found, isAll }).toEqual({ found: [], isAll: false });
  });

  it('are not known where a sum is zero at every value of a range', () => {
    // Rounding still leaves a little of it at most of them.
    const flat = rising([0], (a) => (a < 0 ? a : a > 1 ? a - 1 : 1e-17 * Math.sin(1e7 * a)));
    const { found, isAll, isJump } = solved([-2, 2], 1, [
      [
        [1, flat],
        [1, fixed(1)],
        [-1, fixed(1)],
      ],
    ]);
    expect(found).toEqual([]);
    expect({ isAll, isJump }).toEqual({ isAll: false, isJump: false });
  });

  it('are not known where wide limits of a term leave a range of them', () => {
    const between = (width: number): Term => ({
      reads: [],
      limits: (_low, _high, out) => {
        out.low = 0;
        out.high = width;
      },
      line: (_low, _high, out) => {
        [out[0], out[1]] = [0, width];
        return true;
      },
    });
    const at = (width: number): Solutions =>
      solved([-2, 2], 1, [
        [
          [1, x],
          [-1, between(width)],
        ],
      ]);
    expect(at(0.01)).toMatchObject({ found: [], isAll: false, isJump: false });
    // Such a small range is one place.
    const { found, isAll } = at(1e-9);
    expect(isAll).toBe(true);
    expect(found).toHaveLength(1);
  });

  it('keep the limits of every term inside its sum, also of one that has none', () => {
    const open: Term = {
      reads: [0],
      limits: (low, _, out) => {
        out.low = low[0];
        out.high = Infinity;
      },
      line: () => false,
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

describe('a proof that nothing is left', () => {
  /** A term that reads no value and is somewhere between two limits, as a table with its error is. */
  const between = (low: number, high: number): Term => ({
    reads: [],
    limits: (_low, _high, out) => {
      [out.low, out.high] = [low, high];
    },
    line: () => false,
  });
  /** Whether some of the ranges from 0 to 1 are left at 1,000 readings for each value. */
  const isLeft = (
    count: number,
    sums: readonly (readonly (readonly [number, Term])[])[],
    { setBy, stages }: Pick<Problem, 'setBy' | 'stages'>,
  ): boolean | undefined => {
    const terms = [...new Set(sums.flatMap((sum) => sum.map(([, term]) => term)))];
    const problem: Problem = {
      values: Array.from({ length: count }, () => ({ low: 0, high: 1, group: 0 })),
      terms,
      sums: sums.map((sum) => ({
        terms: sum.map(([times, term]) => ({ term: terms.indexOf(term), times })),
      })),
      ...{ setBy, stages },
    };
    return isSomeLeft(problem, { narrow: 1e-3, most: 1000 * count });
  };
  const rises = (i: number): Term => rising([i], (a) => a, 1);

  it('needs no other value where those that are set show it', () => {
    // x - x² is at most 0.25. The other three values can be anything on a sphere.
    const others = [1, 2, 3].map((i) => rising([i], (a) => a * a));
    const sums = [
      [
        [1, x],
        [-1, square[0]],
        [-1, fixed(0.26)],
      ],
      [...others.map((term) => [1, term] as const), [-1, fixed(1)]],
    ] as const;
    expect(isLeft(4, sums, { setBy: [0, 1, -1, -1], stages: [[0]] })).toBe(false);
  });

  it('does not try every range of a value that is known to within an error', () => {
    // Each of three values lies somewhere in a tenth of its range. No fourth value fits beside any of them.
    const known = [0, 1, 2].map((i) => [[1, rises(i)] as const, [-1, between(0.8, 0.9)] as const]);
    const [z, squared] = [rises(3), rising([3], (a) => a * a)];
    const beside = [0, 1, 2].map((i) => [-1e-3, rises(i)] as const);
    const last = [[1, z] as const, [-1, squared] as const, [-1, fixed(0.26)] as const, ...beside];
    const stages = [[0], [1], [2], [3]];
    expect(isLeft(4, [...known, last], { setBy: [0, 1, 2, 3], stages })).toBe(false);
  });
});
