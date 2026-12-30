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

import { SLOPE_OVER, slopesAt, stepped } from './step';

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
  /** Gives the term as a straight line: its limits in the middle of the ranges, and then the least and the greatest
   *  slope along each value that it reads, one pair after another. The term can go on past the place where it has no
   *  value, as long as the slopes take that in. False where the slopes are not known over these ranges. */
  readonly line?: (low: Float64Array, high: Float64Array, out: Float64Array) => boolean;
  /** For a term that rises or falls with one value alone: the range of that value over which the term lies between two
   *  limits. */
  readonly inverse?: (low: number, high: number, out: Limits) => void;
}

/** Some terms, each with how often it counts. */
export type Terms = readonly { readonly term: number; readonly times: number }[];

/** What is zero at a solution: a number of times each of some terms. */
export interface Sum {
  readonly terms: Terms;
  /** Another sum that is zero at the same values. It can be the closer one to a straight line. */
  readonly other?: Terms;
}

export interface Problem {
  readonly values: readonly OpenValue[];
  readonly terms: readonly Term[];
  readonly sums: readonly Sum[];
  /** For each value, the place of a sum that sets it, or -1 where none does. No two values have the same one. */
  readonly setBy: readonly number[];
}

/** A range for each value. */
export interface Box {
  readonly low: Float64Array;
  readonly high: Float64Array;
  /** It holds exactly one solution. */
  readonly isOne?: true;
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
  /** A small place is left where the sums are zero at no value, and it can't be removed. Mostly, a sum jumps over
   *  zero there. */
  readonly isJump: boolean;
  /** Every part of the ranges was tried, except such places where the sums stay far from zero on both sides. */
  readonly isAllButJumps: boolean;
  /** How often the limits of a term were read, for a test of the time. */
  readonly reads: number;
}

export interface CutOptions {
  /** A range up to this width is narrow. */
  readonly narrow: number;
  /** The width to which narrow ranges are cut further where no solution is placed in them. */
  readonly finest: number;
  /** How often the limits of a term are read at most. This is nearly all of the work, and a part of the ranges takes
   *  more of it in a larger problem. */
  readonly most: number;
}

/** What rounding can leave of a sum, relative to its terms. */
const ROUNDING = 1e-14;

/** The parts of an estimated cut that are tried one after another. The first one is a little less than the whole,
 *  because the estimate is close to exact in a narrow range. */
const TRIES = [0.999, 0.5, 0.25, 0.125];

/** A range that shrinks by less than this part of its width is not worth another round. */
const LITTLE = 0.1;

/** The widest range over which the sums are solved together. */
const STRAIGHT = 0.1;

/** How often they are solved together at most before a range is halved. */
const ROUNDS = 40;

/** Slopes that are spread by more than this part of them are compared with those of the other sum (Sum.other). */
const BENT = 0.3;

/** By how much a bound of the solve is widened for its rounding. */
const EDGE = 1e-9;

/** What rounding can leave of a weighted sum of the solve, relative to its weights and its sums together. The weights
 *  of a cascode are in the thousands, so this is far more than in one sum. */
const SOLVED = 1e-12;

/** How exactly the values of a solution are known, for values of about 1. Rounding leaves less than this, also where
 *  a value moves a hundred times more than a sum does. */
const PLACED = 1e-12;

/** How far around a solution its terms are read, so that rounding hides none of them. */
const AROUND = 1e-9;

/** Limits of a sum at one point that are further apart than this part of its largest term are wide. A term has one
 *  value at a point as a rule, and rounding leaves far less. */
const OPEN = 1e-6;

/** A sum that is further from zero than this part of its largest term, in a narrow range that can't be removed, jumps
 *  over zero there. A sum that runs through zero is much closer to it in such a range. */
const JUMP = 0.01;

/** Fewer boxes than this are one place, where a solution is open. */
const FEW = 64;

/** A search that leaves this many narrow boxes has a stretch of solutions and not single ones, so it stops. Three
 *  solutions that are about to become one leave up to half as many. */
const MANY = 5000;

/** From how many places at most the steps start in one range that is left. */
const STARTS = 16;

/** Every solution of a problem. */
export function solutionsOf(problem: Problem, options: CutOptions): Solutions {
  const cutter = new Cutter(problem);
  const { narrow, finest, most } = options;
  const all = cutter.search(cutter.whole(), narrow, { reads: most, left: MANY });
  let { isAll } = all;
  let isJump = false;
  let isAllButJumps = isAll;
  const found: Solution[] = [];
  for (const box of all.left) {
    if (!box.isOne) continue;
    const { values, error } = cutter.solutionIn(box);
    if (found.some((other) => farthest(other.values, values) <= narrow)) continue;
    found.push({ values, error, around: box });
  }
  const isPlaced = ({ low, high }: Box): boolean =>
    found.some(({ around }) =>
      low.every((x, i) => x >= around.low[i] && high[i] <= around.high[i]),
    );
  const open = all.left.filter((box) => !box.isOne && !isPlaced(box));
  for (const group of neighbours(open, narrow)) {
    const around = { low: lowestOf(group), high: highestOf(group) };
    // Groups are further apart than this, so a solution belongs to one of them.
    const place: Place = { boxes: group, around, margin: narrow / 2 };
    const byError = group.map((box) => cutter.at(box)).sort((a, b) => a.error - b.error);
    /** Whether fewer than `count` parts of the group are left when it is cut further. */
    const leavesFewer = (count: number): boolean => {
      let left = 0;
      for (const { box } of byError) {
        const finer = cutter.search(box, finest, { reads: most, left: count - left });
        left += finer.left.length;
        if (left >= count || !finer.isAll) return false;
      }
      return true;
    };
    const inGroup = cutter.solutionsAlong(place, byError[0].values, finest);
    // There can be many others beside them where a sum has wide limits there, or where the sums hardly change.
    if (inGroup.found.length && (inGroup.isSharp || leavesFewer(FEW))) {
      // Several solutions have the same ranges around them, so each one then gets a range of its own.
      const isOne = inGroup.found.length === 1;
      for (const { values, error } of inGroup.found)
        found.push({ values, error, around: isOne ? around : beside(values, narrow / 2) });
      isAll &&= inGroup.isAll;
      isAllButJumps &&= inGroup.isAll;
    }
    // The sums can seem to be zero in a narrow range where there is no solution. What is still left of it is
    // neither shown to be one nor shown to be none.
    else if (!leavesFewer(1)) {
      const jumps = !inGroup.found.length && leavesFewer(FEW);
      isAll = false;
      isJump ||= jumps;
      isAllButJumps &&= jumps && byError[0].error > JUMP;
    }
  }
  return { found, isAll, isJump, isAllButJumps, reads: cutter.reads };
}

/** Whether some part of the ranges can't be removed. This shows less than a solution, because the limits of the
 *  terms can be wider than what they stand for. Undefined where the search came to its limit before it knew. */
export function isSomeLeft(
  problem: Problem,
  { narrow, most }: Pick<CutOptions, 'narrow' | 'most'>,
): boolean | undefined {
  const { parts, isAll } = partsLeft(problem, { narrow, most }, 1);
  return parts.length ? true : isAll ? false : undefined;
}

/** The first narrow parts of the ranges that can't be removed, at most `count`. If there are none, `isAll` says
 *  whether every range was tried. */
export function partsLeft(
  problem: Problem,
  { narrow, most }: Pick<CutOptions, 'narrow' | 'most'>,
  count: number,
): { readonly parts: readonly Box[]; readonly isAll: boolean } {
  const cutter = new Cutter(problem);
  const { left, isAll } = cutter.search(cutter.whole(), narrow, { reads: most, left: count });
  return { parts: left, isAll };
}

/** A sum in narrow ranges: the least and the greatest slope along each value, and the limits in the middle. */
interface Line {
  readonly of: Terms;
  readonly least: Float64Array;
  readonly most: Float64Array;
  readonly miss: Limits;
  /** The size of its terms in the middle together. */
  readonly size: number;
}

/** The sums as straight lines, with the line of each of their terms (Term.line). */
interface Lines {
  readonly sums: readonly Line[];
  readonly terms: ReadonlyMap<number, Float64Array>;
}

/** A solution where the steps along the slopes led to. It is open where a sum has wide limits at it. */
interface Placed extends Pick<Solution, 'values' | 'error'> {
  readonly isOpen: boolean;
}

/** Narrow boxes beside one another that are left, with the ranges that hold them all. A solution is in one of the
 *  boxes, or at most the margin outside it. */
interface Place {
  readonly boxes: readonly Box[];
  readonly around: Box;
  readonly margin: number;
}

/** What the steps from several starts find in one place (Cutter.solutionsAlong). */
interface SolutionsAlong {
  readonly found: readonly Placed[];
  readonly isAll: boolean;
  readonly isSharp: boolean;
}

/** Where a search stops before it has tried everything. */
interface Stop {
  /** The reads of the limits of a term, with those of the searches before. */
  readonly reads?: number;
  /** The narrow boxes that are left. */
  readonly left?: number;
}

/** The solutions of one problem while its ranges shrink. */
class Cutter {
  /** How often the limits of a term were read. */
  reads = 0;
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
  /** The values whose ranges are cut by trying a part of them. A term gives each of the others alone. */
  readonly #isTried: Uint8Array;
  /** Whether each term gives its slopes, and each value has a sum that sets it. */
  readonly #hasSlopes: boolean;
  /** For each value, how much the spread of the slopes along it kept the last solve from closing the ranges. */
  #split?: Float64Array;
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
    this.#isTried = Uint8Array.from(this.#termsOf, (of) =>
      Number(!of.length || of.some((t) => !terms[t].inverse)),
    );
    this.#hasSlopes = terms.every(({ line }) => line) && !problem.setBy.includes(-1);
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
    const values = box.low.map((x, i) => (x + box.high[i]) / 2);
    return { box, values, error: this.#errorIn(this.#readAt(values)) };
  }

  /** The only solution in some ranges. They are as wide as the rounding of a solve as a rule, so one step along the
   *  slopes of the sums from their middle comes closer to it. More steps follow where the ranges are still wide. */
  solutionIn(box: Box): Pick<Solution, 'values' | 'error'> {
    const { values: middle, error } = this.at(box);
    const lines = this.#linesIn(middle, middle, new Float64Array(middle.length));
    const own = lines && this.#problem.setBy.map((s) => lines.sums[s]);
    const weights =
      own && inverseOf(own.map(({ least, most }) => least.map((a, x) => (a + most[x]) / 2)));
    if (!weights) return { values: middle, error };
    const values = middle.map(
      (v, x) =>
        v - own.reduce((off, { miss }, j) => off + (weights[x][j] * (miss.low + miss.high)) / 2, 0),
    );
    const isInside = values.every((v, x) => v >= box.low[x] - AROUND && v <= box.high[x] + AROUND);
    const to = this.#errorIn(this.#readAt(values));
    const at = isInside && to <= error ? { values, error: to } : { values: middle, error };
    if (at.error <= SOLVED) return at;
    return this.stepsFrom(at.values, { boxes: [box], around: box, margin: AROUND }).solution ?? at;
  }

  /**
   * The solutions in one place. A long place can hold several that lie close together, so the steps start all along
   * it, and from `best`. They are sharp where the steps from both sides of each one lead to one of them, `finest`
   * apart at most. Between two solutions beside one another, the determinant of the slopes changes its sign once. If
   * it changes elsewhere too, or not between them, there can be more.
   */
  solutionsAlong(place: Place, best: Float64Array, finest: number): SolutionsAlong {
    const { around, margin } = place;
    const widths = around.low.map((x, i) => around.high[i] - x);
    const axis = widths.indexOf(Math.max(...widths));
    const boxes = [...place.boxes].sort((a, b) => a.low[axis] - b.low[axis]);
    const last = Math.min(boxes.length, STARTS) - 1;
    const middles = Array.from({ length: last + 1 }, (_, k) => {
      const { low, high } = boxes[last && Math.round((k * (boxes.length - 1)) / last)];
      return low.map((x, i) => (x + high[i]) / 2);
    });
    const from = (start: Float64Array) => ({ start, ...this.stepsFrom(start, place) });
    let starts = [best, ...middles].map((start) => from(this.#inTable(start, around)));
    // Where the slope of a sum changes at the solution itself, the steps lead there from one of its sides alone.
    if (!starts.some(({ solution }) => solution))
      starts = [...starts, from(around.low), from(around.high)];
    const found: Placed[] = [];
    for (const { solution: next } of starts)
      if (next && found.every((other) => farthest(next.values, other.values) > margin))
        found.push(next);
    const away = (values: Float64Array, by: number): Float64Array =>
      values.map((v, x) => (this.#isRead(values, x, by) ? v + by : v));
    const sides = found.map(({ values }) => [-margin, margin].map((by) => from(away(values, by))));
    // Two solutions that are too close to tell apart have the change of the sign between them.
    const isSharp = found.every(
      ({ isOpen }, k) =>
        !isOpen &&
        (sides[k][0].sign * sides[k][1].sign < 0 ||
          sides[k].every(
            ({ solution: at }) =>
              at && found.some(({ values }) => farthest(at.values, values) <= finest),
          )),
    );
    const atFound = found.map(({ values }) => from(values));
    const changesIn = (all: readonly { start: Float64Array; sign: number }[]): number => {
      const signs = [...all].sort((a, b) => a.start[axis] - b.start[axis]).map(({ sign }) => sign);
      return signs.filter((sign, k) => k > 0 && sign !== signs[k - 1]).length;
    };
    const isAll = [atFound, [...starts, ...atFound, ...sides.flat()]].every(
      (all) => changesIn(all) === found.length - 1,
    );
    return { found, isAll, isSharp };
  }

  /**
   * The solution in one place that the steps along the slopes of the sums (step.ts) lead to, with the sign of the
   * determinant of the slopes at the start. There is no solution where they lead out of the place.
   */
  stepsFrom(
    start: Float64Array,
    { boxes, around, margin }: Place,
  ): { readonly sign: number; readonly solution?: Placed } {
    const { sums, setBy } = this.#problem;
    if (setBy.includes(-1)) return { sign: 0 };
    const misses = (values: readonly number[]): readonly number[] => {
      const terms = this.#readAt(Float64Array.from(values));
      return setBy.map((sum) => middleOf(sums[sum], terms));
    };
    const tolerance = (): number => PLACED;
    const from = Array.from(start);
    const isReadAbove = from.map((_, x) => this.#isRead(start, x, SLOPE_OVER * PLACED));
    const slopes = slopesAt(from, misses, (_, x) => (isReadAbove[x] ? PLACED : -PLACED));
    if (!slopes) return { sign: 0 };
    const sign = slopes.isNegative ? -1 : 1;
    const far = Math.max(...around.low.map((x, i) => around.high[i] - x)) + margin;
    // The sums only have to be zero together. No value belongs to one of them.
    const together = { ...slopes, own: from.map(() => Infinity) };
    const at = stepped(from, misses, together, tolerance, far / PLACED);
    const isBeside = ({ low, high }: Box): boolean =>
      at!.every((x, i) => x >= low[i] - margin && x <= high[i] + margin);
    if (!at || !boxes.some(isBeside)) return { sign };
    // The sums that set no value have to be zero there too.
    const values = Float64Array.from(at);
    if (!this.search(beside(values, PLACED), Infinity, {}).left.length) return { sign };
    const terms = this.#readAt(values);
    const isWide = sums.some((sum) => isOpen(sum, terms));
    return { sign, solution: { values, error: this.#errorIn(terms), isOpen: isWide } };
  }

  /** Whether the sums still have a number where one value moves by `by`. They have none past an end of a table. An
   *  output that is at a supply is at such an end, because the source of a transistor can't pass its body there. */
  #isRead(values: Float64Array, x: number, by: number): boolean {
    const moved = values.slice();
    moved[x] += by;
    const terms = this.#readAt(moved);
    return !this.#sumsOf[x].some((sum) => isOpen(sum, terms));
  }

  /** The start of some steps, with each value past an end of a table at the end of its range where the table has a
   *  number. A solution can lie so close to the end that the middle of the range is past it. */
  #inTable(start: Float64Array, { low, high }: Box): Float64Array {
    const at = start.slice();
    at.forEach((v, x) => {
      const by = [0, high[x] - v, low[x] - v].find((d) => this.#isRead(at, x, d));
      if (by) at[x] += by;
    });
    return at;
  }

  /** The limits of each term at one point. */
  #readAt(values: Float64Array): Limits[] {
    return this.#problem.terms.map((_, t) => {
      this.#read(t, values, values, this.#partLow, this.#partHigh);
      return { low: this.#partLow[t], high: this.#partHigh[t] };
    });
  }

  /** By how much the sums are not zero at one point, relative to the largest term. */
  #errorIn(terms: readonly Limits[]): number {
    const { sums } = this.#problem;
    const error = Math.max(...sums.map((sum) => Math.abs(middleOf(sum, terms))));
    return error === 0 ? 0 : error / Math.max(...sums.map((sum) => largestOf(sum, terms)));
  }

  /** Cuts a box until each range in what is left is at most `width` wide, or until it has to stop. */
  search(
    box: Box,
    width: number,
    { reads = Infinity, left: enough = Infinity }: Stop,
  ): { readonly left: readonly Box[]; readonly isAll: boolean } {
    const left: Box[] = [];
    const open = [box];
    while (open.length && this.reads < reads && left.length < enough) {
      const { low, high } = open.pop()!;
      const [lo, hi] = [low.slice(), high.slice()];
      if (!this.#shrink(lo, hi, width)) continue;
      const solved = this.#solve(lo, hi, width);
      if (solved === 'none') continue;
      if (solved === 'one') {
        left.push({ low: lo, high: hi, isOne: true });
        continue;
      }
      const widest =
        this.#mostSpread(lo, hi, width) ??
        (this.#hasSlopes ? this.#widest(lo, hi, STRAIGHT) : undefined) ??
        this.#widest(lo, hi, width);
      if (widest === undefined) {
        left.push(this.#oneBeside(lo, hi, width) ?? { low: lo, high: hi });
        continue;
      }
      const middle = (lo[widest] + hi[widest]) / 2;
      const [upper, lower] = [lo.slice(), hi.slice()];
      upper[widest] = middle;
      lower[widest] = middle;
      open.push({ low: upper, high: hi }, { low: lo, high: lower });
    }
    return { left, isAll: !open.length };
  }

  /** The value whose range has to be halved so that the solve of all sums closes the ranges. */
  #mostSpread(lo: Float64Array, hi: Float64Array, width: number): number | undefined {
    const spread = this.#split;
    let most: number | undefined;
    spread?.forEach((s, x) => {
      if (hi[x] - lo[x] > width && (most === undefined || s > spread[most])) most = x;
    });
    return most;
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
    if (!this.#invert(sums, lo, hi)) return false;
    // In narrow ranges, all sums are solved together (#solve).
    const isNarrow = values.every((_, x) => !this.#isTried[x] || hi[x] - lo[x] <= STRAIGHT);
    if (this.#hasSlopes && isNarrow) return true;
    const waiting = new Set([...values.keys()].filter((x) => this.#isTried[x]));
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
      if (!(now <= (1 - LITTLE) * before)) continue;
      if (!this.#invert(this.#sumsOf[x], lo, hi)) return false;
      for (const y of this.#beside[x]) if (this.#isTried[y]) waiting.add(y);
    }
    return true;
  }

  /** Cuts the range of each value that a term gives alone. The other terms of its sum say between which limits this
   *  term lies. False where no solution is left. */
  #invert(sums: readonly Sum[], lo: Float64Array, hi: Float64Array): boolean {
    const { terms } = this.#problem;
    const waiting = new Set(sums);
    let most = 50 * this.#problem.sums.length;
    for (const sum of waiting) {
      waiting.delete(sum);
      if (!sum.terms.some(({ term }) => terms[term].inverse) || !most--) continue;
      for (const { term, times } of sum.terms) {
        const { inverse, reads } = terms[term];
        if (!inverse) continue;
        let [low, high] = [0, 0];
        for (const other of sum.terms) {
          if (other.term === term) continue;
          const [a, b] = [
            other.times * this.#low[other.term],
            other.times * this.#high[other.term],
          ];
          low += Math.min(a, b);
          high += Math.max(a, b);
        }
        const [a, b] = [-high / times, -low / times].sort((p, q) => p - q);
        if (Number.isNaN(a) || Number.isNaN(b)) continue;
        const margin = ROUNDING * (Math.abs(a) + Math.abs(b) + Math.abs(low) + Math.abs(high));
        inverse(a - margin, b + margin, this.#out);
        const [x] = reads;
        const [from, to] = [Math.max(lo[x], this.#out.low), Math.min(hi[x], this.#out.high)];
        if (!(from <= to)) return false;
        const before = hi[x] - lo[x];
        if (!(to - from < before)) continue;
        [lo[x], hi[x]] = [from, to];
        if (to - from > (1 - LITTLE) * before) continue;
        for (const t of this.#termsOf[x]) this.#read(t, lo, hi, this.#low, this.#high);
        for (const other of this.#sumsOf[x]) {
          if (!this.#canBeZero(other)) return false;
          waiting.add(other);
        }
      }
    }
    return true;
  }

  /**
   * Solves all sums together while the ranges are narrow. Each sum is a straight line there, with a range for each of
   * its slopes, so weighted sums of them give a new range for each value. The weights are those that solve the middle
   * slopes. They need not be exact, because the result holds for any weights.
   *
   * `one` says that the ranges hold exactly one solution, because the new range of each value lies inside the old one.
   * The ranges then close on it.
   */
  #solve(lo: Float64Array, hi: Float64Array, width: number): 'none' | 'one' | 'open' {
    this.#split = undefined;
    if (!this.#hasSlopes) return 'open';
    const isWide = (x: number): boolean => this.#isTried[x] === 1 && hi[x] - lo[x] > STRAIGHT;
    if (lo.some((_, x) => isWide(x))) return 'open';
    let isOne = false;
    for (let k = 0; k < ROUNDS; k++) {
      const [low, high] = [lo.slice(), hi.slice()];
      const step = this.#together(lo, hi);
      if (step === 'none') {
        if (!isOne) return 'none';
        // The ranges are as narrow as rounding lets them be.
        lo.set(low);
        hi.set(high);
        return this.#ifHeld(lo, hi);
      }
      if (step === 'open') return isOne ? this.#ifHeld(lo, hi) : 'open';
      isOne ||= step === 'inside';
      const isLess = low.some((x, i) => {
        const w = high[i] - x;
        return hi[i] - lo[i] < (1 - LITTLE) * w && w > (isOne ? PLACED : width);
      });
      if (!isLess) return isOne ? this.#ifHeld(lo, hi) : 'open';
      if (isOne) continue;
      this.#problem.terms.forEach((_, t) => this.#read(t, lo, hi, this.#low, this.#high));
      if (!this.#problem.sums.every((sum) => this.#canBeZero(sum))) return 'none';
      if (!this.#invert(this.#problem.sums, lo, hi)) return 'none';
    }
    return isOne ? this.#ifHeld(lo, hi) : 'open';
  }

  /** `one` if the terms have values at the only solution of their lines, which can go on past these values. */
  #ifHeld(lo: Float64Array, hi: Float64Array): 'one' | 'none' {
    const [low, high] = [lo.map((x) => x - AROUND), hi.map((x) => x + AROUND)];
    this.#problem.terms.forEach((_, t) => this.#read(t, low, high, this.#low, this.#high));
    return this.#problem.sums.every((sum) => this.#canBeZero(sum)) ? 'one' : 'none';
  }

  /** The solution in a narrow range or right beside it, if a slightly wider range is shown to hold exactly one. */
  #oneBeside(lo: Float64Array, hi: Float64Array, width: number): Box | undefined {
    if (!this.#hasSlopes) return undefined;
    const low = lo.map((x) => x - width);
    const high = hi.map((x) => x + width);
    return this.#solve(low, high, width) === 'one' ? { low, high, isOne: true } : undefined;
  }

  /** One step of #solve. `open` where the slopes are not known, or where no weights solve them. */
  #together(lo: Float64Array, hi: Float64Array): 'none' | 'inside' | 'cut' | 'open' {
    const { terms, setBy } = this.#problem;
    const n = setBy.length;
    const middle = lo.map((x, i) => (x + hi[i]) / 2);
    const half = lo.map((x, i) => (hi[i] - x) / 2);
    this.#split = undefined;
    const lines = this.#linesIn(lo, hi, half);
    if (!lines) return 'open';
    // A sum that sets no value can still show that there is no solution.
    for (const { least, most, miss } of lines.sums) {
      let rest = 0;
      for (let x = 0; x < n; x++) rest += Math.max(-least[x], most[x]) * half[x];
      if (miss.low > rest * (1 + EDGE) || miss.high < -rest * (1 + EDGE)) return 'none';
    }
    const own = setBy.map((s) => lines.sums[s]);
    const weights = inverseOf(own.map(({ least, most }) => least.map((a, x) => (a + most[x]) / 2)));
    if (!weights) return 'open';
    const spread = new Float64Array(n);
    let isInside = true;
    const [low, high] = [new Float64Array(n), new Float64Array(n)];
    /** How often each term counts in one weighted sum. */
    const times = new Float64Array(terms.length);
    for (let i = 0; i < n; i++) {
      const by = weights[i];
      let [down, up, size] = [0, 0, 0];
      low.fill(0);
      high.fill(0);
      times.fill(0);
      for (let j = 0; j < n; j++) {
        const w = by[j];
        if (!w) continue;
        for (const { term, times: k } of own[j].of) times[term] += w * k;
        size += Math.abs(w) * own[j].size;
      }
      // One term can stand in several sums, and it has one value in all of them. So it is weighted once, and what the
      // sums take from it together can cancel.
      for (const [term, line] of lines.terms) {
        const w = times[term];
        if (!w) continue;
        down += w > 0 ? w * line[0] : w * line[1];
        up += w > 0 ? w * line[1] : w * line[0];
        const { reads } = terms[term];
        for (let k = 0; k < reads.length; k++) {
          const [a, b] = [w * line[2 * k + 2], w * line[2 * k + 3]];
          low[reads[k]] += Math.min(a, b);
          high[reads[k]] += Math.max(a, b);
        }
      }
      down -= SOLVED * size;
      up += SOLVED * size;
      let rest = 0;
      for (let x = 0; x < n; x++) {
        const off = x === i ? 1 : 0;
        if (half[i] > 0) spread[x] += (Math.max(off - low[x], high[x] - off) * half[x]) / half[i];
        if (x !== i) rest += Math.max(-low[x], high[x]) * half[x];
      }
      rest *= 1 + EDGE;
      if (!(low[i] > 0) || !Number.isFinite(high[i])) {
        isInside = false;
        continue;
      }
      // The value is off its middle by -(down..up ± rest) / (low..high).
      const [p, q] = [-up - rest, -down + rest];
      const from = middle[i] + p / (p < 0 ? low[i] : high[i]);
      const to = middle[i] + q / (q > 0 ? low[i] : high[i]);
      const margin = ROUNDING * Math.abs(middle[i]);
      if (!(from > lo[i] && to < hi[i])) isInside = false;
      const [a, b] = [Math.max(lo[i], from - margin), Math.min(hi[i], to + margin)];
      if (!(a <= b)) return 'none';
      [lo[i], hi[i]] = [a, b];
      half[i] = Math.max(middle[i] - a, b - middle[i]);
    }
    this.#split = spread;
    return isInside ? 'inside' : 'cut';
  }

  /** Each sum as a straight line in narrow ranges: its value in the middle, with the least and the greatest slope along
   *  each value. Undefined where a slope is not known. */
  #linesIn(lo: Float64Array, hi: Float64Array, half: Float64Array): Lines | undefined {
    const { terms, sums } = this.#problem;
    const n = half.length;
    const own = new Map<number, Float64Array>();
    const unknown = new Set<number>();
    const ownLine = (t: number): Float64Array | undefined => {
      if (unknown.has(t)) return undefined;
      const known = own.get(t);
      if (known) return known;
      const out = new Float64Array(2 * terms[t].reads.length + 2);
      this.reads++;
      if (terms[t].line!(lo, hi, out)) {
        own.set(t, out);
        return out;
      }
      unknown.add(t);
      return undefined;
    };
    const lineOf = (of: Terms): (Line & { readonly rest: number }) | undefined => {
      const [least, most] = [new Float64Array(n), new Float64Array(n)];
      let size = 0;
      for (const { term, times } of of) {
        const line = ownLine(term);
        if (!line) return undefined;
        size += Math.abs(times) * Math.max(Math.abs(line[0]), Math.abs(line[1]));
        terms[term].reads.forEach((x, i) => {
          const [a, b] = [times * line[2 * i + 2], times * line[2 * i + 3]];
          least[x] += Math.min(a, b);
          most[x] += Math.max(a, b);
        });
      }
      const miss = overAt(of, (t) => {
        const [low, high] = own.get(t)!;
        return { low, high };
      });
      if (!Number.isFinite(miss.low + miss.high)) return undefined;
      let [rest, all] = [0, 0];
      for (let x = 0; x < n; x++) {
        rest += (most[x] - least[x]) * half[x];
        all += Math.abs(most[x] + least[x]) * half[x];
      }
      return { of, least, most, miss, size, rest: all ? rest / all : 0 };
    };
    const out: Line[] = [];
    for (const { terms: of, other } of sums) {
      const line = lineOf(of);
      const instead = other && !(line && line.rest < BENT) ? lineOf(other) : undefined;
      const best = instead && !(line && line.rest <= instead.rest) ? instead : line;
      if (!best) return undefined;
      out.push(best);
    }
    return { sums: out, terms: own };
  }

  #read(
    t: number,
    lo: Float64Array,
    hi: Float64Array,
    low: Float64Array,
    high: Float64Array,
  ): void {
    this.reads++;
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

/** The ranges that go as far as `by` to both sides of some values. */
const beside = (values: Float64Array, by: number): Box => ({
  low: values.map((x) => x - by),
  high: values.map((x) => x + by),
});

/** The largest difference between two points in one value. */
const farthest = (a: Float64Array, b: Float64Array): number =>
  Math.max(...a.map((x, i) => Math.abs(x - b[i])));

const middle = ({ low, high }: Limits): number => (low + high) / 2;

/** A sum with each term in the middle of its limits. */
const middleOf = ({ terms }: Sum, at: readonly Limits[]): number =>
  terms.reduce((all, { term, times }) => all + times * middle(at[term]), 0);

/** The limits of a sum from those of its terms. */
function overAt(of: Terms, at: (term: number) => Limits): Limits {
  let [low, high, size] = [0, 0, 0];
  for (const { term, times } of of) {
    const { low: a, high: b } = at(term);
    if (a > b) return { low: Infinity, high: Infinity };
    low += times > 0 ? times * a : times * b;
    high += times > 0 ? times * b : times * a;
    size += Math.abs(times) * Math.max(Math.abs(a), Math.abs(b));
  }
  return { low: low - ROUNDING * size, high: high + ROUNDING * size };
}

/** The largest term of a sum at one point. */
const largestOf = ({ terms }: Sum, at: readonly Limits[]): number =>
  terms.reduce((most, { term, times }) => Math.max(most, Math.abs(times * middle(at[term]))), 0);

/** Whether the limits of a sum at one point are wide beside its largest term (OPEN). */
function isOpen(sum: Sum, at: readonly Limits[]): boolean {
  let width = 0;
  for (const { term, times } of sum.terms)
    width += Math.abs(times) * (at[term].high - at[term].low);
  return !(width <= OPEN * largestOf(sum, at)) || width === Infinity;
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
    // The next box is most often beside this one, so this one comes first.
    groups.splice(0, groups.length, ...off, [box, ...on.flat()]);
  }
  return groups;
}

/** The inverse of a square matrix, given by its rows. Undefined where the rows hardly tell its values apart. */
function inverseOf(rows: readonly Float64Array[]): readonly Float64Array[] | undefined {
  const n = rows.length;
  // Each row and then each column is brought to the size of 1, so that a pivot shows how far apart the rows are.
  const byRow = rows.map((row) => 1 / Math.max(...row.map(Math.abs)));
  const a = rows.map((row, i) => row.map((x) => x * byRow[i]));
  const out = rows.map((_, i) =>
    Float64Array.from({ length: n }, (_, j) => (i === j ? byRow[i] : 0)),
  );
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(a[i][c]) > Math.abs(a[p][c])) p = i;
    if (!(Math.abs(a[p][c]) > 1e-12)) return undefined;
    [a[c], a[p], out[c], out[p]] = [a[p], a[c], out[p], out[c]];
    const k = 1 / a[c][c];
    for (let j = 0; j < n; j++) {
      a[c][j] *= k;
      out[c][j] *= k;
    }
    for (let i = 0; i < n; i++) {
      const f = a[i][c];
      if (i === c || !f) continue;
      for (let j = 0; j < n; j++) {
        a[i][j] -= f * a[c][j];
        out[i][j] -= f * out[c][j];
      }
    }
  }
  return out;
}
