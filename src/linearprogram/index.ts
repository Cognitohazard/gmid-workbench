// A linear program: the values, each inside its range, that make a goal as small as possible while weighted sums of them
// are equal to numbers or at most numbers. It is solved by the simplex method. When values, rows or ranges join after
// that, the next solution goes on from the last one. Pure; zero DOM.
//
// No number of a solution is a proof, because the steps round. `leastWith` is one: from a price for each row it adds up a
// limit that no values can pass.

import type { Columns } from './factors';
import { Simplex, type Outcome } from './simplex';

export type { Ending, Outcome } from './simplex';

/** What one operation rounds, relative to its result. */
const ROUNDING = 2 ** -52;

export class LinearProgram {
  /** Each row has one value more, which is what its sum leaves of its right side. It is zero for an equation, and at
   *  least zero otherwise. So every row is an equation. */
  readonly #right: number[] = [];
  readonly #isEquation: boolean[] = [];
  readonly #isRest: boolean[] = [];
  readonly #low: number[] = [];
  readonly #high: number[] = [];
  readonly #goal: number[] = [];
  /** Every entry, in the order in which it was added. */
  readonly #row: number[] = [];
  readonly #column: number[] = [];
  readonly #number: number[] = [];
  /** The values that the rows give, one for each row. The others are at an end of their range. */
  readonly #given: number[] = [];
  readonly #isAtHigh: boolean[] = [];

  /** A value with its range. At least one end is a number. Gives the number of the value. */
  addValue(low: number, high: number, goal = 0): number {
    this.#low.push(low);
    this.#high.push(high);
    this.#goal.push(goal);
    this.#isRest.push(false);
    return this.#isAtHigh.push(Math.abs(high) < Math.abs(low)) - 1;
  }

  /** A weighted sum that is equal to a number, or at most that number. Gives the number of the row. */
  addRow(right: number, isEquation: boolean): number {
    const row = this.#right.push(right) - 1;
    this.#isEquation.push(isEquation);
    const rest = this.addValue(0, isEquation ? 0 : Infinity);
    this.#isRest[rest] = true;
    this.#given.push(rest);
    this.add(row, rest, 1);
    return row;
  }

  /** How often a value counts in a row. Each pair of them is added once at most. */
  add(row: number, value: number, times: number): void {
    this.#row.push(row);
    this.#column.push(value);
    this.#number.push(times);
  }

  setGoal(value: number, goal: number): void {
    this.#goal[value] = goal;
  }

  setRange(value: number, low: number, high: number): void {
    [this.#low[value], this.#high[value]] = [low, high];
    if (!Number.isFinite(this.#isAtHigh[value] ? high : low))
      this.#isAtHigh[value] = !this.#isAtHigh[value];
  }

  /** The values at which the goal is smallest. It goes on from the last solution, and ends after `most` steps. */
  solve(most: number): Outcome {
    const simplex = new Simplex({
      right: this.#right,
      low: Float64Array.from(this.#low),
      high: Float64Array.from(this.#high),
      goal: Float64Array.from(this.#goal),
      byColumns: this.#sorted(this.#column, this.#row, this.#low.length),
      byRows: this.#sorted(this.#row, this.#column, this.#right.length),
      given: Int32Array.from(this.#given),
      isAtHigh: Uint8Array.from(this.#isAtHigh, Number),
    });
    const outcome = simplex.solve(most);
    simplex.given.forEach((value, place) => (this.#given[place] = value));
    simplex.isAtHigh.forEach((is, value) => (this.#isAtHigh[value] = is === 1));
    return outcome;
  }

  /**
   * What the goal can't fall below, for any values inside their ranges that fit the rows. It is a plain sum, and it holds
   * for any prices: each row counts with its price, and each value is at the end that is best for what its prices leave.
   * Without the goal, a result above zero shows that no values fit the rows. There is no limit where a value that the
   * prices leave something of has a range without an end.
   */
  leastWith(prices: ArrayLike<number>, withGoal = true): number {
    // A row that is at most a number can only make the goal larger.
    const priceOf = this.#right.map((_, row) =>
      this.#isEquation[row] ? prices[row] : Math.min(prices[row], 0),
    );
    const left = this.#goal.map((goal) => (withGoal ? goal : 0));
    const size = left.map(Math.abs);
    const count = left.map(() => 2);
    this.#row.forEach((row, k) => {
      const by = priceOf[row] * this.#number[k];
      left[this.#column[k]] -= by;
      size[this.#column[k]] += Math.abs(by);
      count[this.#column[k]]++;
    });
    let [sum, sizes] = [0, 0];
    const addUp = (x: number): void => {
      sum += x;
      sizes += Math.abs(x);
    };
    this.#right.forEach((right, row) => addUp(priceOf[row] * right));
    for (const [value, by] of left.entries()) {
      // The rest of a row adds nothing, because it is zero, or at least zero with a price that has the right sign.
      if (this.#isRest[value]) continue;
      const margin = ROUNDING * count[value] * size[value];
      const ends = [this.#low[value], this.#high[value]];
      const products = [by - margin, by + margin].flatMap((b) =>
        ends.map((end) => (b === 0 ? 0 : b * end)),
      );
      addUp(Math.min(...products));
    }
    return sum - ROUNDING * (left.length + priceOf.length + 2) * sizes;
  }

  /** The entries by columns or by rows. */
  #sorted(by: readonly number[], other: readonly number[], size: number): Columns {
    const start = new Int32Array(size + 1);
    for (const k of by) start[k + 1]++;
    for (let k = 0; k < size; k++) start[k + 1] += start[k];
    const filled = start.slice();
    const [row, number] = [new Int32Array(by.length), new Float64Array(by.length)];
    by.forEach((k, entry) => {
      const at = filled[k]++;
      row[at] = other[entry];
      number[at] = this.#number[entry];
    });
    return { start, row, number };
  }
}
