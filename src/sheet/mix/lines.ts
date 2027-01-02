// Values, each inside a range, and straight lines of them that are zero or at most zero. A curve of a value stands as a
// value of its own between straight lines. So every real set of numbers fits, and some that are not real fit too. Pure;
// zero DOM.

import { NotWritten } from '../devicespan';
import type { Range } from '../span';
import { CURVES, hullOf, type Curve, type Hull, type Straight } from './curves';
import { Steps, type Smooth } from './steps';

/** A number, and how often each value counts. */
export interface Line {
  readonly k: number;
  readonly of: ReadonlyMap<number, number>;
}

export const numberLine = (k: number): Line => ({ k, of: new Map() });
export const isNumber = (line: Line): boolean => line.of.size === 0;

/** `a + by * b`. */
export function plusLine(a: Line, b: Line, by = 1): Line {
  const of = new Map(a.of);
  for (const [value, times] of b.of) {
    const all = (of.get(value) ?? 0) + by * times;
    if (all) of.set(value, all);
    else of.delete(value);
  }
  return { k: a.k + by * b.k, of };
}
export const timesLine = (a: Line, by: number): Line => plusLine(numberLine(0), a, by);

/** A line that is zero, or at most zero. */
export interface Row {
  readonly line: Line;
  readonly isEquation: boolean;
}

/** A value that is a curve of a line. */
export interface Bent {
  /** The number of the curve near a place of its line. */
  readonly of: (x: number) => number;
  readonly x: Line;
  readonly range: Range;
  readonly value: number;
  readonly hull: Hull;
}

/** An expression of one line: the line, with what it is the same as in other places, and the expression in steps of it. */
export interface OfLine {
  readonly x: Line;
  readonly key: string;
  readonly steps: Steps;
}

/** How many steps an expression of one line has. In a step of a logarithm, a power changes little enough that what nearly
 *  cancels keeps its sign. */
const LEAST = 16;
const MOST = 80;
const LOG_STEP = 0.25;

/** How many lines touch a curve at first. The calculation adds more where its result is off the curve. */
const TOUCHES = 3;

/** What one operation rounds, relative to its result. */
const ROUNDING = 2 ** -50;

export class Lines {
  readonly low: number[] = [];
  readonly high: number[] = [];
  readonly rows: Row[] = [];
  readonly bent: Bent[] = [];
  /** Lines that are at most zero where an expression can have no number. The rows leave that part out, so they say
   *  nothing of a design there. */
  readonly aside: Line[] = [];
  readonly #steps = new Map<string, Steps>();

  /** A value with its range. */
  value([low, high]: Range): Line {
    if (!(low <= high)) throw new Empty();
    this.low.push(low);
    return { k: 0, of: new Map([[this.high.push(high) - 1, 1]]) };
  }

  /** The range of a line while each value is inside its own. */
  rangeOf({ k, of }: Line): Range {
    let [low, high, size] = [k, k, Math.abs(k)];
    for (const [value, times] of of) {
      const [a, b] = [times * this.low[value], times * this.high[value]];
      low += Math.min(a, b);
      high += Math.max(a, b);
      size += Math.max(Math.abs(a), Math.abs(b));
    }
    return of.size ? [low - ROUNDING * size, high + ROUNDING * size] : [k, k];
  }

  /** Says that a line is zero. */
  equal(line: Line): void {
    this.#add(line, true);
  }

  /** Says that a line is at most zero. */
  atMost(line: Line): void {
    this.#add(line, false);
  }

  #add(line: Line, isEquation: boolean): void {
    if (isNumber(line)) {
      // Two numbers that should be equal differ by their rounding.
      const isOff = isEquation ? Math.abs(line.k) > EQUAL : line.k > EQUAL;
      if (isOff) throw new Empty();
      return;
    }
    this.rows.push({ line, isEquation });
  }

  /** A curve of a line, as a line. `range` is what the line can be, where that is known to be less than its values allow. */
  curve(name: keyof typeof CURVES, x: Line, range = this.rangeOf(x)): Line {
    const curve: Curve = CURVES[name];
    const [low, high] = within(range, this.rangeOf(x));
    if (isNumber(x) || low === high) return numberLine(curve.of(low));
    const ends = [curve.of(low), curve.of(high)];
    if (!ends.every(Number.isFinite)) throw new NotWritten('a curve without an end');
    const least = name === 'abs' && low < 0 && high > 0 ? 0 : Math.min(...ends);
    const hull = hullOf(curve, [low, high], TOUCHES);
    return this.#bent({ of: curve.of, x, range: [low, high], hull }, [least, Math.max(...ends)]);
  }

  /** The steps of a line over what it can be. The same line has the same steps, also where it is another multiple of
   *  them. */
  stepsOf(line: Line, range: Range, isLog: boolean): OfLine {
    const [[, by]] = [...line.of].sort(([a], [b]) => a - b);
    const of = [...line.of].map(([value, times]): [number, number] => [value, times / by]);
    const key = of
      .map(([value, times]) => `${value} ${times.toPrecision(10)}`)
      .sort()
      .join();
    let steps = this.#steps.get(key);
    if (!steps) {
      const ends = within(range, this.rangeOf(line)).map((end) => (end - line.k) / by);
      if (!ends.every(Number.isFinite)) throw new NotWritten('a value without an end');
      const [low, high] = [Math.min(...ends), Math.max(...ends)];
      const count = isLog ? Math.min(Math.ceil(((high - low) * Math.abs(by)) / LOG_STEP), MOST) : 0;
      steps = Steps.of([low, high], Math.max(count, LEAST));
      this.#steps.set(key, steps);
    }
    return { x: { k: 0, of: new Map(of) }, key, steps: steps.times(by).plus(line.k) };
  }

  /** An expression of one line, as a line. */
  curveOf({ x, steps }: OfLine): Line {
    const { places, range } = steps;
    if (range[0] === range[1]) return numberLine(range[0]);
    if (!range.every(Number.isFinite)) throw new NotWritten('a curve without an end');
    const all = steps.hull();
    const ends: Range = [places[0], places[places.length - 1]];
    const some = (side: 1 | -1): Straight[] => [
      ...new Set(
        Array.from({ length: TOUCHES }, (_, k) =>
          all.touching(ends[0] + ((ends[1] - ends[0]) * (k + 0.5)) / TOUCHES, side),
        ),
      ),
    ];
    const hull = { ...all, below: some(-1), above: some(1) };
    return this.#bent({ of: (at) => steps.at(at), x, range: ends, hull }, range);
  }

  /** A function of an expression of one line. Where it has no number stands aside. */
  functionOf({ x, key, steps }: OfLine, f: Smooth): OfLine {
    const found = steps.by(f);
    if (!found) throw new NotWritten('an expression has no number');
    const beyond = (place: number, side: 1 | -1): Line =>
      timesLine(plusLine(x, numberLine(-place)), side);
    const [upTo, from] = found.without;
    if (upTo !== undefined) this.aside.push(beyond(upTo, 1));
    if (from !== undefined) this.aside.push(beyond(from, -1));
    const { places } = found.steps;
    if (places[0] > steps.places[0]) this.atMost(beyond(places[0], -1));
    if (places.at(-1)! < steps.places.at(-1)!) this.atMost(beyond(places.at(-1)!, 1));
    return { x, key, steps: found.steps };
  }

  #bent(of: Omit<Bent, 'value'>, range: Range): Line {
    const value = this.value(range);
    const bent: Bent = { ...of, value: [...value.of.keys()][0] };
    this.bent.push(bent);
    for (const line of of.hull.below) this.atMost(beside(bent, line, 1));
    for (const line of of.hull.above) this.atMost(beside(bent, line, -1));
    return value;
  }
}

/** Two numbers of a sheet that are equal differ by less than this, relative to numbers of about 1. */
const EQUAL = 1e-9;

/** Thrown where a value has no number that it can have. Nothing then fits. */
export class Empty extends Error {}

export const within = (a: Range, b: Range): Range => {
  const [low, high] = [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
  if (low <= high) return [low, high];
  // Two ranges that touch can miss one another by their rounding.
  if (low - high <= EQUAL * Math.max(1, Math.abs(low))) return [high, low];
  throw new Empty();
};

/** That the value of a curve is not below a line, or not above it with `side` -1. */
const beside = ({ x, value }: Pick<Bent, 'x' | 'value'>, line: Straight, side: 1 | -1): Line => {
  const at = plusLine(numberLine(line.at - line.slope * line.from), x, line.slope);
  return timesLine(plusLine(at, { k: 0, of: new Map([[value, 1]]) }, -1), side);
};

/** The line that touches a curve at some numbers of the values, where these are off the curve by more than `most`.
 *  Undefined where no line can show it, because the curve bends the other way there. */
export function missedBy(bent: Bent, at: ArrayLike<number>, most: number): Line | undefined {
  const { of, x, value, range, hull } = bent;
  let sum = x.k;
  for (const [v, times] of x.of) sum += times * at[v];
  const place = Math.min(Math.max(sum, range[0]), range[1]);
  const off = of(place) - at[value];
  if (!(Math.abs(off) > most)) return undefined;
  const side = off > 0 ? 1 : -1;
  const line = hull.touching(place, side > 0 ? -1 : 1);
  const isOff = side * (line.at + line.slope * (place - line.from) - at[value]) > most / 2;
  return isOff ? beside(bent, line, side) : undefined;
}
