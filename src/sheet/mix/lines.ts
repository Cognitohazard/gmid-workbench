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
  /** The value of the curve that the line lies beside. */
  readonly curve?: number | undefined;
}

/** A value that is a curve of a line. */
export interface Bent {
  /** The number of the curve near a place of its line. */
  readonly of: (x: number) => number;
  readonly x: Line;
  readonly range: Range;
  readonly value: number;
  readonly hull: Hull;
  /** The lines around it over a part of its range, with what its value can be there. */
  readonly over: (part: Range) => { readonly hull: Hull; readonly value: Range };
}

/** A value that several lines give together, such as a product of two that can be zero. */
export interface Joint {
  readonly of: (...x: readonly number[]) => number;
  readonly value: number;
}

/** An expression of one line: the line, with what it is the same as in other places, and the expression in steps of it. */
export interface OfLine {
  readonly x: Line;
  readonly key: string;
  readonly steps: Steps;
}

/** What was left out, with the reason. */
export interface LeftOut {
  readonly what: string;
  readonly why: string;
}

/** How many steps an expression of one line has. In a step of a logarithm, a power changes little enough that what nearly
 *  cancels keeps its sign. */
const LEAST = 16;
const MOST = 400;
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
  readonly joints: Joint[] = [];
  /** The lines that a value follows from, where it does. */
  readonly behind = new Map<number, readonly Line[]>();
  /** Lines that are at most zero where an expression can have no number. The rows leave that part out, so they say
   *  nothing of a design there. */
  readonly aside: Line[] = [];
  readonly #steps = new Map<string, Steps>();

  /** What was left out, with the reason. */
  readonly leftOut: LeftOut[] = [];
  /** What is written later, and the lines that it waits for. */
  readonly #later: (() => void)[] = [];
  readonly #waitsFor = new Map<string, Line>();
  /** What the lines that something waited for can be. */
  readonly #reached = new Map<string, Range>();

  #canWait: boolean;

  /** With `canWait`, an expression that can have no number at some places of its line waits for writeRest. */
  constructor(canWait = false) {
    this.#canWait = canWait;
  }

  /** Writes something, or leaves it out where no lines can say it. Less is asked then, so a limit still holds. */
  write(what: string, write: () => void): void {
    try {
      write();
    } catch (e) {
      if (e instanceof Waits) this.#later.push(() => this.write(what, write));
      else if (e instanceof NotWritten) this.leftOut.push({ what, why: e.message });
      else throw e;
    }
  }

  /** The lines that something waits for. */
  get waitsFor(): ReadonlyMap<string, Line> {
    return this.#waitsFor;
  }

  /** Writes what waits, now that the ranges of its lines are known. */
  writeRest(ranges: ReadonlyMap<string, Range>): void {
    this.#canWait = false;
    for (const [key, range] of ranges) {
      this.#steps.delete(key);
      this.#reached.set(key, range);
    }
    for (const write of this.#later.splice(0)) write();
  }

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
  atMost(line: Line, curve?: number): void {
    this.#add(line, false, curve);
  }

  #add(line: Line, isEquation: boolean, curve?: number): void {
    if (isNumber(line)) {
      // Two numbers that should be equal differ by their rounding.
      const isOff = isEquation ? Math.abs(line.k) > EQUAL : line.k > EQUAL;
      if (isOff) throw new Empty();
      return;
    }
    this.rows.push({ line, isEquation, curve });
  }

  /** A value that follows from some lines. The caller says between which lines it lies. */
  joint(range: Range, from: readonly Line[], of?: Joint['of']): { line: Line; value: number } {
    const line = this.value(range);
    const [value] = line.of.keys();
    this.behind.set(value, from);
    if (of) this.joints.push({ of, value });
    return { line, value };
  }

  /** A curve of a line, as a line. `range` is what the line can be, where that is known to be less than its values allow. */
  curve(name: keyof typeof CURVES, x: Line, range = this.rangeOf(x)): Line {
    const curve: Curve = CURVES[name];
    const [low, high] = within(range, this.rangeOf(x));
    if (isNumber(x) || low === high) return numberLine(curve.of(low));
    const over = (part: Range): ReturnType<Bent['over']> => {
      const ends = part.map(curve.of);
      if (!ends.every(Number.isFinite)) throw new NotWritten('a curve without an end');
      const least = name === 'abs' && part[0] < 0 && part[1] > 0 ? 0 : Math.min(...ends);
      return { hull: hullOf(curve, part, TOUCHES), value: [least, Math.max(...ends)] };
    };
    return this.#bent({ of: curve.of, x, range: [low, high], over });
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
      const all: Range = [Math.min(...ends), Math.max(...ends)];
      const [low, high] = within(all, this.#reached.get(key) ?? all);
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
    const over = (part: Range): ReturnType<Bent['over']> => {
      const some = steps.around(part);
      const all = some.hull();
      const touches = (side: 1 | -1): Straight[] => {
        const at = (k: number): number => part[0] + ((part[1] - part[0]) * (k + 0.5)) / TOUCHES;
        return [...new Set(Array.from({ length: TOUCHES }, (_, k) => all.touching(at(k), side)))];
      };
      return { hull: { ...all, below: touches(-1), above: touches(1) }, value: some.range };
    };
    const ends: Range = [places[0], places[places.length - 1]];
    return this.#bent({ of: (at) => steps.at(at), x, range: ends, over });
  }

  /** A function of an expression of one line. Where it has no number stands aside. */
  functionOf({ x, key, steps }: OfLine, f: Smooth): OfLine {
    const found = steps.by(f);
    if (!found) throw new NotWritten('an expression has no number');
    const beyond = (place: number, side: 1 | -1): Line =>
      timesLine(plusLine(x, numberLine(-place)), side);
    const [upTo, from] = found.without;
    if (this.#canWait && (upTo !== undefined || from !== undefined)) {
      this.#waitsFor.set(key, x);
      throw new Waits('an expression has no number at some places');
    }
    if (upTo !== undefined) this.aside.push(beyond(upTo, 1));
    if (from !== undefined) this.aside.push(beyond(from, -1));
    const { places } = found.steps;
    if (places[0] > steps.places[0]) this.atMost(beyond(places[0], -1));
    if (places.at(-1)! < steps.places.at(-1)!) this.atMost(beyond(places.at(-1)!, 1));
    return { x, key, steps: found.steps };
  }

  #bent(of: Omit<Bent, 'value' | 'hull'>): Line {
    const { hull, value: range } = of.over(of.range);
    const value = this.value(range);
    const bent: Bent = { ...of, hull, value: [...value.of.keys()][0] };
    this.bent.push(bent);
    this.behind.set(bent.value, [of.x]);
    this.#around(bent);
    return value;
  }

  #around(bent: Bent): void {
    for (const line of bent.hull.below) this.atMost(beside(bent, line, 1), bent.value);
    for (const line of bent.hull.above) this.atMost(beside(bent, line, -1), bent.value);
  }

  /** Takes a smaller range for the line that a curve reads, and adds the lines that are closer to the curve there. */
  narrow(at: number, part: Range): void {
    const bent = this.bent[at];
    const range = within(part, bent.range);
    const { hull, value } = bent.over(range);
    const own = within(value, [this.low[bent.value], this.high[bent.value]]);
    [this.low[bent.value], this.high[bent.value]] = own;
    this.bent[at] = { ...bent, range, hull };
    this.#around(this.bent[at]);
  }
}

/** How far apart the lines on both sides of a curve are, where they are the farthest apart. */
export function apart({ hull: { touching }, range: [low, high] }: Bent): number {
  const at = ({ at: y, slope, from }: Straight, x: number): number => y + slope * (x - from);
  return Math.max(
    ...[0.25, 0.5, 0.75].map((part) => {
      const x = low + part * (high - low);
      return at(touching(x, 1), x) - at(touching(x, -1), x);
    }),
  );
}

/** Thrown where an expression waits for the range of its line. */
class Waits extends NotWritten {}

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
