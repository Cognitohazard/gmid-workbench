// The most that a part of a search can give. Each transistor is a mix of the points of its table, and each equation is a
// set of straight lines, so a linear calculation finds the best mix. No real design of the part is better, because it is
// one of the mixes. The limit itself is a plain sum with the prices of this calculation. Pure; zero DOM.

import { LinearProgram, type Outcome } from '../../linearprogram';
import { rangeOf, type Range } from '../span';
import {
  apart,
  Empty,
  missedBy,
  numberLine,
  plusLine,
  timesLine,
  within,
  type Line,
  type Lines,
} from './lines';
import type { Mix, MixRow } from './transistor';

/** What each missing amount costs at first, and then where some of it is left. It lets a calculation begin before the
 *  points are there that fit all rows. */
const COSTS = [300, 3e3, 3e4, 3e5];

/** The most that one amount can miss. */
const MOST_MISSING = 1e3;

/** A missing amount below this is rounding. */
const MISSING = 1e-6;

/** A point whose price is less than this below zero changes nothing. */
const LITTLE = 2e-4;

/** How many points of a transistor join at once. */
const AT_ONCE = 6;

/** How far the solution can be off a curve, in logarithms or in volts. */
const OFF = 2e-4;

/** Up to this margin, one range with the largest margin stands for all points. */
const NARROW = 5e-3;

/** Lines around a curve that are closer together than this stay. */
const APART = 0.05;
/** A range that gets smaller by less than this is not worth new lines. */
const MUCH_LESS = 0.8;
/** How often all curves are narrowed at most. */
const NARROWED = 3;

/** What a part by which a curve is missed costs beside a distance in a table (Mix.distancesFrom). */
const CURVE = 3;

/** How many steps the solver takes at most for one solution. */
const STEPS = 20_000;
/** How often points and lines join at most. */
const ROUNDS = 400;

/** A mix inside the calculation. */
interface Mixed {
  readonly mix: Mix;
  /** The row in which its weights add up to 1, and then that of each row of the mix. */
  readonly one: number;
  readonly rows: readonly {
    readonly of: MixRow;
    readonly row: number;
    /** The rows that keep what it is off inside the margins of the points, upward and downward. */
    readonly margins?: readonly [number, number];
  }[];
  /** The number of the weight of each point that joined. */
  readonly weights: Map<number, number>;
}

/** The best mix of a part. */
export interface Best {
  /** The goal can't be below this for any design of the part. Infinity where no design is there. */
  readonly limit: number;
  /** The goal at the best mix. Undefined where nothing was found. */
  readonly goal?: number;
  /** The number of a line there. */
  readonly at: (line: Line) => number;
  /** The weight of each point of a mix. */
  readonly weightsOf: (mix: Mix) => ReadonlyMap<number, number>;
  /** How much the goal changes with each row of a mix, and with the value of each curve (Lines.bent). */
  readonly priceOf: (of: MixRow | number) => number;
}

const NOTHING: Best = {
  limit: -Infinity,
  at: () => NaN,
  weightsOf: () => new Map(),
  priceOf: () => 0,
};
/** The best of ranges that hold no design. */
export const NONE: Best = { ...NOTHING, limit: Infinity };

/** What the calculation ended with, and the limit that its prices give. */
interface Settled extends Outcome {
  readonly limit: number;
}

/** The calculation of one part. */
export class Limit {
  readonly #program = new LinearProgram();
  /** The number that each value of the lines has in the program. */
  readonly #values: readonly number[];
  readonly #mixes: readonly Mixed[];
  readonly #missing: number[] = [];
  /** The rows that the lines around a curve have, by the value of the curve, with how often the value counts in each. */
  readonly #curves = new Map<number, [row: number, times: number][]>();
  #added = 0;

  constructor(
    readonly lines: Lines,
    mixes: readonly Mix[],
  ) {
    this.#values = lines.low.map((low, i) => this.#program.addValue(low, lines.high[i]));
    this.#addNew();
    this.#narrow();
    this.#mixes = mixes.map((mix) => this.#join(mix));
  }

  /** Adds the rows of the lines that are not there yet. */
  #addNew(): void {
    for (const { line, isEquation, curve } of this.lines.rows.slice(this.#added))
      this.#addLine(line, isEquation, curve);
    this.#added = this.lines.rows.length;
  }

  /** What each point of a mix costs besides, while a mix is brought together. */
  #costs: ReadonlyMap<Mix, Float64Array> = new Map();

  #setGoal({ of }: Line, by = 1): void {
    for (const [value, times] of of) this.#program.setGoal(this.#values[value], by * times);
  }

  /** Brings the lines around each curve closer to it, where the other lines leave it less than its whole range. */
  #narrow(): void {
    const { lines } = this;
    const program = this.#program;
    for (let round = 0; round < NARROWED; round++) {
      let isLess = false;
      for (const at of lines.bent.keys()) {
        const bent = lines.bent[at];
        if (apart(bent) < APART) continue;
        const [low, high] = bent.range;
        const ends = [1, -1].map((side) => side * this.#leastOfLines(bent.x, side));
        if (!(ends[1] - ends[0] < MUCH_LESS * (high - low))) continue;
        lines.narrow(at, [Math.max(ends[0], low), Math.min(ends[1], high)]);
        program.setRange(this.#values[bent.value], lines.low[bent.value], lines.high[bent.value]);
        this.#addNew();
        isLess = true;
      }
      if (!isLess) break;
    }
  }

  /** The least that the lines without the mixes leave of a line, times `side`. */
  #leastOfLines(line: Line, side: number): number {
    const program = this.#program;
    this.#setGoal(line, side);
    const { ending, prices } = program.solve(STEPS);
    const least = ending === 'best' ? program.leastWith(prices) : -Infinity;
    const isNone = ending === 'none' && program.leastWith(prices, false) > MISSING;
    this.#setGoal(line, 0);
    if (isNone) throw new Empty();
    return least + side * line.k;
  }

  #addLine(line: Line, isEquation: boolean, curve?: number): void {
    const size = Math.max(...[...line.of.values()].map(Math.abs));
    const row = this.#program.addRow(-line.k / size, isEquation);
    for (const [value, times] of line.of) this.#program.add(row, this.#values[value], times / size);
    if (curve === undefined) return;
    const rows = this.#curves.get(curve) ?? [];
    this.#curves.set(curve, [...rows, [row, line.of.get(curve)! / size]]);
  }

  #join(mix: Mix): Mixed {
    const program = this.#program;
    const missingIn = (row: number): void => {
      for (const side of [1, -1]) {
        const value = program.addValue(0, MOST_MISSING);
        program.add(row, value, side);
        this.#missing.push(value);
      }
    };
    const one = program.addRow(1, true);
    const rows = mix.rows.map((of) => {
      const row = program.addRow(of.is.k, true);
      for (const [value, times] of of.is.of) program.add(row, this.#values[value], -times);
      missingIn(row);
      if (!of.most) return { of, row };
      const off = program.addValue(-of.most, of.most);
      program.add(row, off, 1);
      if (of.most <= NARROW) return { of, row };
      const margins = [1, -1].map((side) => {
        const limit = program.addRow(0, false);
        program.add(limit, off, side);
        return limit;
      }) as [number, number];
      return { of, row, margins };
    });
    const at: Mixed = { mix, one, rows, weights: new Map() };
    // The points with the least and the greatest of each number.
    for (const { values } of mix.rows) {
      let [low, high] = [-1, -1];
      for (let i = 0; i < mix.size; i++) {
        if (!mix.isIn[i]) continue;
        if (low < 0 || values[i] < values[low]) low = i;
        if (high < 0 || values[i] > values[high]) high = i;
      }
      for (const i of [low, high]) this.#addPoint(at, i);
    }
    return at;
  }

  #addPoint({ mix, one, rows, weights }: Mixed, i: number): boolean {
    if (weights.has(i)) return false;
    const program = this.#program;
    const weight = program.addValue(0, 1, this.#costs.get(mix)?.[i]);
    weights.set(i, weight);
    program.add(one, weight, 1);
    for (const { of, row, margins } of rows) {
      program.add(row, weight, of.values[i]);
      for (const limit of margins ?? []) program.add(limit, weight, -of.margins![i]);
    }
    return true;
  }

  /** What each point of a mix would change for each part of it, at some prices. */
  #pricesOf({ mix, one, rows }: Mixed, prices: ArrayLike<number>): Float64Array {
    const out = new Float64Array(mix.size).fill(-prices[one]);
    const costs = this.#costs.get(mix);
    if (costs) for (let i = 0; i < out.length; i++) out[i] += costs[i];
    for (const { of, row, margins } of rows) {
      const price = prices[row];
      if (price) for (let i = 0; i < out.length; i++) out[i] -= price * of.values[i];
      // A row that is at most a number has a price that is not above zero.
      const off = margins ? Math.min(prices[margins[0]], 0) + Math.min(prices[margins[1]], 0) : 0;
      if (off) for (let i = 0; i < out.length; i++) out[i] += off * of.margins![i];
    }
    return out;
  }

  /** What no design can pass at some prices, and the points that help most. A design has no missing amount, and each of
   *  its transistors is a mix of all points that count. */
  #priced(
    prices: ArrayLike<number>,
    withGoal: boolean,
  ): { readonly least: number; readonly helping: readonly (readonly [Mixed, number])[] } {
    for (const value of this.#missing) this.#program.setRange(value, 0, 0);
    let least = this.#program.leastWith(prices, withGoal);
    for (const value of this.#missing) this.#program.setRange(value, 0, MOST_MISSING);
    const helping = this.#mixes.flatMap((at) => {
      const all = this.#pricesOf(at, prices);
      const best: number[] = [];
      let lowest = 0;
      for (let i = 0; i < all.length; i++) {
        const price = all[i];
        if (!(price < 0) || !at.mix.isIn[i]) continue;
        if (price < lowest) lowest = price;
        if (price > -LITTLE) continue;
        if (best.length === AT_ONCE && price >= all[best[AT_ONCE - 1]]) continue;
        best.push(i);
        best.sort((a, b) => all[a] - all[b]);
        best.length = Math.min(best.length, AT_ONCE);
      }
      least += lowest;
      return best.map((i) => [at, i] as const);
    });
    return { least, helping };
  }

  /** Solves until no point and no line of a curve changes anything, or until the limit is `enough` close. */
  #settle(withGoal: boolean, enough: number): Settled {
    for (let round = 0; ; round++) {
      const outcome = this.#program.solve(STEPS);
      if (outcome.ending !== 'best') return { ...outcome, limit: -Infinity };
      const { least, helping } = this.#priced(outcome.prices, withGoal);
      const ended = { ...outcome, limit: least };
      if (round === ROUNDS || outcome.goal - least <= enough) return ended;
      let isMore = false;
      for (const [at, i] of helping) if (this.#addPoint(at, i)) isMore = true;
      if (isMore) continue;
      const at = this.#values.map((value) => outcome.values[value]);
      const lines = this.lines.bent.flatMap((bent) => {
        const line = missedBy(bent, at, OFF);
        return line ? [{ line, curve: bent.value }] : [];
      });
      if (!lines.length) return ended;
      for (const { line, curve } of lines) this.#addLine(line, false, curve);
    }
  }

  /** Holds a line of one value inside a range from now on. */
  hold({ k, of }: Line, range: Range): void {
    const [[value, times]] = of;
    const ends = range.map((end) => (end - k) / times);
    const [low, high] = within(rangeOf(ends), [this.lines.low[value], this.lines.high[value]]);
    this.#program.setRange(this.#values[value], low, high);
  }

  /** The mix at which a line is as small as possible. The limit can be off from it by `enough`. */
  least(goal: Line, enough = 0): Best {
    this.#setGoal(goal);
    const best = this.#least(goal, enough);
    this.#setGoal(goal, 0);
    for (const value of this.#missing) this.#program.setGoal(value, 0);
    return best;
  }

  /** The mix beside another one that comes closest to one place of each table and to one place of each curve. `by` is how
   *  much the goal counts beside that. */
  gathered(goal: Line, by: number, last: Best): Best {
    const { lines } = this;
    const program = this.#program;
    const offs: number[] = [];
    const numberAt = this.#numbersAt(last);
    const draw = (from: readonly Line[], value: number, of: (...x: number[]) => number): void => {
      const x = from.map(numberAt);
      const real = of(...x);
      const own: Line = { k: 0, of: new Map([[value, 1]]) };
      const size = Math.abs(real) + 1e-3 * (lines.high[value] - lines.low[value]);
      if (!(Math.abs(last.at(own) - real) > 1e-6 * size)) return;
      let off = plusLine(own, numberLine(real), -1);
      from.forEach((line, i) => {
        const [low, high] = lines.rangeOf(line);
        const step = 1e-5 * (high - low) * (x[i] - low > high - x[i] ? -1 : 1);
        if (!step) return;
        const slope = (of(...x.map((y, k) => (k === i ? y + step : y))) - real) / step;
        if (Number.isFinite(slope))
          off = plusLine(off, plusLine(line, numberLine(x[i]), -1), -slope);
      });
      const row = program.addRow(-off.k / size, true);
      for (const [v, times] of off.of) program.add(row, this.#values[v], times / size);
      for (const side of [1, -1]) {
        const by = program.addValue(0, Infinity, CURVE);
        program.add(row, by, side);
        offs.push(by);
      }
    };
    for (const { x, value, of } of lines.bent) draw([x], value, of);
    for (const { value, of } of lines.joints) draw(lines.behind.get(value)!, value, of);
    const all = timesLine(goal, by);
    const costs = new Map(
      this.#mixes.map(({ mix }) => [mix, mix.distancesFrom(mix.placeOf(last.weightsOf(mix)))]),
    );
    const setCosts = (isOn: boolean): void => {
      this.#costs = isOn ? costs : new Map();
      for (const { mix, weights } of this.#mixes)
        for (const [i, weight] of weights)
          this.#program.setGoal(weight, isOn ? costs.get(mix)![i] : 0);
    };
    setCosts(true);
    this.#setGoal(all);
    const best = this.#least(all, 1e-3, false);
    this.#setGoal(all, 0);
    setCosts(false);
    for (const value of offs) program.setGoal(value, 0);
    for (const value of this.#missing) this.#program.setGoal(value, 0);
    return best;
  }

  /** The number of a line where each value that follows from others has its real number, and each quantity of a transistor
   *  that of its table. A mix leaves these some room, and where its goal doesn't read them, they can be anywhere in it. */
  #numbersAt(best: Best): (line: Line) => number {
    const { bent, behind, joints } = this.lines;
    const reads = new Map<number, () => number>();
    for (const { x, value, of } of bent) reads.set(value, () => of(at(x)));
    for (const { value, of } of joints)
      reads.set(value, () => of(...behind.get(value)!.map((line) => at(line))));
    for (const { mix } of this.#mixes) {
      const place = mix.placeOf(best.weightsOf(mix));
      for (const row of mix.rows)
        if (row.isRead) reads.set([...row.is.of.keys()][0], () => mix.at(row, place));
    }
    const known = new Map<number, number>();
    const numberOf = (value: number): number => {
      let x = known.get(value);
      if (x === undefined) {
        x = reads.get(value)?.() ?? best.at({ k: 0, of: new Map([[value, 1]]) });
        known.set(value, x);
      }
      return x;
    };
    const at = ({ k, of }: Line): number =>
      [...of].reduce((sum, [value, times]) => sum + times * numberOf(value), k);
    return at;
  }

  #least(goal: Line, enough: number, asksIfNone = true): Best {
    for (const cost of COSTS) {
      for (const value of this.#missing) this.#program.setGoal(value, cost);
      const outcome = this.#settle(true, enough);
      if (outcome.ending !== 'best') return NOTHING;
      const missing = this.#missing.reduce((sum, value) => sum + outcome.values[value], 0);
      if (missing > MISSING && cost !== COSTS.at(-1)) {
        if (asksIfNone && this.#hasNone(goal)) return NONE;
        continue;
      }
      const at = ({ k, of }: Line): number =>
        [...of].reduce(
          (sum, [value, times]) => sum + times * outcome.values[this.#values[value]],
          k,
        );
      return {
        limit: outcome.limit + goal.k,
        goal: at(goal),
        at,
        weightsOf: (mix) => {
          const { weights } = this.#mixes.find((one) => one.mix === mix)!;
          const all = [...weights].map(([i, value]) => [i, outcome.values[value]] as const);
          return new Map(all.filter(([, weight]) => weight > 0));
        },
        priceOf: (of) => {
          const { prices } = outcome;
          if (typeof of === 'number')
            return (this.#curves.get(of) ?? []).reduce(
              (sum, [row, times]) => sum + times * prices[row],
              0,
            );
          for (const { rows } of this.#mixes)
            for (const row of rows) if (row.of === of) return prices[row.row];
          return 0;
        },
      };
    }
    return NOTHING;
  }

  /** Whether some amount is always missing. The missing amounts alone are the goal then. */
  #hasNone(goal: Line): boolean {
    this.#setGoal(goal, 0);
    for (const value of this.#missing) this.#program.setGoal(value, 1);
    const { ending, limit } = this.#settle(false, 0);
    this.#setGoal(goal);
    return ending === 'best' && limit > MISSING;
  }
}
