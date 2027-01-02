// The steps of the simplex method for a linear program whose values lie in ranges. Each row gives one value, and every
// other value is at an end of its range. A step moves one of these until another value comes to an end, and the two
// change their parts. Pure; zero DOM.

import { Factors, type Columns } from './factors';

/** What ended the steps. `none`: no values fit the rows. `endless`: the goal falls without an end. `stopped`: the count of
 *  the steps ran out, or they weren't exact enough to go on. */
export type Ending = 'best' | 'none' | 'endless' | 'stopped';

export interface Outcome {
  readonly ending: Ending;
  /** The goal at these values, or where no values fit, by how much they miss the ranges together. */
  readonly goal: number;
  /** Each value by its number (addValue). */
  readonly values: Float64Array;
  /** By how much the goal changes with the right side of each row. Where no values fit, by how much the missing amount
   *  does. */
  readonly prices: Float64Array;
  readonly steps: number;
}

/** How far a value can lie outside its range. */
const OUTSIDE = 1e-7;

/** The goal can still fall by up to this much for each unit of a value. */
const LITTLE = 1e-7;

/** The same for the missing amount, which has to end at zero. */
const LITTLE_MISSING = 1e-9;

/** The factors are made anew after this many exchanges. */
const EXCHANGES = 64;

/** A pivot below this one is used once, and the factors are then made anew. */
const SMALL_PIVOT = 1e-7;

/** A smaller entry of a column doesn't limit its step. */
const ENTRY = 1e-9;

/** A pivot above this one is taken before a smaller one that lies further on. */
const GOOD_PIVOT = 1e-5;

/** After this many steps without a move, the ranges are widened a little until the goal can't fall any more. */
const STALLED = 30;

/** From this size, the weights that compare the columns begin anew. */
const HEAVY = 1e9;

/** A linear program as the steps read it. Every row is an equation. */
export interface Equations {
  readonly right: readonly number[];
  readonly low: Float64Array;
  readonly high: Float64Array;
  readonly goal: Float64Array;
  /** The same entries by values and by rows. */
  readonly byColumns: Columns;
  readonly byRows: Columns;
  /** The value that each row gives at the start, by places. */
  readonly given: Int32Array;
  /** Whether each of the other values is at the high end of its range. */
  readonly isAtHigh: Uint8Array;
}

/** Where the step of a value ends. */
interface Stop {
  /** The place of the value that stops it, or -1 where it comes to the other end of its own range. */
  readonly place: number;
  readonly step: number;
  /** Whether the other value is then at its high end. */
  readonly isHigh: boolean;
}

export class Simplex {
  readonly given: Int32Array;
  readonly isAtHigh: Uint8Array;
  readonly #of: Equations;
  readonly #factors: Factors;
  /** The ranges, which are a little wider while the steps make no progress. */
  #low: Float64Array;
  #high: Float64Array;
  #isWidened = false;
  readonly #values: Float64Array;
  /** The place of each value that a row gives, or -1. */
  readonly #placeOf: Int32Array;
  readonly #prices: Float64Array;
  /** What one unit of each value changes in the goal, or in the missing amount, while the rows hold. */
  readonly #slopes: Float64Array;
  /** The size of one unit of each value, as a weight (Devex). A steep slope of a value with a large weight says little. */
  readonly #weights: Float64Array;
  /** The values of the rows while one value moves, by places. */
  readonly #column: Float64Array;
  /** One row of the solved equations: by rows of the program, and by values. */
  readonly #rowPrices: Float64Array;
  readonly #rowEntries: Float64Array;

  constructor(of: Equations) {
    this.#of = of;
    this.given = of.given;
    this.isAtHigh = of.isAtHigh;
    [this.#low, this.#high] = [of.low, of.high];
    const [rows, values] = [of.right.length, of.low.length];
    this.#factors = new Factors(rows);
    this.#placeOf = new Int32Array(values).fill(-1);
    this.given.forEach((value, place) => (this.#placeOf[value] = place));
    [this.#prices, this.#column, this.#rowPrices] = [0, 1, 2].map(() => new Float64Array(rows));
    [this.#values, this.#slopes, this.#rowEntries] = [0, 1, 2].map(() => new Float64Array(values));
    this.#weights = new Float64Array(values).fill(1);
  }

  solve(most: number): Outcome {
    this.#refresh();
    let stalled = 0;
    /** Whether the slopes are those of the goal at the present values. */
    let areOfGoal = false;
    for (let steps = 0; steps < most; steps++) {
      const missing = this.#missing();
      const isFit = missing === 0;
      if (!isFit || !areOfGoal) this.#readSlopes(isFit);
      areOfGoal = isFit;
      const value = this.#steepest(isFit ? LITTLE : LITTLE_MISSING);
      if (value < 0) {
        // The slopes of old factors are not exact enough for an end.
        if (this.#factors.exchanges) this.#refresh();
        else if (this.#isWidened) this.#setRanges(false);
        else return this.#ended(isFit ? 'best' : 'none', isFit ? this.#goalNow() : missing, steps);
        areOfGoal = false;
        stalled = 0;
        continue;
      }
      this.#readColumn(value);
      const by = this.isAtHigh[value] ? -1 : 1;
      const stop = isFit ? this.#firstStop(value, by) : this.#lastUseful(value, by);
      // The missing amount can't fall without an end, so there the steps are no longer exact enough to go on.
      if (stop.step === Infinity && isFit) return this.#ended('endless', -Infinity, steps);
      if (stop.step === Infinity) return this.#ended('stopped', this.#goalNow(), steps);
      stalled = stop.step < 1e-10 ? stalled + 1 : 0;
      if (stalled > STALLED && !this.#isWidened) {
        this.#setRanges(true);
        stalled = 0;
        areOfGoal = false;
        continue;
      }
      if (this.#move(value, by, stop, isFit)) areOfGoal = false;
    }
    return this.#ended('stopped', this.#goalNow(), most);
  }

  #ended(ending: Ending, goal: number, steps: number): Outcome {
    return { ending, goal, values: this.#values.slice(), prices: this.#prices.slice(), steps };
  }

  #goalNow(): number {
    return this.#of.goal.reduce((sum, goal, value) => sum + goal * this.#values[value], 0);
  }

  /** Makes the factors anew, and with them the values that the rows give. */
  #refresh(): void {
    const { byColumns, right } = this.#of;
    for (let repairs = 0; ; repairs++) {
      const dependent = this.#factors.factor(byColumns, this.given);
      if (!dependent) break;
      const { place, rows } = dependent;
      if (repairs < this.given.length) {
        // The rest of a row without a pivot takes the place of a value that depends on the others.
        const rest = rows.map((row) => this.#restOf(row)).find((of) => this.#placeOf[of] < 0);
        if (rest !== undefined) {
          this.#takeBack(place);
          this.#give(rest, place);
          continue;
        }
      }
      // The rests of all rows never depend on one another.
      for (const at of this.given.keys()) this.#takeBack(at);
      for (const at of this.given.keys()) this.#give(this.#restOf(at), at);
    }
    const sums = this.#column;
    sums.set(right);
    this.#low.forEach((low, value) => {
      if (this.#placeOf[value] >= 0) return;
      const now = (this.#values[value] = this.isAtHigh[value] ? this.#high[value] : low);
      if (now !== 0) this.#addColumn(value, -now, sums);
    });
    this.#factors.solve(sums);
    this.given.forEach((value, place) => (this.#values[value] = sums[place]));
  }

  /** The value that stands for the rest of a row. It is the first value of the row, because both are added together. */
  #restOf(row: number): number {
    const { start, row: values } = this.#of.byRows;
    return values[start[row]];
  }

  /** Puts the value at a place of the rows at the closer end of its range. */
  #takeBack(place: number): void {
    const value = this.given[place];
    this.#placeOf[value] = -1;
    const now = this.#values[value];
    this.isAtHigh[value] = Number(this.#high[value] - now < now - this.#low[value]);
  }

  #give(value: number, place: number): void {
    this.given[place] = value;
    this.#placeOf[value] = place;
  }

  #addColumn(value: number, times: number, to: Float64Array): void {
    const { start, row, number } = this.#of.byColumns;
    for (let k = start[value]; k < start[value + 1]; k++) to[row[k]] += times * number[k];
  }

  /** By how much the values miss their ranges together. Then the prices begin with what a unit of each value changes in
   *  this amount, by places. */
  #missing(): number {
    let missing = 0;
    for (let place = 0; place < this.given.length; place++) {
      const value = this.given[place];
      const [now, low, high] = [this.#values[value], this.#low[value], this.#high[value]];
      if (now < low - OUTSIDE) missing += low - now;
      else if (now > high + OUTSIDE) missing += now - high;
    }
    return missing;
  }

  /** The prices of the rows and the slope of each value, for the goal or for the missing amount. */
  #readSlopes(isOfGoal: boolean): void {
    const { goal, byColumns } = this.#of;
    const { start, row, number } = byColumns;
    const prices = this.#prices;
    for (let place = 0; place < this.given.length; place++) {
      const value = this.given[place];
      const now = this.#values[value];
      prices[place] = isOfGoal
        ? goal[value]
        : now < this.#low[value] - OUTSIDE
          ? -1
          : now > this.#high[value] + OUTSIDE
            ? 1
            : 0;
    }
    this.#factors.solveTransposed(prices);
    for (let value = 0; value < goal.length; value++) {
      if (this.#placeOf[value] >= 0) continue;
      let slope = isOfGoal ? goal[value] : 0;
      for (let k = start[value]; k < start[value + 1]; k++) slope -= prices[row[k]] * number[k];
      this.#slopes[value] = slope;
    }
  }

  /** The value at an end of its range that lowers the amount most for its weight, or -1. */
  #steepest(little: number): number {
    let [steepest, most] = [-1, 0];
    for (let value = 0; value < this.#slopes.length; value++) {
      if (this.#placeOf[value] >= 0 || this.#low[value] === this.#high[value]) continue;
      const slope = this.#slopes[value];
      if (!(this.isAtHigh[value] ? slope > little : slope < -little)) continue;
      const falls = (slope * slope) / this.#weights[value];
      if (falls > most) [steepest, most] = [value, falls];
    }
    return steepest;
  }

  /** How each value that a row gives falls while one value grows. */
  #readColumn(value: number): void {
    this.#column.fill(0);
    this.#addColumn(value, 1, this.#column);
    this.#factors.solve(this.#column);
  }

  /** The end of a step while all values lie in their ranges. Among the values that come to an end at nearly the same
   *  place, the one with the largest pivot stops it, because a small pivot makes the factors inexact. */
  #firstStop(moving: number, by: number): Stop {
    const own = this.#high[moving] - this.#low[moving];
    /** The room of a value until its end in the direction in which it moves. */
    const roomOf = (place: number, grows: number): number => {
      const value = this.given[place];
      const now = this.#values[value];
      return grows > 0 ? this.#high[value] - now : now - this.#low[value];
    };
    let most = Infinity;
    for (let place = 0; place < this.given.length; place++) {
      const grows = -by * this.#column[place];
      const size = Math.abs(grows);
      if (size > ENTRY) most = Math.min(most, (roomOf(place, grows) + OUTSIDE) / size);
    }
    if (!(most < own)) return { place: -1, step: own, isHigh: false };
    let [stop, largest] = [-1, 0];
    for (let place = 0; place < this.given.length; place++) {
      const grows = -by * this.#column[place];
      const size = Math.abs(grows);
      if (size > ENTRY && size > largest && roomOf(place, grows) / size <= most)
        [stop, largest] = [place, size];
    }
    const grows = -by * this.#column[stop];
    return { place: stop, step: Math.max(0, roomOf(stop, grows) / largest), isHigh: grows > 0 };
  }

  /** The end of a step while some values lie outside their ranges. It goes on past the ends of other values, as long as
   *  the missing amount still falls. */
  #lastUseful(moving: number, by: number): Stop {
    const ends: (Stop & { readonly size: number })[] = [];
    for (let place = 0; place < this.given.length; place++) {
      const grows = -by * this.#column[place];
      const size = Math.abs(grows);
      if (size < ENTRY) continue;
      const value = this.given[place];
      const now = this.#values[value];
      const [low, high] = [this.#low[value], this.#high[value]];
      // A value outside its range comes to the near end first, and then to the far one.
      const [near, far] = grows > 0 ? [low, high] : [high, low];
      const isHigh = grows > 0;
      const isBefore = isHigh ? now < near - OUTSIDE : now > near + OUTSIDE;
      const isPast = isHigh ? now > far + OUTSIDE : now < far - OUTSIDE;
      if (isBefore) ends.push({ place, step: Math.abs(near - now) / size, isHigh: !isHigh, size });
      if (Number.isFinite(far) && !isPast)
        ends.push({ place, step: Math.max(0, (far - now) / grows), isHigh, size });
    }
    ends.sort((a, b) => a.step - b.step);
    const own = this.#high[moving] - this.#low[moving];
    let falls = Math.abs(this.#slopes[moving]);
    let last = -1;
    while (last + 1 < ends.length && ends[last + 1].step <= own && falls > 0)
      falls -= ends[++last].size;
    if (last < 0 || (falls > 0 && own < Infinity)) return { place: -1, step: own, isHigh: false };
    let best = last;
    for (let k = last; k >= 0 && ends[k].step >= ends[last].step - 1e-9; k--)
      if (ends[k].size > ends[best].size) best = k;
    if (ends[best].size < GOOD_PIVOT)
      for (let k = last; k >= 0 && ends[best].size < GOOD_PIVOT; k--)
        if (ends[k].size > GOOD_PIVOT) best = k;
    return ends[best];
  }

  /** Moves a value to the end of its step. Gives whether the factors were made anew. */
  #move(value: number, by: number, { place, step, isHigh }: Stop, isOfGoal: boolean): boolean {
    for (let k = 0; k < this.given.length; k++)
      if (this.#column[k] !== 0) this.#values[this.given[k]] -= by * this.#column[k] * step;
    if (place < 0) {
      this.isAtHigh[value] = 1 - this.isAtHigh[value];
      this.#values[value] = this.isAtHigh[value] ? this.#high[value] : this.#low[value];
      return false;
    }
    this.#values[value] += by * step;
    const left = this.given[place];
    const pivot = this.#column[place];
    this.#weigh(value, left, place, isOfGoal);
    this.#values[left] = isHigh ? this.#high[left] : this.#low[left];
    this.isAtHigh[left] = Number(isHigh);
    this.#placeOf[left] = -1;
    this.#give(value, place);
    this.#factors.exchange(place, this.#column);
    if (this.#factors.exchanges < EXCHANGES && Math.abs(pivot) >= SMALL_PIVOT) return false;
    this.#refresh();
    return true;
  }

  /** The weights and the slopes after an exchange of two values, from the row of the solved equations at their place. */
  #weigh(value: number, left: number, place: number, isOfGoal: boolean): void {
    const { start, row, number } = this.#of.byRows;
    const [prices, entries, weights] = [this.#rowPrices, this.#rowEntries, this.#weights];
    prices.fill(0);
    prices[place] = 1;
    this.#factors.solveTransposed(prices);
    entries.fill(0);
    for (let r = 0; r < prices.length; r++)
      if (Math.abs(prices[r]) > 1e-13)
        for (let k = start[r]; k < start[r + 1]; k++) entries[row[k]] += prices[r] * number[k];
    const pivot = this.#column[place];
    const own = Math.max(weights[value], 1);
    const slope = this.#slopes[value] / pivot;
    for (let other = 0; other < entries.length; other++) {
      if (entries[other] === 0 || this.#placeOf[other] >= 0 || other === value) continue;
      const share = entries[other] / pivot;
      weights[other] = Math.max(weights[other], share * share * own);
      if (isOfGoal) this.#slopes[other] -= slope * entries[other];
    }
    this.#slopes[left] = -slope;
    weights[left] = Math.max(own / (pivot * pivot), 1);
    if (weights[left] > HEAVY) weights.fill(1);
  }

  /** Widens the range of each value that a row gives, each by another small amount, so that no two of them come to an end
   *  at the same place. Or takes this back. */
  #setRanges(isWidened: boolean): void {
    this.#isWidened = isWidened;
    [this.#low, this.#high] = [this.#of.low.slice(), this.#of.high.slice()];
    if (isWidened)
      this.given.forEach((value, place) => {
        // The parts of the golden ratio are spread evenly and never the same.
        const by = 10 * OUTSIDE * (1 + ((place * 0.6180339887498949) % 1));
        this.#low[value] -= by;
        this.#high[value] += by;
      });
    this.#refresh();
  }
}
