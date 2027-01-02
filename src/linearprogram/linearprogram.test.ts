import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LinearProgram } from './index';

/** Steps that no problem here needs. */
const ENOUGH = 20_000;

/** A program from a goal, ranges, and rows that are each at most or equal to a number. */
function program(of: {
  goal: number[];
  ranges: [number, number][];
  atMost?: [number[], number][];
  equal?: [number[], number][];
}): { lp: LinearProgram; values: number[] } {
  const lp = new LinearProgram();
  const values = of.goal.map((goal, k) => lp.addValue(...of.ranges[k], goal));
  const addRows = (rows: [number[], number][], isEquation: boolean): void => {
    for (const [times, right] of rows) {
      const row = lp.addRow(right, isEquation);
      times.forEach((t, k) => t && lp.add(row, values[k], t));
    }
  };
  addRows(of.atMost ?? [], false);
  addRows(of.equal ?? [], true);
  return { lp, values };
}

describe('a small linear program', () => {
  it('finds the corner at which the goal is smallest, and what each row costs', () => {
    // The textbook problem of 3 x + 5 y with x ≤ 4, 2 y ≤ 12 and 3 x + 2 y ≤ 18.
    const { lp, values } = program({
      goal: [-3, -5],
      ranges: [
        [0, 10],
        [0, 10],
      ],
      atMost: [
        [[1, 0], 4],
        [[0, 2], 12],
        [[3, 2], 18],
      ],
    });
    const found = lp.solve(ENOUGH);
    expect(found.ending).toBe('best');
    expect(found.goal).toBeCloseTo(-36, 12);
    expect(values.map((v) => found.values[v])).toEqual([
      expect.closeTo(2, 12),
      expect.closeTo(6, 12),
    ]);
    expect([...found.prices]).toEqual([0, expect.closeTo(-1.5, 12), expect.closeTo(-1, 12)]);
    expect(lp.leastWith(found.prices)).toBeLessThanOrEqual(-36);
    expect(lp.leastWith(found.prices)).toBeCloseTo(-36, 10);
  });

  it('leaves each value at an end of its range where nothing else holds it', () => {
    const { lp, values } = program({
      goal: [1, -1, 0],
      ranges: [
        [-3, 8],
        [-3, 8],
        [-7, -5],
      ],
    });
    const found = lp.solve(ENOUGH);
    expect(values.map((v) => found.values[v])).toEqual([-3, 8, -5]);
  });

  it('shows by the prices alone that no values fit', () => {
    const { lp } = program({
      goal: [1, 1],
      ranges: [
        [0, 1],
        [0, 1],
      ],
      equal: [[[1, 1], 2.5]],
    });
    const found = lp.solve(ENOUGH);
    expect(found.ending).toBe('none');
    expect(found.goal).toBeCloseTo(0.5, 12);
    expect(lp.leastWith(found.prices, false)).toBeCloseTo(0.5, 12);
  });

  it('says that the goal has no end, and then gives no limit', () => {
    const { lp } = program({
      goal: [-1, 0],
      ranges: [
        [0, Infinity],
        [0, Infinity],
      ],
      atMost: [[[1, -1], 1]],
    });
    expect(lp.solve(ENOUGH).ending).toBe('endless');
    expect(lp.leastWith([-1])).toBe(-Infinity);
  });

  it('comes to an end where many rows meet in one point', () => {
    // The steps of Beale's problem go round without an end when ties are broken by the order of the rows.
    const { lp } = program({
      goal: [-0.75, 150, -0.02, 6],
      ranges: [0, 1, 2, 3].map((): [number, number] => [0, 1000]),
      atMost: [
        [[0.25, -60, -1 / 25, 9], 0],
        [[0.5, -90, -1 / 50, 3], 0],
        [[0, 0, 1, 0], 1],
      ],
    });
    const found = lp.solve(ENOUGH);
    expect(found.ending).toBe('best');
    expect(found.goal).toBeCloseTo(-0.05, 9);
  });

  it('works with an equation that repeats another one', () => {
    const { lp } = program({
      goal: [1, 2],
      ranges: [
        [0, 5],
        [0, 5],
      ],
      equal: [
        [[1, 1], 3],
        [[2, 2], 6],
        [[1, -1], 1],
      ],
    });
    const found = lp.solve(ENOUGH);
    expect(found.ending).toBe('best');
    expect(found.goal).toBeCloseTo(4, 9);
  });

  it('gives no wrong limit for prices of any kind', () => {
    const { lp } = program({
      goal: [-3, -5],
      ranges: [
        [0, 10],
        [0, 10],
      ],
      atMost: [
        [[1, 0], 4],
        [[0, 2], 12],
        [[3, 2], 18],
      ],
    });
    for (const prices of [
      [0, 0, 0],
      [5, -1.5, -1],
      [-3, 0, 2],
      [0, -2.5, -7],
    ])
      expect(lp.leastWith(prices)).toBeLessThanOrEqual(-36);
  });

  it('goes on when a range, a value or a row joins', () => {
    const { lp, values } = program({
      goal: [-3, -5],
      ranges: [
        [0, 10],
        [0, 10],
      ],
      atMost: [[[3, 2], 18]],
    });
    expect(lp.solve(ENOUGH).goal).toBeCloseTo(-45, 12);
    expect(lp.solve(ENOUGH).steps).toBe(0);
    lp.setRange(values[1], 0, 6);
    expect(lp.solve(ENOUGH).goal).toBeCloseTo(-36, 12);
    const row = lp.addRow(1, false);
    lp.add(row, values[0], 1);
    expect(lp.solve(ENOUGH).goal).toBeCloseTo(-33, 12);
    const third = lp.addValue(0, 1, -4);
    lp.add(row, third, -1);
    expect(lp.solve(ENOUGH).goal).toBeCloseTo(-40, 12);
    // A range that loses the end at which its value is.
    lp.setRange(third, -Infinity, 0.5);
    lp.setGoal(third, 0);
    expect(lp.solve(ENOUGH).goal).toBeCloseTo(-34.5, 12);
  });
});

describe('a linear program of any shape', () => {
  /** Numbers from 0 to 1 that look random and are the same in each run. */
  const numbers = (from: number): (() => number) => {
    let state = from;
    return () => (state = (state * 48271) % 2147483647) / 2147483647;
  };

  it('has a limit from its prices that the goal reaches, or prices that show that nothing fits', () => {
    const endings = { best: 0, none: 0, endless: 0, stopped: 0 };
    for (let k = 1; k <= 300; k++) {
      const next = numbers(k * 7919);
      const isWhole = k % 2 === 0;
      const size = 2 + Math.floor(next() * 30);
      const number = (): number => (isWhole ? Math.round(6 * next() - 3) : 6 * next() - 3);
      const ranges = Array.from({ length: size }, (): [number, number] => {
        const low = number();
        return [low, low + Math.abs(number())];
      });
      const inside = ranges.map(([low, high]) => low + (high - low) * (isWhole ? 1 : next()));
      const rows = Array.from({ length: 1 + Math.floor(next() * size) }, () => {
        const times = ranges.map(() => (next() < 0.3 ? number() : 0));
        const sum = times.reduce((s, t, j) => s + t * inside[j], 0);
        return { times, sum, isEquation: next() < 0.4 };
      });
      // Every third one is moved away from the values that fit.
      const away = k % 3 === 0 ? 4 : 0;
      const { lp, values } = program({
        goal: ranges.map(number),
        ranges,
        atMost: rows
          .filter((r) => !r.isEquation)
          .map(({ times, sum }) => [times, sum + (away ? -away : isWhole ? 0 : next())]),
        equal: rows
          .filter((r) => r.isEquation)
          .map(({ times, sum }): [number[], number] => [times, sum + away]),
      });
      const found = lp.solve(ENOUGH);
      endings[found.ending]++;
      if (found.ending === 'none') {
        expect(lp.leastWith(found.prices, false), `problem ${k}`).toBeGreaterThan(0);
        continue;
      }
      expect(found.ending, `problem ${k}`).toBe('best');
      const least = lp.leastWith(found.prices);
      expect(least, `problem ${k}`).toBeGreaterThan(found.goal - 1e-5);
      expect(least, `problem ${k}`).toBeLessThan(found.goal + 1e-5);
      values.forEach((v, j) => {
        expect(found.values[v]).toBeGreaterThan(ranges[j][0] - 1e-6);
        expect(found.values[v]).toBeLessThan(ranges[j][1] + 1e-6);
      });
    }
    expect(endings.best).toBeGreaterThan(150);
    expect(endings.none).toBeGreaterThan(40);
    expect(endings.best + endings.none).toBe(300);
  });
});

/** A saved problem of a circuit. Its columns are values of the circuit, missing amounts, margins and table points, in
 *  this order. Its rows are at most a number, then equal to one, and then cuts, which are at most a number too. */
interface Saved {
  readonly values: number;
  readonly missing: number;
  readonly margins: number;
  readonly rowsAtMost: number;
  readonly rowsEqual: number;
  /** The value to make large. */
  readonly largest: number;
  /** The matrix by columns. */
  readonly start: number[];
  readonly row: number[];
  readonly number: number[];
  readonly right: number[];
  readonly low: (number | null)[];
  readonly high: (number | null)[];
  /** The step at which each point and each cut joins. */
  readonly pointStep: number[];
  readonly cutStep: number[];
  /** What one missing unit costs, and the smallest goal by another solver (HiGHS). */
  readonly steps: readonly { readonly weight: number; readonly goal: number }[];
}

/** The program of a saved problem. Each call brings it to one of its steps. */
function grown(saved: Saved): { lp: LinearProgram; toStep: (step: number) => void } {
  const lp = new LinearProgram();
  const first = saved.values + saved.missing + saved.margins;
  const fixedRows = saved.rowsAtMost + saved.rowsEqual;
  const values = new Map<number, number>();
  const rows = new Map<number, number>();
  const toStep = (step: number): void => {
    const newRows = new Set<number>();
    saved.right.forEach((right, i) => {
      if (rows.has(i) || (i >= fixedRows && saved.cutStep[i - fixedRows] > step)) return;
      rows.set(i, lp.addRow(right, i >= saved.rowsAtMost && i < fixedRows));
      newRows.add(i);
    });
    saved.low.forEach((low, j) => {
      if (j >= first && saved.pointStep[j - first] > step) return;
      const isNew = !values.has(j);
      // A missing amount and the weight of a point are at least zero. An end above what they can be gives each of them
      // a limit.
      const high = saved.high[j] ?? (j < first ? 100 : 1);
      if (isNew) values.set(j, lp.addValue(low!, high));
      for (let k = saved.start[j]; k < saved.start[j + 1]; k++) {
        const i = saved.row[k];
        if (isNew ? rows.has(i) : newRows.has(i))
          lp.add(rows.get(i)!, values.get(j)!, saved.number[k]);
      }
    });
    lp.setGoal(values.get(saved.largest)!, -1);
    for (let k = 0; k < saved.missing; k++)
      lp.setGoal(values.get(saved.values + k)!, saved.steps[step].weight);
  };
  return { lp, toStep };
}

describe.each(['five-transistor', 'telescopic', 'folded-cascode', 'folded-cascode-cost'])(
  'the saved problem %s',
  (name) => {
    const file = new URL(`fixtures/${name}.json`, import.meta.url);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;

    it('has the same goal as by another solver at each step, and the prices show that it is the smallest', () => {
      const { lp, toStep } = grown(saved);
      saved.steps.forEach(({ goal }, step) => {
        toStep(step);
        const found = lp.solve(ENOUGH);
        expect(found.ending).toBe('best');
        expect(Math.abs(found.goal - goal)).toBeLessThan(1e-6);
        const least = lp.leastWith(found.prices);
        expect(least).toBeLessThanOrEqual(found.goal);
        expect(found.goal - least).toBeLessThan(1e-7);
      });
    });

    it('needs few steps to go on, and comes to the same goal as from nothing', () => {
      const going = grown(saved);
      const last = saved.steps.length - 1;
      const steps = saved.steps.map((_, step) => {
        going.toStep(step);
        return going.lp.solve(ENOUGH).steps;
      });
      const anew = grown(saved);
      anew.toStep(last);
      const found = anew.lp.solve(ENOUGH);
      expect(found.goal).toBeCloseTo(going.lp.solve(ENOUGH).goal, 7);
      expect(steps[last]).toBeLessThan(found.steps / 10);
    });

    it('ends after a count of steps, and goes on from there', () => {
      const { lp, toStep } = grown(saved);
      toStep(0);
      const first = lp.solve(50);
      expect([first.ending, first.steps]).toEqual(['stopped', 50]);
      expect(lp.leastWith(first.prices)).toBeLessThanOrEqual(saved.steps[0].goal + 1e-6);
      const second = lp.solve(ENOUGH);
      expect(second.ending).toBe('best');
      expect(Math.abs(second.goal - saved.steps[0].goal)).toBeLessThan(1e-6);
    });
  },
);
