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

import { Matrix } from '../smallsignal/matrix';
import { divide, halvesAt, type Ranges } from './divide';
import { slopesOf, stepped } from './step';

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
  /** The values of a lower group become narrow first, among those of one stage (Problem.stages). The group decides the
   *  order alone and never what is shown. */
  readonly group: number;
  /** For a voltage of a transistor that its table limits, what it can be past the table. */
  readonly beyond?: readonly [low: number, high: number];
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
  readonly line: (low: Float64Array, high: Float64Array, out: Float64Array) => boolean;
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
  /** The places of the values in the order in which they can be found. The sums that set the values of one stage read
   *  only these values and those of the stages before it. The values that are in none are found together at the end. */
  readonly stages?: readonly (readonly number[])[];
}

/** Several problems as one. The values, the terms and the sums of each one stand after those of the one before it. Each
 *  sum of `between` joins them, with its terms in each problem. */
export function joined(all: readonly Problem[], between: readonly (readonly Terms[])[]): Problem {
  const startsOf = (of: 'values' | 'terms' | 'sums'): number[] =>
    all.map((_, i) => all.slice(0, i).reduce((count, problem) => count + problem[of].length, 0));
  const [values, terms, sums] = [startsOf('values'), startsOf('terms'), startsOf('sums')];
  const moved = (own: Terms, i: number): Terms =>
    own.map(({ term, times }) => ({ term: terms[i] + term, times }));
  return {
    values: all.flatMap((of) => of.values),
    terms: all.flatMap((of, i) => of.terms.map((term) => termFrom(term, values[i]))),
    sums: [
      ...all.flatMap((of, i) =>
        of.sums.map(({ terms: own, other }) => ({
          terms: moved(own, i),
          ...(other ? { other: moved(other, i) } : {}),
        })),
      ),
      ...between.map((own) => ({ terms: own.flatMap(moved) })),
    ],
    setBy: all.flatMap((of, i) => of.setBy.map((at) => (at < 0 ? at : sums[i] + at))),
  };
}

/** A term whose values stand from a place on. */
function termFrom(term: Term, from: number): Term {
  if (!from) return term;
  return {
    ...term,
    reads: term.reads.map((i) => from + i),
    limits: (low, high, out) => term.limits(low.subarray(from), high.subarray(from), out),
    line: (low, high, out) => term.line(low.subarray(from), high.subarray(from), out),
  };
}

/** A range for each value. */
export interface Box extends Ranges {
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

/** The small step that shows the slope of a term at one point, where its line is not known. */
const STEP = 1e-7;

/** How far around a solution its terms are read, so that rounding hides none of them. */
const AROUND = 1e-9;

/** Limits of a sum at one point that are further apart than this part of its largest term are wide. A term has one
 *  value at a point as a rule, and rounding leaves far less. */
const OPEN = 1e-6;

/** A sum that is further from zero than this part of its largest term, in a narrow range that can't be removed, jumps
 *  over zero there. A sum that runs through zero is much closer to it in such a range. Where the slopes of all terms are
 *  known, there is no jump. A sum of one term that only touches zero is as far from it as its largest term. */
const JUMP = 0.01;

/** The part of a narrow range to which the place of a jump is cut. No slope is known across a jump, so each range there
 *  has to be halved by itself, and a finer cut takes very many readings. */
const AT_JUMP = 1 / 16;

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
  const isFound = (values: Float64Array): boolean =>
    found.some((other) => farthest(other.values, values) <= finest);
  for (const box of all.left) {
    if (!box.isOne) continue;
    const { values, error, isOpen } = cutter.solutionIn(box);
    // The ranges don't close on one place where a sum has wide limits there. It can be zero anywhere in them.
    if (isOpen && farthest(box.low, box.high) > narrow) {
      isAll = isAllButJumps = false;
      continue;
    }
    // A solution at the border of two ranges is in both.
    if (!isFound(values)) found.push({ values, error, around: box });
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
    /** How many parts of the group are left when it is cut further, up to FEW. This many can be left too where not all
     *  of it was tried. */
    const leftIn = (): number => {
      const width = byError[0].error > JUMP ? Math.max(finest, narrow * AT_JUMP) : finest;
      let left = 0;
      for (const { box } of byError) {
        const finer = cutter.search(box, width, { reads: most, left: FEW - left });
        left += finer.left.length;
        if (!finer.isAll) return FEW;
      }
      return left;
    };
    const inGroup = cutter.solutionsAlong(place, byError[0].values, finest);
    // The steps can lead to a solution beside the group that was found before. It says nothing of the group.
    const own = inGroup.found.filter(({ values }) => !isFound(values));
    const isOwn = own.length === inGroup.found.length;
    // There can be many others beside them where a sum has wide limits there, or where the sums hardly change.
    const left = own.length && inGroup.isSharp ? 0 : leftIn();
    if (own.length && left < FEW) {
      // Several solutions have the same ranges around them, so each one then gets a range of its own.
      for (const { values, error } of own)
        found.push({
          ...{ values, error },
          around: isOwn && own.length === 1 ? around : beside(values, narrow / 2),
        });
      isAll &&= isOwn && inGroup.isAll;
      isAllButJumps &&= isOwn && inGroup.isAll;
    }
    // The sums can seem to be zero in a narrow range where there is no solution. What is still left of it is
    // neither shown to be one nor shown to be none.
    else if (left) {
      const jumps = !inGroup.found.length && left < FEW;
      isAll = false;
      isJump ||= jumps;
      isAllButJumps &&= jumps && byError[0].error > JUMP && !cutter.isSmooth(byError[0].box);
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

/** The solution in the ranges that the steps along the slopes of the sums lead to from a place near it. Undefined where
 *  they lead to none, which says nothing of the ranges. */
export function solutionBeside(problem: Problem, at: Float64Array): Float64Array | undefined {
  const cutter = new Cutter(problem);
  const around = cutter.whole();
  return cutter.stepsFrom(at, { boxes: [around], around, margin: 0 }).solution?.values;
}

/** Cuts the ranges of all values together, and divides none of them. It gives nothing where no solution is left. */
export function roomsOf(problem: Problem, narrow: number): (box?: Ranges) => Box | undefined {
  const cutter = new Cutter({ ...problem, stages: [[...problem.values.keys()]] });
  return (box = cutter.whole()) => cutter.room(box, narrow);
}

/** The first narrow parts of the ranges that can't be removed, at most `count`. If there are none, `isAll` says
 *  whether every range was tried. */
export function partsLeft(
  problem: Problem,
  { narrow, most }: Pick<CutOptions, 'narrow' | 'most'>,
  count: number,
): { readonly parts: readonly Box[]; readonly isAll: boolean } {
  // Many narrow ranges of one stage can be left here, and the next stage would be tried in each of them. So all values
  // that can be found are one stage, and what nothing sets comes after them.
  const cutter = new Cutter({ ...problem, stages: [problem.stages?.flat() ?? []] });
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

/** What some sums miss at one point, with the size of their terms and their slopes along every value there. */
export interface LinesAt {
  readonly misses: readonly number[];
  readonly sizes: readonly number[];
  readonly slopes: readonly Float64Array[];
}

/** Reads each sum that sets a value at a point, in the order of these values. It gives nothing where a term has no limits
 *  there. */
export function linesOf(problem: Problem): (at: Float64Array) => LinesAt | undefined {
  const cutter = new Cutter(problem);
  return (at) => cutter.linesAt(at);
}

/** Each sum whose slopes are known as a straight line, with the line of each of their terms (Term.line). */
interface Lines {
  readonly of: ReadonlyMap<Sum, Line>;
  readonly terms: ReadonlyMap<number, Float64Array>;
}

/** Some values, for example a solution. They are open where a sum has wide limits at them. */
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

/** Some values that are found together, after those of the stages before it. */
interface Stage {
  readonly values: readonly number[];
  /** The sums that read one of its values and none of a later stage. */
  readonly sums: readonly Sum[];
  /** The values that a sum sets, each with this sum. The others can be anything in their ranges. */
  readonly setBy: ReadonlyMap<number, Sum>;
  /** The places of the terms of its sums. */
  readonly terms: readonly number[];
}

/** Some ranges in the middle of a search. */
interface Staged extends Ranges {
  /** The stages before this one are done. */
  readonly stage: number;
  /** In how many of them the ranges hold exactly one solution. */
  readonly ones: number;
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
  readonly #stages: readonly Stage[];
  /** The sums of the stage of each value that read it, and the terms of these sums that read it. */
  readonly #sumsOf: readonly (readonly Sum[])[];
  readonly #termsOf: readonly (readonly number[])[];
  /** The values that share a sum with each value. */
  readonly #beside: readonly (readonly number[])[];
  /** The limits of each term over the present ranges, and over a part of one of them. */
  readonly #low: Float64Array;
  readonly #high: Float64Array;
  /** The terms whose slopes the last lines didn't know (#linesIn). */
  #flat: number[] = [];
  readonly #partLow: Float64Array;
  readonly #partHigh: Float64Array;
  readonly #isPart: Uint8Array;
  /** The values whose ranges are cut by trying a part of them. A term gives each of the others alone. */
  readonly #isTried: Uint8Array;
  /** For each value, how much the spread of the slopes along it kept the last solve from closing the ranges. */
  #split?: Float64Array;
  readonly #out: Limits = { low: 0, high: 0 };

  constructor(problem: Problem) {
    this.#problem = problem;
    const { values, terms } = problem;
    this.#stages = stagesOf(problem);
    const isRead = (x: number, t: number): boolean => terms[t].reads.includes(x);
    const stageOf = values.map((_, x) => this.#stages.find((stage) => stage.values.includes(x))!);
    this.#sumsOf = stageOf.map((stage, x) =>
      stage.sums.filter((sum) => sum.terms.some(({ term }) => isRead(x, term))),
    );
    this.#termsOf = this.#sumsOf.map((of, x) => [
      ...new Set(
        of.flatMap((sum) => sum.terms.map(({ term }) => term)).filter((t) => isRead(x, t)),
      ),
    ]);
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
  }

  /** The ranges that the values start with. */
  whole(): Box {
    const { values } = this.#problem;
    return {
      low: Float64Array.from(values, (v) => v.low),
      high: Float64Array.from(values, (v) => v.high),
    };
  }

  /** The middle of a box. */
  at(box: Box): Placed & { readonly box: Box } {
    return { box, ...this.#placed(box.low.map((x, i) => (x + box.high[i]) / 2)) };
  }

  /** Whether the slopes of all terms are known in some ranges. */
  isSmooth({ low, high }: Box): boolean {
    const { terms } = this.#problem;
    return terms.every(({ reads }, t) => !reads.length || !!this.#lineOf(t, low, high));
  }

  /** Some values, with by how much the sums are not zero at them. */
  #placed(values: Float64Array): Placed {
    const terms = this.#readAt(values);
    const isWide = this.#problem.sums.some((sum) => isOpen(sum, terms));
    return { values, error: this.#errorIn(terms), isOpen: isWide };
  }

  /** The only solution in some ranges. They are as wide as the rounding of a solve as a rule, so one step along the
   *  slopes of the sums from their middle comes closer to it. More steps follow where the ranges are still wide. */
  solutionIn(box: Box): Placed {
    const inMiddle = this.at(box);
    const { values: middle, error } = inMiddle;
    const setting = this.#straightest(box);
    const lines = setting && this.#linesOf(setting, middle);
    const step = lines && slopesOf(lines.slopes)?.movesFor(lines.misses);
    if (!step) return inMiddle;
    const values = middle.map((v, x) => v + step[x]);
    const isInside = values.every((v, x) => v >= box.low[x] - AROUND && v <= box.high[x] + AROUND);
    const stepped = this.#placed(values);
    const at = isInside && stepped.error <= error ? stepped : inMiddle;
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
    const setting = this.#straightest(around);
    if (!setting) return { sign: 0 };
    const misses = (values: readonly number[]): readonly number[] => {
      const terms = this.#readAt(Float64Array.from(values));
      return setting.map((sum) => middleOf(sum, terms));
    };
    const lines = this.#linesOf(setting, start);
    const slopes = lines && slopesOf(lines.slopes);
    if (!slopes) return { sign: 0 };
    const from = Array.from(start);
    // A very small current beside large ones is known no better than their rounding, so the voltage that sets it moves
    // by more than PLACED for what rounding leaves of the sums.
    const rounding = from.map(() => PLACED);
    lines.sizes.forEach((size, sum) => {
      const moves = slopes.movesFor(from.map((_, i) => (i === sum ? ROUNDING * size : 0)));
      moves.forEach((by, i) => (rounding[i] += Math.abs(by)));
    });
    const tolerance = (_: number, i: number): number => rounding[i];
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
    return { sign, solution: this.#placed(values) };
  }

  /** The sums that set the values, where each value has one. Each is in the form that is closer to a straight line in
   *  the ranges. */
  #straightest({ low, high }: Ranges): readonly Sum[] | undefined {
    const { terms, sums, setBy } = this.#problem;
    if (setBy.includes(-1)) return undefined;
    const setting = setBy.map((s) => sums[s]);
    if (!setting.some(({ other }) => other)) return setting;
    terms.forEach((_, t) => this.#read(t, low, high, this.#low, this.#high));
    const half = low.map((x, i) => (high[i] - x) / 2);
    const lines = this.#linesIn(setting, low, high, half);
    return setting.map((sum) => ({ terms: lines.of.get(sum)?.of ?? sum.terms }));
  }

  /** The sums that set values at one point (linesOf). */
  linesAt(at: Float64Array): LinesAt | undefined {
    const { sums, setBy } = this.#problem;
    return this.#linesOf(
      setBy.flatMap((s) => sums[s] ?? []),
      at,
    );
  }

  /** Some sums as straight lines at one point. */
  #linesOf(setting: readonly Sum[], at: Float64Array): LinesAt | undefined {
    const { terms } = this.#problem;
    terms.forEach((_, t) => this.#read(t, at, at, this.#low, this.#high));
    const lines = this.#linesIn(setting, at, at, new Float64Array(at.length));
    const own = setting.flatMap((sum) => lines.of.get(sum) ?? []);
    if (own.length < setting.length) return undefined;
    return {
      misses: own.map(({ miss }) => middle(miss)),
      sizes: own.map(({ size }) => size),
      slopes: own.map(({ least, most }) => least.map((a, x) => (a + most[x]) / 2)),
    };
  }

  /** Whether the sums still have a number where one value moves by `by`. They have none past an end of a table. An
   *  output that is at a supply is at such an end, because the source of a transistor can't pass its body there. */
  #isRead(values: Float64Array, x: number, by: number): boolean {
    const moved = values.slice();
    moved[x] += by;
    const terms = this.#readAt(moved);
    const isReading = ({ term }: Terms[number]): boolean =>
      this.#problem.terms[term].reads.includes(x);
    return !this.#problem.sums.some((sum) => sum.terms.some(isReading) && isOpen(sum, terms));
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

  /** Cuts the ends of the ranges of the first stage until they stop shrinking. */
  room({ low, high }: Ranges, width: number): Box | undefined {
    const [stage] = this.#stages;
    const [lo, hi] = [low.slice(), high.slice()];
    const isLeft =
      this.#canHoldIn(stage, lo, hi) &&
      this.#invert(stage, stage.sums, lo, hi) &&
      this.#cut(stage, lo, hi, width);
    return isLeft ? { low: lo, high: hi } : undefined;
  }

  /** Cuts a box until each range in what is left is at most `width` wide, or until it has to stop. The values of one
   *  stage are found before the next stage starts, so its ranges are cut once for each solution before it. */
  search(
    box: Box,
    width: number,
    { reads = Infinity, left: enough = Infinity }: Stop,
  ): { readonly left: readonly Box[]; readonly isAll: boolean } {
    const left: Box[] = [];
    const open: Staged[] = [{ low: box.low, high: box.high, stage: 0, ones: 0 }];
    divide(open, {
      take: (all) => all.pop()!,
      partsOf: (one) => this.#partsOf(one, width, left),
      isEnough: () => this.reads >= reads || left.length >= enough,
    });
    return { left, isAll: !open.length };
  }

  /** Cuts the ranges of one stage. What takes their place is two halves, or the next stage. After the last stage, they go
   *  to `left`. */
  #partsOf({ low, high, stage: at, ones }: Staged, width: number, left: Box[]): readonly Staged[] {
    const stage = this.#stages[at];
    const [lo, hi] = [low.slice(), high.slice()];
    if (!this.#shrink(stage, lo, hi, width)) return [];
    const solved = this.#solve(stage, lo, hi, width);
    if (solved === 'none') return [];
    // Without the lines of the sums, only the ends of narrow ranges are left to cut.
    const isNarrow = this.#widest(stage, lo, hi, STRAIGHT) === undefined;
    const isWithout = solved === 'open' && isNarrow && stage.setBy.size > 0 && !this.#split;
    if (isWithout && !this.#cut(stage, lo, hi, width)) return [];
    // Where the values of this stage stay open, a later stage can still show that there is no solution.
    const isStuck = solved === 'open' && isNarrow;
    if (isStuck && !this.#stages.slice(at + 1).every((next) => this.#shrink(next, lo, hi, width)))
      return [];
    let one: Ranges | undefined;
    if (solved === 'one') one = { low: lo, high: hi };
    else {
      const widest =
        this.#mostSpread(stage, lo, hi, width) ??
        (stage.setBy.size ? this.#widest(stage, lo, hi, STRAIGHT) : undefined) ??
        this.#widest(stage, lo, hi, width);
      if (widest !== undefined) {
        const halves = halvesAt({ low: lo, high: hi }, widest, (lo[widest] + hi[widest]) / 2);
        // The lower half is the last one, so it comes first.
        return halves.map((half) => ({ ...half, stage: at, ones })).reverse();
      }
      one = this.#oneBeside(stage, lo, hi, width);
    }
    const next = { ...(one ?? { low: lo, high: hi }), stage: at + 1, ones: ones + (one ? 1 : 0) };
    if (next.stage < this.#stages.length) return [next];
    left.push(this.#ended(next));
    return [];
  }

  /** The ranges after the last stage. The ones of some stages alone are as narrow as rounding lets them be, so they get
   *  room to be cut again with the others. */
  #ended({ low, high, ones }: Staged): Box {
    if (ones === this.#stages.length) return { low, high, isOne: true };
    if (!ones) return { low, high };
    return { low: low.map((x) => x - AROUND), high: high.map((x) => x + AROUND) };
  }

  /** The value of a stage whose range has to be halved so that the solve of its sums closes the ranges. */
  #mostSpread(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): number | undefined {
    const spread = this.#split;
    if (!spread) return undefined;
    let most: number | undefined;
    for (const x of stage.values)
      if (hi[x] - lo[x] > width && (most === undefined || spread[x] > spread[most])) most = x;
    return most;
  }

  /** The widest range of the first group of a stage that has one wider than `width`. */
  #widest(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): number | undefined {
    const { values } = this.#problem;
    let widest: number | undefined;
    for (const x of stage.values) {
      const { group } = values[x];
      if (hi[x] - lo[x] <= width) continue;
      if (widest === undefined || group < values[widest].group) widest = x;
      else if (group === values[widest].group && hi[x] - lo[x] > hi[widest] - lo[widest])
        widest = x;
    }
    return widest;
  }

  /** Cuts the ends of the ranges of a stage until they stop shrinking. False where no solution is left. */
  #shrink(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): boolean {
    if (!this.#canHoldIn(stage, lo, hi)) return false;
    if (!this.#invert(stage, stage.sums, lo, hi)) return false;
    // In narrow ranges, all sums are solved together (#solve).
    const isNarrow = stage.values.every((x) => !this.#isTried[x] || hi[x] - lo[x] <= STRAIGHT);
    return (stage.setBy.size > 0 && isNarrow) || this.#cut(stage, lo, hi, width);
  }

  /** Cuts the ends of the ranges of a stage one after another, after its terms were read. False where no solution is
   *  left. */
  #cut(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): boolean {
    const waiting = new Set(stage.values.filter((x) => this.#isTried[x]));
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
      if (!this.#invert(stage, this.#sumsOf[x], lo, hi)) return false;
      for (const y of this.#beside[x]) if (this.#isTried[y]) waiting.add(y);
    }
    return true;
  }

  /** Reads the terms of a stage over some ranges. False where one of its sums can't be zero there. */
  #canHoldIn({ sums, terms }: Stage, lo: Float64Array, hi: Float64Array): boolean {
    for (const t of terms) this.#read(t, lo, hi, this.#low, this.#high);
    return sums.every((sum) => this.#canBeZero(sum));
  }

  /** Cuts the range of each value of a stage that a term gives alone. The other terms of its sum say between which
   *  limits this term lies. False where no solution is left. */
  #invert(stage: Stage, sums: readonly Sum[], lo: Float64Array, hi: Float64Array): boolean {
    const { terms } = this.#problem;
    const waiting = new Set(sums);
    let most = 50 * this.#problem.sums.length;
    for (const sum of waiting) {
      waiting.delete(sum);
      if (!sum.terms.some(({ term }) => terms[term].inverse) || !most--) continue;
      for (const { term, times } of sum.terms) {
        const { inverse, reads } = terms[term];
        if (!inverse || !stage.values.includes(reads[0])) continue;
        let [low, high] = [0, 0];
        // One of the two can be infinite, and the rounding of the other one is small then too.
        let [sizeLow, sizeHigh] = [0, 0];
        for (const other of sum.terms) {
          if (other.term === term) continue;
          const [a, b] = [
            other.times * this.#low[other.term],
            other.times * this.#high[other.term],
          ];
          low += Math.min(a, b);
          high += Math.max(a, b);
          sizeLow += Math.abs(Math.min(a, b));
          sizeHigh += Math.abs(Math.max(a, b));
        }
        const [a, b] = [-high - 2 * ROUNDING * sizeHigh, -low + 2 * ROUNDING * sizeLow]
          .map((x) => x / times)
          .sort((p, q) => p - q);
        if (Number.isNaN(a) || Number.isNaN(b)) continue;
        inverse(a, b, this.#out);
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
   * Solves all sums of a stage together while its ranges are narrow. Each sum is a straight line there, with a range for
   * each of its slopes, so weighted sums of them give a new range for each value. The weights are those that solve the
   * middle slopes. They need not be exact, because the result holds for any weights.
   *
   * `one` says that the ranges hold exactly one solution, because the new range of each value lies inside the old one.
   * The ranges then close on it.
   */
  #solve(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): 'none' | 'one' | 'open' {
    this.#split = undefined;
    if (!stage.setBy.size) return 'open';
    const isWide = (x: number): boolean => this.#isTried[x] === 1 && hi[x] - lo[x] > STRAIGHT;
    if (stage.values.some(isWide)) return 'open';
    let isOne = false;
    for (let k = 0; k < ROUNDS; k++) {
      const [low, high] = [lo.slice(), hi.slice()];
      const step = this.#together(stage, lo, hi);
      if (step === 'none') {
        if (!isOne) return 'none';
        // The ranges are as narrow as rounding lets them be.
        lo.set(low);
        hi.set(high);
        return this.#ifHeld(stage, lo, hi);
      }
      if (step === 'open') return isOne ? this.#ifHeld(stage, lo, hi) : 'open';
      isOne ||= step === 'inside';
      const isLess = low.some((x, i) => {
        const w = high[i] - x;
        return hi[i] - lo[i] < (1 - LITTLE) * w && w > (isOne ? PLACED : width);
      });
      if (!isLess) return isOne ? this.#ifHeld(stage, lo, hi) : 'open';
      if (isOne) continue;
      if (!this.#canHoldIn(stage, lo, hi)) return 'none';
      if (!this.#invert(stage, stage.sums, lo, hi)) return 'none';
    }
    return isOne ? this.#ifHeld(stage, lo, hi) : 'open';
  }

  /** `one` if the terms have values at the only solution of their lines, which can go on past these values. */
  #ifHeld(stage: Stage, lo: Float64Array, hi: Float64Array): 'one' | 'none' {
    const [low, high] = [lo.map((x) => x - AROUND), hi.map((x) => x + AROUND)];
    return this.#canHoldIn(stage, low, high) ? 'one' : 'none';
  }

  /** The solution in a narrow range or right beside it, if a slightly wider range is shown to hold exactly one. */
  #oneBeside(stage: Stage, lo: Float64Array, hi: Float64Array, width: number): Ranges | undefined {
    if (stage.setBy.size < stage.values.length) return undefined;
    const [low, high] = [lo.slice(), hi.slice()];
    for (const x of stage.values) {
      low[x] -= width;
      high[x] += width;
    }
    if (!this.#canHoldIn(stage, low, high)) return undefined;
    return this.#solve(stage, low, high, width) === 'one' ? { low, high } : undefined;
  }

  /** One step of #solve. `open` where the slopes are not known, or where no weights solve them. */
  #together(stage: Stage, lo: Float64Array, hi: Float64Array): 'none' | 'inside' | 'cut' | 'open' {
    const { terms } = this.#problem;
    const n = lo.length;
    const middle = lo.map((x, i) => (x + hi[i]) / 2);
    const half = lo.map((x, i) => (hi[i] - x) / 2);
    this.#split = undefined;
    // The terms that had no slope the last time have mostly none here either.
    const before = this.#flat.filter((t) => !this.#lineOf(t, lo, hi));
    if (before.length && this.#isFlatIn(stage, before)) return 'open';
    const lines = this.#linesIn(stage.sums, lo, hi, half);
    const [set, own] = [
      [...stage.setBy.keys()],
      [...stage.setBy.values()].map((s) => lines.of.get(s)),
    ];
    if (!own.every((line) => line !== undefined) || this.#isFlatIn(stage, this.#flat))
      return 'open';
    // A sum that sets no value can still show that there is no solution.
    for (const { least, most, miss } of lines.of.values()) {
      let rest = 0;
      for (let x = 0; x < n; x++) rest += Math.max(-least[x], most[x]) * half[x];
      if (miss.low > rest * (1 + EDGE) || miss.high < -rest * (1 + EDGE)) return 'none';
    }
    const weights = inverseOf(
      own.map(({ least, most }) => Float64Array.from(set, (x) => (least[x] + most[x]) / 2)),
    );
    if (!weights) return 'open';
    const spread = new Float64Array(n);
    let isInside = set.length === stage.values.length;
    const [low, high] = [new Float64Array(n), new Float64Array(n)];
    /** How often each term counts in one weighted sum. */
    const times = new Float64Array(terms.length);
    for (const [row, i] of set.entries()) {
      const by = weights[row];
      let [down, up, size] = [0, 0, 0];
      low.fill(0);
      high.fill(0);
      times.fill(0);
      for (let j = 0; j < by.length; j++) {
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

  /** Whether one of the sums that set the values has a term whose slope is not known, out of the terms `of`. Several
   *  solutions can then lie together, so no line closes the ranges on one. */
  #isFlatIn(stage: Stage, of: readonly number[]): boolean {
    const moves = of.filter((t) => this.#low[t] !== this.#high[t]);
    return [...stage.setBy.values()].some((sum) =>
      sum.terms.some(({ term }) => moves.includes(term)),
    );
  }

  /** Each sum as a straight line in narrow ranges: its value in the middle, with the least and the greatest slope along
   *  each value, where the slopes are known. */
  #linesIn(sums: readonly Sum[], lo: Float64Array, hi: Float64Array, half: Float64Array): Lines {
    const { terms } = this.#problem;
    const n = half.length;
    const own = new Map<number, Float64Array>();
    const isPoint = half.every((x) => x === 0);
    this.#flat = [];
    const ownLine = (t: number): Float64Array => {
      const known = own.get(t);
      if (known) return known;
      let out = this.#lineOf(t, lo, hi);
      if (!out) {
        // It is a flat line between its limits. At one point, a small step along each value says how it moves.
        const { reads } = terms[t];
        out = new Float64Array(2 * reads.length + 2);
        [out[0], out[1]] = [this.#low[t], this.#high[t]];
        for (const [i, x] of reads.entries())
          if (isPoint) out[2 * i + 2] = out[2 * i + 3] = this.#slopeAt(t, lo, x);
        this.#flat.push(t);
      }
      own.set(t, out);
      return out;
    };
    const lineOf = (of: Terms): (Line & { readonly rest: number }) | undefined => {
      const [least, most] = [new Float64Array(n), new Float64Array(n)];
      let size = 0;
      for (const { term, times } of of) {
        const line = ownLine(term);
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
    const out = new Map<Sum, Line>();
    for (const sum of sums) {
      const { terms: of, other } = sum;
      const line = lineOf(of);
      const instead = other && !(line && line.rest < BENT) ? lineOf(other) : undefined;
      const best = instead && !(line && line.rest <= instead.rest) ? instead : line;
      if (best) out.set(sum, best);
    }
    return { of: out, terms: own };
  }

  /** How a term moves with the value `x` around a point. */
  #slopeAt(t: number, at: Float64Array, x: number): number {
    const [low, high] = [-STEP, STEP].map((by) => {
      const moved = at.slice();
      moved[x] += by;
      this.#read(t, moved, moved, this.#partLow, this.#partHigh);
      return (this.#partLow[t] + this.#partHigh[t]) / 2;
    });
    const slope = (high - low) / (2 * STEP);
    return Number.isFinite(slope) ? slope : 0;
  }

  /** A term as a straight line. Undefined where its slopes are not known. */
  #lineOf(t: number, lo: Float64Array, hi: Float64Array): Float64Array | undefined {
    const out = new Float64Array(2 * this.#problem.terms[t].reads.length + 2);
    this.reads++;
    return this.#problem.terms[t].line(lo, hi, out) ? out : undefined;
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

function stagesOf({ values, terms, sums, setBy, stages = [] }: Problem): readonly Stage[] {
  const known = new Set(stages.flat());
  const last = [...values.keys()].filter((x) => !known.has(x));
  const order = [
    ...stages.filter((of) => of.length),
    ...(last.length || !known.size ? [last] : []),
  ];
  const at = new Map(order.flatMap((of, k) => of.map((x) => [x, k])));
  const stageOf = sums.map((sum) =>
    Math.max(0, ...sum.terms.flatMap(({ term }) => terms[term].reads.map((x) => at.get(x)!))),
  );
  return order.map((of, k): Stage => {
    const own = sums.filter((_, s) => stageOf[s] === k);
    return {
      values: of,
      sums: own,
      setBy: new Map(of.flatMap((x) => (setBy[x] < 0 ? [] : [[x, sums[setBy[x]]] as const]))),
      terms: [...new Set(own.flatMap((sum) => sum.terms.map(({ term }) => term)))],
    };
  });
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
function neighbours(boxes: readonly Box[], gap: number): readonly Box[][] {
  const isBeside = (a: Box, b: Box): boolean => {
    for (let i = 0; i < a.low.length; i++)
      if (a.low[i] > b.high[i] + gap || b.low[i] > a.high[i] + gap) return false;
    return true;
  };
  const groups: Box[][] = [];
  let left = boxes;
  while (left.length) {
    const group = [left[0]];
    left = left.slice(1);
    // The group grows while its boxes take the ones beside them.
    for (const box of group) {
      const others: Box[] = [];
      for (const other of left) (isBeside(box, other) ? group : others).push(other);
      left = others;
    }
    groups.push(group);
  }
  return groups;
}

/** The inverse of a square matrix, given by its rows. Undefined where the rows hardly tell its values apart. */
function inverseOf(rows: readonly Float64Array[]): readonly Float64Array[] | undefined {
  const matrix = new Matrix(rows.length);
  rows.forEach((row, i) => row.forEach((x, j) => matrix.add(i, j, x, 0)));
  if (matrix.factor() !== undefined) return undefined;
  const columns = rows.map((_, j) => {
    const x = matrix.vector();
    x.re[j] = 1;
    matrix.solve(x);
    return x.re;
  });
  return rows.map((_, i) => Float64Array.from(columns, (column) => column[i]));
}
