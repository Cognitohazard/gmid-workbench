// An expression that reads one value, in steps of this value. Each step holds the range of the expression, of its slope
// and of the change of its slope. They follow from one another by the rules of calculus, rounding included. So the
// straight lines around the steps are around the expression too, and nothing is taken from samples. Pure; zero DOM.

import { NotWritten } from '../devicespan';
import { hull, plus, rangeOf, reciprocal, times, type Range } from '../span';
import type { Hull, Straight } from './curves';

/** An expression at one end of a step. */
interface End {
  readonly value: Range;
  readonly slope: Range;
  /** The largest size of the numbers that it was added from. Where they cancel, what is left is off by their rounding. */
  readonly size: number;
}
/** An expression over a step. */
interface Step extends End {
  /** How fast its slope changes. */
  readonly bend: Range;
}

/** A function with its slope and the change of its slope, each over a range in which it has a number. At an end of such a
 *  range, each of them can be infinite. */
export interface Smooth {
  readonly value: (x: Range) => Range;
  readonly slope: (x: Range) => Range;
  readonly bend: (x: Range) => Range;
  /** The part of a range where it has a number. Undefined where it has none in the whole range. */
  readonly inside: (x: Range) => Part | undefined;
}
interface Part {
  readonly at: Range;
  /** Whether each number of the range has one. */
  readonly isWhole: boolean;
}

/** Where a function of an expression can have no number: up to the first place, and from the second one on. */
export type Without = readonly [upTo: number | undefined, from: number | undefined];

const ZERO: Range = [0, 0];
/** What is left of numbers that cancel counts as zero up to this part of their size. */
const LEFT_OVER = 1e-12;
/** The largest number that the calculation has. */
const MOST = Number.MAX_VALUE;
const ANY: Range = [-Infinity, Infinity];
const ROUNDING = 2 ** -50;

const widened = ([low, high]: Range): Range => [
  low - ROUNDING * Math.abs(low),
  high + ROUNDING * Math.abs(high),
];
/** What two ranges share. Two that miss one another by their rounding share the gap. */
const shared = (a: Range, b: Range): Range => {
  const [low, high] = [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
  return low <= high ? [low, high] : [high, low];
};
const negative = ([low, high]: Range): Range => [-high, -low];
const sizeIn = ([low, high]: Range): number => Math.max(Math.abs(low), Math.abs(high));

export class Steps {
  constructor(
    /** The ends of the steps, in rising order. */
    readonly places: readonly number[],
    private readonly ends: readonly End[],
    private readonly steps: readonly Step[],
  ) {}

  /** The value itself over its range. */
  static of([low, high]: Range, count: number): Steps {
    const places = Array.from({ length: count + 1 }, (_, i) =>
      i === count ? high : low + ((high - low) * i) / count,
    );
    const slope: Range = [1, 1];
    return new Steps(
      places,
      places.map((x) => ({ value: [x, x], slope, size: Math.abs(x) })),
      places.slice(1).map((x, i) => {
        const value: Range = [places[i], x];
        return { value, slope, bend: ZERO, size: sizeIn(value) };
      }),
    );
  }

  get range(): Range {
    return hull(...this.steps.map(({ value }) => value));
  }

  /** The value of the expression near a place, on a straight line between two ends. */
  at(x: number): number {
    const { places, ends } = this;
    const i = Math.max(1, this.#stepAt(x));
    const [a, b] = [ends[i - 1], ends[i]].map(({ value }) => (value[0] + value[1]) / 2);
    const width = places[i] - places[i - 1];
    return width > 0 ? a + ((b - a) * (x - places[i - 1])) / width : a;
  }

  #stepAt(x: number): number {
    const i = this.places.findIndex((place) => place >= x);
    return i < 0 ? this.places.length - 1 : i;
  }

  plus(b: Steps | number): Steps {
    if (typeof b === 'number')
      return this.#each((a) => ({
        ...a,
        value: plus(a.value, [b, b]),
        size: Math.max(a.size, Math.abs(b)),
      }));
    return this.#with(b, (p, q) => ({
      value: plus(p.value, q.value),
      slope: plus(p.slope, q.slope),
      bend: plus(p.bend, q.bend),
      size: Math.max(p.size, q.size),
    }));
  }

  times(b: Steps | number): Steps {
    if (typeof b === 'number') {
      const by: Range = [b, b];
      return this.#each((a) => ({
        value: times(a.value, by),
        slope: times(a.slope, by),
        bend: times(a.bend, by),
        size: a.size * Math.abs(b),
      }));
    }
    return this.#with(b, (p, q) => ({
      value: times(p.value, q.value),
      slope: plus(times(p.slope, q.value), times(p.value, q.slope)),
      bend: plus(
        plus(times(p.bend, q.value), times(p.value, q.bend)),
        times([2, 2], times(p.slope, q.slope)),
      ),
      size: Math.max(p.size * sizeIn(q.value), q.size * sizeIn(p.value)),
    }));
  }

  /** A function of the expression, over the steps where it has a number. Undefined where it has none in any step. */
  by(f: Smooth): { readonly steps: Steps; readonly without: Without } | undefined {
    const { places } = this;
    const parts = this.steps.map(({ value }) => f.inside(value));
    const [first, last] = longestRun(parts.map((part) => part !== undefined));
    if (last < first) return undefined;
    // Where numbers cancel, what is left can be below zero by their rounding alone. Nothing is missing there.
    const isLacking = (part: Part | undefined, i: number): boolean => {
      if (!part || part.isWhole) return !part;
      const { value, size } = this.steps[i];
      return part.at[0] - value[0] > LEFT_OVER * size || value[1] - part.at[1] > LEFT_OVER * size;
    };
    const lacking = parts.flatMap((part, i) => (isLacking(part, i) ? [i] : []));
    const isLow = (i: number): boolean => i < first || 2 * i < first + last;
    const [low, high] = [lacking.filter(isLow).at(-1), lacking.find((i) => !isLow(i))];
    const of = ({ slope, bend }: Step, { at, isWhole }: Part): Step => {
      // The ends of a step say nothing of what is between them where a place between them has no number.
      const value = f.value(at);
      const size = sizeIn(value);
      if (!isWhole) return { value, slope: ANY, bend: ANY, size };
      const along = f.slope(at);
      return {
        ...{ value, size },
        slope: times(along, slope),
        bend: plus(times(f.bend(at), squared(slope)), times(along, bend)),
      };
    };
    const steps = this.steps.slice(first, last + 1).map((step, k) => of(step, parts[first + k]!));
    const ends = this.ends.slice(first, last + 2).map((end, k) => {
      const part = f.inside(end.value);
      // An end without a number has what the step beside it has.
      return part?.isWhole ? of({ ...end, bend: ANY }, part) : steps[Math.min(k, steps.length - 1)];
    });
    return {
      steps: made(places.slice(first, last + 2), ends, steps),
      without: [
        low === undefined ? low : places[low + 1],
        high === undefined ? high : places[high],
      ],
    };
  }

  /** The steps that hold a part of the range. */
  around([low, high]: Range): Steps {
    const { places, ends, steps } = this;
    const first = Math.max(places.filter((x) => x <= low).length - 1, 0);
    const after = places.findIndex((x) => x >= high);
    const last = Math.max(after < 0 ? places.length - 1 : after, first + 1);
    return new Steps(
      places.slice(first, last + 1),
      ends.slice(first, last + 1),
      steps.slice(first, last),
    );
  }

  #each(of: (at: Step) => Step): Steps {
    return made(
      this.places,
      this.ends.map((end) => of({ ...end, bend: ANY })),
      this.steps.map(of),
    );
  }

  /** Two expressions of the same value together. One of them can have a number in fewer steps. */
  #with(b: Steps, of: (p: Step, q: Step) => Step): Steps {
    const from = Math.max(this.places[0], b.places[0]);
    const to = Math.min(this.places.at(-1)!, b.places.at(-1)!);
    if (!(from < to)) throw new NotWritten('an expression has no number');
    const [p, q] = [this, b].map(({ places, ends, steps }) => {
      const [first, last] = [places.indexOf(from), places.indexOf(to)];
      return {
        places: places.slice(first, last + 1),
        ends: ends.slice(first, last + 1),
        steps: steps.slice(first, last),
      };
    });
    return made(
      p.places,
      p.ends.map((end, i) => of({ ...end, bend: ANY }, { ...q.ends[i], bend: ANY })),
      p.steps.map((step, i) => of(step, q.steps[i])),
    );
  }

  /** The straight lines around the expression, one for each part of its range. */
  hull(): Hull {
    const [below, above] = [-1, 1].map((side) => this.#around(side as 1 | -1));
    const at = (lines: readonly Straight[], x: number): Straight =>
      [...lines].reverse().find(({ from }) => from <= x) ?? lines[0];
    return { below, above, touching: (x, side) => at(side > 0 ? above : below, x) };
  }

  /** The lines above the expression, or below it with `side` -1. Each goes from one corner to the next one. */
  #around(side: 1 | -1): readonly Straight[] {
    const { places, ends, steps } = this;
    const heightOf = (range: Range): number => (side > 0 ? range[1] : -range[0]);
    const values = ends.map(({ value }) => heightOf(value));
    /** How far the expression is above the line between the two ends of a step. */
    const over = steps.map(({ value, bend }, i) => {
      const width = places[i + 1] - places[i];
      const byBend = (Math.max(0, -side * (side > 0 ? bend[0] : bend[1])) * width * width) / 8;
      return Math.min(byBend, Math.max(0, heightOf(value) - Math.min(values[i], values[i + 1])));
    });
    const heights = values.map((y, i) => y + Math.max(over[i - 1] ?? 0, over[i] ?? 0));
    const corners: number[] = [];
    for (let i = 0; i < places.length; i++) {
      for (;;) {
        const [b, a] = [corners.at(-1), corners.at(-2)];
        if (a === undefined || b === undefined) break;
        const isUnder =
          (heights[b] - heights[a]) * (places[i] - places[a]) <=
          (heights[i] - heights[a]) * (places[b] - places[a]);
        if (!isUnder) break;
        corners.pop();
      }
      corners.push(i);
    }
    const width = places[places.length - 1] - places[0];
    return corners.slice(1).map((b, k) => {
      const a = corners[k];
      const slope = (heights[b] - heights[a]) / (places[b] - places[a]);
      const room = ROUNDING * 8 * (Math.abs(heights[a]) + Math.abs(slope) * width);
      return { from: places[a], at: side * (heights[a] + room), slope: side * slope };
    });
  }
}

/** A slope so large that it isn't a number can be anything. */
const known = (of: Range): Range => (of.some(Number.isNaN) ? ANY : of);

/** Steps whose ends say more of them than the rules alone do. */
function made(places: readonly number[], ends: readonly End[], steps: readonly Step[]): Steps {
  const closer = steps.map((step, i): Step => {
    const { value } = step;
    const [slope, bend] = [step.slope, step.bend].map(known);
    const [a, b] = [ends[i], ends[i + 1]].map((end) => ({ ...end, slope: known(end.slope) }));
    const width = places[i + 1] - places[i];
    const along = times(bend, [0, width]);
    const slopes = shared(slope, shared(plus(a.slope, along), plus(b.slope, negative(along))));
    const between = hull(a.value, b.value);
    const { size } = step;
    if (slopes[0] >= 0 || slopes[1] <= 0)
      return { value: shared(value, between), slope: slopes, bend, size };
    const [down, up] = [bend[1], -bend[0]].map((x) => (Math.max(x, 0) * width * width) / 8);
    return {
      value: shared(value, widened([between[0] - down, between[1] + up])),
      slope: slopes,
      bend,
      size,
    };
  });
  return new Steps(
    places,
    ends.map(({ value, slope, size }) => ({ value, slope, size })),
    closer,
  );
}

/** The first and the last place of the longest run of true. The last one is before the first one where there is none. */
function longestRun(all: readonly boolean[]): readonly [number, number] {
  let best: [number, number] = [0, -1];
  all.forEach((_, first) => {
    let last = first;
    while (all[last]) last++;
    if (last - 1 - first > best[1] - best[0]) best = [first, last - 1];
  });
  return best;
}

const squared = ([low, high]: Range): Range => {
  const [a, b] = [low * low, high * high];
  return widened([low < 0 && high > 0 ? 0 : Math.min(a, b), Math.max(a, b)]);
};
/** What a function that only rises or only falls gives over a range. */
const oneWay =
  (f: (x: number) => number) =>
  (x: Range): Range =>
    widened(rangeOf(x.map(f)));

/** A range with one sign, or any range with a whole power of at least 0, to a power. */
function powered(x: Range, n: number): Range {
  if (n === 0) return [1, 1];
  const ends = widened(rangeOf(x.map((end) => end ** n)));
  return x[0] < 0 && x[1] > 0 && n % 2 === 0 ? [0, ends[1]] : ends;
}

const everywhere = (at: Range): Part => ({ at, isWhole: true });

export const EXP: Smooth = {
  value: oneWay(Math.exp),
  slope: oneWay(Math.exp),
  bend: oneWay(Math.exp),
  inside: everywhere,
};

/** No number above zero has a logarithm below this one. */
const LEAST_LN = Math.log(Number.MIN_VALUE);

export const LN: Smooth = {
  value: oneWay((x) => Math.max(Math.log(x), LEAST_LN)),
  slope: reciprocal,
  bend: (x) => negative(powered(x, -2)),
  inside: ([low, high]) =>
    high > 0 ? { at: [Math.max(low, 0), high], isWhole: low > 0 } : undefined,
};

export const ATAN: Smooth = {
  value: oneWay(Math.atan),
  slope: (x) => reciprocal(plus([1, 1], squared(x))),
  bend: (x) => times(times([-2, -2], x), squared(reciprocal(plus([1, 1], squared(x))))),
  inside: everywhere,
};

export const powerBy = (n: number): Smooth => ({
  value: (x) =>
    powered(x, n).map((end) => Math.min(Math.max(end, -MOST), MOST)) as [number, number],
  slope: (x) => times([n, n], powered(x, n - 1)),
  bend: (x) => times([n * (n - 1), n * (n - 1)], powered(x, n - 2)),
  inside: (x) => {
    const isBelow = Number.isInteger(n) && x[0] < 0;
    if (isBelow && (n > 0 || x[1] < 0)) return everywhere(x);
    // The reciprocal of a range with both signs has no number at zero. It stands on the longer side.
    if (isBelow && -x[0] > x[1]) return { at: [x[0], -0], isWhole: false };
    const [low, high] = x;
    if (n > 0 ? high < 0 : high <= 0) return undefined;
    return { at: [Math.max(low, 0), high], isWhole: n > 0 ? low >= 0 : low > 0 };
  },
});
