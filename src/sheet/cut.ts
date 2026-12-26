// Finds every set of values at which several sums are zero, by elimination. Each value to find starts with
// the full range that it can have. A part of a range goes where a sum can't be zero there, for any values that
// the others can still have. What is left at the end is every solution, and nothing left proves that there
// is none.
//
// A sum is made of terms. A term gives its smallest and its largest value over the present ranges, and
// nothing here knows what it stands for. When a range shrinks, only the terms that read it are read again.
//
// Where the ranges stop shrinking, the widest one is halved, and each half goes on by itself. No value is
// ever guessed. Pure; zero DOM.

/** The limits of a term. The smallest is above the largest where the term has no value, and no sum with it is
 *  zero there. */
export interface Limits {
  low: number;
  high: number;
}

/** A value to find. */
export interface OpenValue {
  readonly low: number;
  readonly high: number;
  /** The values of a lower group become narrow first. The group decides the order alone and never what is
   *  shown. */
  readonly group: number;
}

/** One part of a sum. */
export interface Term {
  /** The places of the values that it reads. */
  readonly reads: readonly number[];
  /** Gives its smallest and its largest value while each value lies in its range. */
  readonly limits: (low: Float64Array, high: Float64Array, out: Limits) => void;
}

/** What is zero at a solution: a number of times each of some terms. */
export interface Sum {
  readonly terms: readonly { readonly term: number; readonly times: number }[];
}

export interface Problem {
  readonly values: readonly OpenValue[];
  readonly terms: readonly Term[];
  readonly sums: readonly Sum[];
}

/** A range for each value. */
export interface Box {
  readonly low: Float64Array;
  readonly high: Float64Array;
}

/** Narrow ranges beside one another, which hold one solution or several that are very close. */
export interface Solution {
  readonly values: Float64Array;
  /** The largest sum there, relative to the largest term of all. */
  readonly error: number;
  /** The ranges that are left around it. */
  readonly around: Box;
}

export interface Solutions {
  readonly found: readonly Solution[];
  /** Every part of the ranges was tried. If not, the search came to its limit, and there can be others. */
  readonly isAll: boolean;
  /** The number of parts that were tried, for a test of the time. */
  readonly parts: number;
}

export interface CutOptions {
  /** A range up to this width is narrow. */
  readonly narrow: number;
  /** The width to which the best of the narrow ranges beside one another is cut further. */
  readonly finest: number;
  /** The most parts that are tried. */
  readonly most: number;
}

/** What rounding can leave of a sum, relative to its terms. */
const ROUNDING = 1e-14;

/** The parts of an estimated cut that are tried one after another. The first one is a little less than the whole,
 *  because the estimate is close to exact in a narrow range. */
const TRIES = [0.999, 0.5, 0.25, 0.125];

/** A range that shrinks by less than this part of its width is not worth another round. */
const LITTLE = 0.1;

/** The last cuts make a range this many times narrower at once, and keep at most this many boxes. */
const FINER = 16;
const FEW = 64;

/** A range of this width is about as narrow as rounding allows, for a value of about 1. */
const ROUNDED = 1e-12;

/** The last cuts end at this width where rounding still leaves few boxes. A sheet can calculate one voltage from
 *  the small difference of two large currents, and it then needs the others this exactly. */
export const LAST = 1e-14;

/** The point in the middle of the best box of a `width`. */
interface Nearest {
  readonly values: Float64Array;
  readonly error: number;
  readonly width: number;
}

/** Every solution of a problem. */
export function solutionsOf(problem: Problem, options: CutOptions): Solutions {
  const cutter = new Cutter(problem);
  const { narrow, finest, most } = options;
  const all = cutter.search(cutter.whole(), narrow, most);
  let { isAll, parts } = all;
  const found = neighbours(all.left, narrow).flatMap((group): Solution[] => {
    // The sums can seem to be zero in a narrow range beside a solution, so the best one is cut further. If
    // nothing is left of it, the next one follows. Where nothing is left of any, there is no solution.
    const byError = group.map((box) => cutter.at(box)).sort((a, b) => a.error - b.error);
    let nearest: Nearest | undefined;
    for (const { box } of byError) {
      const finer = cutter.search(box, finest, most - parts);
      parts += finer.parts;
      if (!finer.left.length) {
        isAll &&= finer.isAll;
        continue;
      }
      const at = cutter.nearest(finer.left, finest);
      if (!nearest || at.width < nearest.width) nearest = at;
      if (nearest.width <= ROUNDED) break;
    }
    if (nearest) {
      const { values, error } = nearest;
      return [{ values, error, around: { low: lowestOf(group), high: highestOf(group) } }];
    }
    return [];
  });
  return { found, isAll, parts };
}

/** Whether some part of the ranges can't be removed. This shows less than a solution, because the limits of the
 *  terms can be wider than what they stand for. Undefined where the search came to its limit before it knew. */
export function isSomeLeft(
  problem: Problem,
  { narrow, most }: Pick<CutOptions, 'narrow' | 'most'>,
): boolean | undefined {
  const { part, isAll } = firstLeft(problem, { narrow, most });
  return part ? true : isAll ? false : undefined;
}

/** The first narrow part of the ranges that can't be removed. If there is none, `isAll` says whether every range
 *  was tried. */
export function firstLeft(
  problem: Problem,
  { narrow, most }: Pick<CutOptions, 'narrow' | 'most'>,
): { readonly part?: Box; readonly isAll: boolean } {
  const cutter = new Cutter(problem);
  const { left, isAll } = cutter.search(cutter.whole(), narrow, most, 1);
  const [part] = left;
  return { ...(part ? { part } : {}), isAll };
}

/** The solutions of one problem while its ranges shrink. */
class Cutter {
  readonly #problem: Problem;
  /** The terms that read each value, and the sums that hold one of them. */
  readonly #termsOf: readonly (readonly number[])[];
  readonly #sumsOf: readonly (readonly Sum[])[];
  /** The values that share a sum with each value. */
  readonly #beside: readonly (readonly number[])[];
  /** The limits of each term over the present ranges, and over a part of one of them. */
  readonly #low: Float64Array;
  readonly #high: Float64Array;
  readonly #partLow: Float64Array;
  readonly #partHigh: Float64Array;
  readonly #isPart: Uint8Array;
  readonly #out: Limits = { low: 0, high: 0 };

  constructor(problem: Problem) {
    this.#problem = problem;
    const { values, terms, sums } = problem;
    this.#termsOf = values.map((_, x) =>
      terms.flatMap(({ reads }, t) => (reads.includes(x) ? [t] : [])),
    );
    this.#sumsOf = this.#termsOf.map((of) =>
      sums.filter((sum) => sum.terms.some(({ term }) => of.includes(term))),
    );
    this.#beside = this.#sumsOf.map((of) => [
      ...new Set(of.flatMap((sum) => sum.terms.flatMap(({ term }) => terms[term].reads))),
    ]);
    [this.#low, this.#high, this.#partLow, this.#partHigh] = [0, 1, 2, 3].map(
      () => new Float64Array(terms.length),
    );
    this.#isPart = new Uint8Array(terms.length);
  }

  /** The ranges that the values start with. */
  whole(): Box {
    const { values } = this.#problem;
    return {
      low: Float64Array.from(values, (v) => v.low),
      high: Float64Array.from(values, (v) => v.high),
    };
  }

  /** The middle of a box, and by how much its sums are not zero there. */
  at(box: Box): { readonly box: Box; readonly values: Float64Array; readonly error: number } {
    const { terms, sums } = this.#problem;
    const values = box.low.map((x, i) => (x + box.high[i]) / 2);
    const at = terms.map((term) => {
      term.limits(values, values, this.#out);
      return (this.#out.low + this.#out.high) / 2;
    });
    const largest = Math.max(...at.map(Math.abs));
    const error = Math.max(
      ...sums.map((sum) =>
        Math.abs(sum.terms.reduce((all, { term, times }) => all + times * at[term], 0)),
      ),
    );
    return { box, values, error: error === 0 ? 0 : error / largest };
  }

  /** The best point in some boxes of a `width`. They are cut further as long as few boxes are left, down to
   *  what rounding allows. This only places a solution and shows nothing about others. */
  nearest(boxes: readonly Box[], width: number): Nearest {
    if (width > LAST && boxes.length <= FEW) {
      const next = width / FINER;
      const finer = boxes.map((box) => this.search(box, next, FEW));
      const left = finer.flatMap((f) => f.left);
      if (left.length && finer.every((f) => f.isAll)) return this.nearest(left, next);
    }
    const [{ values, error }] = boxes.map((box) => this.at(box)).sort((a, b) => a.error - b.error);
    return { values, error, width };
  }

  /** Cuts a box until each range in what is left is at most `width` wide, or until `enough` boxes are left. */
  search(
    box: Box,
    width: number,
    most: number,
    enough = Infinity,
  ): { readonly left: readonly Box[]; readonly isAll: boolean; readonly parts: number } {
    const left: Box[] = [];
    const open = [box];
    let parts = 0;
    while (open.length && parts < most && left.length < enough) {
      parts++;
      const { low, high } = open.pop()!;
      const [lo, hi] = [low.slice(), high.slice()];
      if (!this.#shrink(lo, hi, width)) continue;
      const widest = this.#widest(lo, hi, width);
      if (widest === undefined) {
        left.push({ low: lo, high: hi });
        continue;
      }
      const middle = (lo[widest] + hi[widest]) / 2;
      const [upper, lower] = [lo.slice(), hi.slice()];
      upper[widest] = middle;
      lower[widest] = middle;
      open.push({ low: upper, high: hi }, { low: lo, high: lower });
    }
    return { left, isAll: !open.length, parts };
  }

  /** The widest range of the first group that has one wider than `width`. */
  #widest(lo: Float64Array, hi: Float64Array, width: number): number | undefined {
    const { values } = this.#problem;
    let widest: number | undefined;
    values.forEach(({ group }, x) => {
      if (hi[x] - lo[x] <= width) return;
      if (widest === undefined || group < values[widest].group) widest = x;
      else if (group === values[widest].group && hi[x] - lo[x] > hi[widest] - lo[widest])
        widest = x;
    });
    return widest;
  }

  /** Cuts the ends of the ranges until they stop shrinking. False where no solution is left. */
  #shrink(lo: Float64Array, hi: Float64Array, width: number): boolean {
    const { values, terms, sums } = this.#problem;
    terms.forEach((_, t) => this.#read(t, lo, hi, this.#low, this.#high));
    if (!sums.every((sum) => this.#canBeZero(sum))) return false;
    const waiting = new Set(values.keys());
    for (const x of waiting) {
      waiting.delete(x);
      // A narrow range has nothing left to cut, and a wide one waits for it no longer.
      const before = hi[x] - lo[x];
      if (before <= width) continue;
      this.#cutEnds(x, lo, hi);
      const now = hi[x] - lo[x];
      if (now === before) continue;
      for (const t of this.#termsOf[x]) this.#read(t, lo, hi, this.#low, this.#high);
      if (!this.#sumsOf[x].every((sum) => this.#canBeZero(sum))) return false;
      if (now <= (1 - LITTLE) * before) for (const y of this.#beside[x]) waiting.add(y);
    }
    return true;
  }

  #read(
    t: number,
    lo: Float64Array,
    hi: Float64Array,
    low: Float64Array,
    high: Float64Array,
  ): void {
    this.#problem.terms[t].limits(lo, hi, this.#out);
    low[t] = this.#out.low;
    high[t] = this.#out.high;
  }

  /** Cuts what no solution can be in from each end of the range of `x`. How far a sum is from zero at the two
   *  ends says about how much can go, and the sums over that part then show whether it does. */
  #cutEnds(x: number, lo: Float64Array, hi: Float64Array): void {
    const [a, b] = [lo[x], hi[x]];
    const sums = this.#sumsOf[x];
    const at = [a, b].map((end) => {
      this.#readPart(x, end, end, lo, hi);
      const limits = sums.map((sum) => ({ ...this.#over(sum) }));
      this.#endPart(x);
      return limits;
    });
    for (const atTop of [true, false]) {
      const [here, there] = atTop ? [at[1], at[0]] : at;
      const out = sums.reduce(
        (most, _, i) =>
          Math.max(most, outOf(here[i].low, there[i].low), outOf(-here[i].high, -there[i].high)),
        0,
      );
      if (!out) continue;
      for (const k of TRIES) {
        const [c, d] = [lo[x], hi[x]];
        const edge = atTop ? b - k * out * (b - a) : a + k * out * (b - a);
        if (edge <= c || edge >= d) continue;
        if (this.#canHold(x, atTop ? edge : c, atTop ? d : edge, lo, hi)) continue;
        if (atTop) hi[x] = edge;
        else lo[x] = edge;
        break;
      }
    }
  }

  /** Whether every sum can be zero while the value `x` lies in a part of its range. */
  #canHold(x: number, from: number, to: number, lo: Float64Array, hi: Float64Array): boolean {
    this.#readPart(x, from, to, lo, hi);
    const can = this.#sumsOf[x].every((sum) => this.#canBeZero(sum));
    this.#endPart(x);
    return can;
  }

  /** Reads the terms of the value `x` over a part of its range. */
  #readPart(x: number, from: number, to: number, lo: Float64Array, hi: Float64Array): void {
    const [a, b] = [lo[x], hi[x]];
    [lo[x], hi[x]] = [from, to];
    for (const t of this.#termsOf[x]) {
      this.#read(t, lo, hi, this.#partLow, this.#partHigh);
      this.#isPart[t] = 1;
    }
    [lo[x], hi[x]] = [a, b];
  }
  #endPart(x: number): void {
    for (const t of this.#termsOf[x]) this.#isPart[t] = 0;
  }

  #canBeZero(sum: Sum): boolean {
    const { low, high } = this.#over(sum);
    return !(low > 0) && !(high < 0);
  }

  /** The limits of a sum, moved toward zero by what rounding can leave of it. */
  #over({ terms }: Sum): Limits {
    let [low, high, sizeLow, sizeHigh] = [0, 0, 0, 0];
    for (const { term, times } of terms) {
      const isPart = this.#isPart[term] === 1;
      const a = times * (isPart ? this.#partLow[term] : this.#low[term]);
      const b = times * (isPart ? this.#partHigh[term] : this.#high[term]);
      const least = times > 0 ? a : b;
      const most = times > 0 ? b : a;
      if (least > most) {
        [this.#out.low, this.#out.high] = [Infinity, -Infinity];
        return this.#out;
      }
      low += least;
      high += most;
      sizeLow += Math.abs(least);
      sizeHigh += Math.abs(most);
    }
    // A limit that is infinite leaves its side of the sum open.
    this.#out.low = low - ROUNDING * sizeLow;
    this.#out.high = high + ROUNDING * sizeHigh;
    return this.#out;
  }
}

/** The part of a range that goes from an end where a limit is above zero, if the limit falls to its value at
 *  the other end by a straight line. All of it where that value is above zero too, or infinite. */
const outOf = (here: number, there: number): number => {
  if (!(here > 0)) return 0;
  return here < Infinity && there < 0 && there > -Infinity ? here / (here - there) : 1;
};

const lowestOf = (boxes: readonly Box[]): Float64Array =>
  boxes[0].low.map((_, i) => Math.min(...boxes.map((b) => b.low[i])));
const highestOf = (boxes: readonly Box[]): Float64Array =>
  boxes[0].high.map((_, i) => Math.max(...boxes.map((b) => b.high[i])));

/** The boxes in groups. Two boxes that touch, or that leave less than `gap` between them, are in one group. */
function neighbours(boxes: readonly Box[], gap: number): Box[][] {
  const isBeside = (a: Box, b: Box): boolean =>
    a.low.every((x, i) => x <= b.high[i] + gap && b.low[i] <= a.high[i] + gap);
  const groups: Box[][] = [];
  for (const box of boxes) {
    const [on, off] = [true, false].map((is) =>
      groups.filter((group) => group.some((b) => isBeside(b, box)) === is),
    );
    groups.splice(0, groups.length, ...off, [...on.flat(), box]);
  }
  return groups;
}
