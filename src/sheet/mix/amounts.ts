// Quantities as straight lines of values. A voltage stands as itself. A current, a width or a conductance stands as its
// logarithm, because a product is a straight line then. Each operation of an expression gives a quantity again. What reads
// one line alone is one curve of it (steps.ts), and another sum of products adds one term after another. Pure; zero DOM.

import { NotWritten } from '../devicespan';
import { hasOneSign, plus, times, type Range } from '../span';
import {
  isNumber,
  numberLine,
  plusLine,
  timesLine,
  within,
  type Line,
  type Lines,
  type OfLine,
} from './lines';
import { ATAN, EXP, LN, powerBy } from './steps';

/** Quantities of one transistor that grow with its width, each with how often it counts. */
export interface OfDevice {
  readonly path: string;
  readonly of: ReadonlyMap<string, number>;
}

/** What is known of a quantity: its range, and what stands for it. Nothing stands for one of which only the range is
 *  known. */
interface Known {
  readonly range: Range;
  /** The line of itself. */
  readonly own?: Line | undefined;
  /** The line of the logarithm of its size. */
  readonly ln?: Line | undefined;
  /** What it is of one line. */
  readonly of?: OfLine | undefined;
  readonly device?: OfDevice | undefined;
  /** What it is the sum of. */
  readonly terms?: readonly Amount[] | undefined;
}

const isMostlyAbove = ([low, high]: Range): boolean => high >= -low;

export class Amount {
  readonly range: Range;
  readonly known: Known;
  #own?: Line;
  #ln?: Line;

  constructor(
    readonly lines: Lines,
    known: Known,
  ) {
    const { own, ln, of } = known;
    let all = known.range;
    if (own) all = within(all, lines.rangeOf(own));
    if (of) all = within(all, of.steps.range);
    if (ln) {
      const size = lines.rangeOf(ln).map(Math.exp) as [number, number];
      const by: Range = [size[0] * (1 - LITTLE), size[1] * (1 + LITTLE)];
      // A product of ranges can reach past zero by its rounding. The longer side has the sign.
      all = within(all, isMostlyAbove(all) ? by : [-by[1], -by[0]]);
    }
    // A line without a value is a number, for example the logarithm of a quantity over itself.
    if (own && isNumber(own)) all = [own.k, own.k];
    else if (ln && isNumber(ln)) {
      const x = (isMostlyAbove(all) ? 1 : -1) * Math.exp(ln.k);
      all = [x, x];
    }
    this.range = all;
    this.known = known;
    this.#own = own;
    this.#ln = ln;
  }

  /** The sign of the quantity, or 0 where it can be zero. What has a logarithm has a sign, also where its range is too
   *  small for a number. */
  get sign(): 1 | -1 | 0 {
    const [low, high] = this.range;
    if (this.#ln || hasOneSign(this.range)) return isMostlyAbove(this.range) ? 1 : -1;
    if (!this.known.of) return 0;
    // An expression of one line that reaches zero at its end has no logarithm there, and that part stands aside.
    return low >= -EDGE * high ? 1 : high <= -EDGE * low ? -1 : 0;
  }

  get isNumber(): boolean {
    return this.range[0] === this.range[1];
  }

  /** Whether its own line is there without a curve. */
  get isStraight(): boolean {
    return !!this.known.own || this.isNumber;
  }

  /** Whether the line of its logarithm is there without a curve. */
  get isLog(): boolean {
    return !!this.known.ln;
  }

  /** The quantity as a line. */
  own(): Line {
    return (this.#own ??= this.#makeOwn());
  }
  #makeOwn(): Line {
    const { lines, range, known } = this;
    if (this.isNumber) return numberLine(range[0]);
    // It is divided by its largest size, so that a current is not lost in the rounding.
    const size = sizeOf(this);
    if (known.ln) {
      const line = plusLine(known.ln, numberLine(-Math.log(size)));
      return timesLine(lines.curve('exp', line), this.sign * size);
    }
    const { of } = known;
    return of
      ? timesLine(lines.curveOf({ ...of, steps: of.steps.times(1 / size) }), size)
      : lines.value(range);
  }

  /** The logarithm of its size as a line. It has to have one sign. */
  ln(): Line {
    return (this.#ln ??= this.#makeLn());
  }
  #makeLn(): Line {
    const { lines, range, sign, known } = this;
    if (!sign) throw new NotWritten('the sign of a factor is not known');
    const ends = range.map(Math.abs);
    const size = Math.max(...ends);
    if (this.isNumber) return numberLine(Math.log(size));
    const { own, of } = known;
    if (own) {
      const line = lines.curve('ln', timesLine(own, sign / size), [Math.min(...ends) / size, 1]);
      return plusLine(line, numberLine(Math.log(size)));
    }
    return of
      ? lines.curveOf(lines.functionOf({ ...of, steps: of.steps.times(sign) }, LN))
      : lines.value(rangeOfLn([Math.min(...ends), size]));
  }

  /** The quantity in steps of the line that it reads. */
  ofLine(): OfLine {
    const { lines, known, range } = this;
    if (known.of) return known.of;
    if (known.own) return lines.stepsOf(known.own, range, false);
    const { sign } = this;
    // What has a sign stands as its logarithm.
    if (!sign) return lines.stepsOf(this.own(), range, false);
    const size = range.map(Math.abs);
    const of = lines.functionOf(
      lines.stepsOf(this.ln(), rangeOfLn([Math.min(...size), Math.max(...size)]), true),
      EXP,
    );
    return { ...of, steps: of.steps.times(sign) };
  }

  /** The same quantity where it is known to lie in a range too. */
  inside(range: Range): Amount {
    return new Amount(this.lines, { ...this.known, range: within(this.range, range) });
  }

  times(by: number): Amount {
    if (by === 1) return this;
    const { lines, range, known } = this;
    if (this.isNumber) return numberOf(lines, by * range[0]);
    if (by === 0) return numberOf(lines, 0);
    const { own, ln, of, device, terms } = known;
    return new Amount(lines, {
      range: times(range, [by, by]),
      own: own && timesLine(own, by),
      ln: ln && plusLine(ln, numberLine(Math.log(Math.abs(by)))),
      of: of && { ...of, steps: of.steps.times(by) },
      device: device && scaledDevice(device, by),
      terms: terms?.map((term) => term.times(by)),
    });
  }
}

/** What is left of a quantity where two nearly equal numbers cancel, relative to its largest size. */
const EDGE = 1e-12;

/** What the exponential of a logarithm can be off by its rounding. */
const LITTLE = 1e-12;

const scaledDevice = ({ path, of }: OfDevice, by: number): OfDevice => ({
  path,
  of: new Map([...of].map(([name, n]) => [name, n * by])),
});

/** The square of a larger size can be no number. */
const MOST = 1e150;

/** The largest size of a quantity. */
function sizeOf({ range }: Amount): number {
  const size = Math.max(...range.map(Math.abs));
  if (!(size <= MOST)) throw new NotWritten('a quantity has no end');
  return size;
}

/** The logarithms of a range that isn't below zero. No number above zero has one below the least. */
const rangeOfLn = ([low, high]: Range): Range => [
  Math.max(Math.log(Math.max(low, 0)), LEAST_LN),
  Math.log(high),
];
const LEAST_LN = Math.log(Number.MIN_VALUE);

export const numberOf = (lines: Lines, x: number): Amount => new Amount(lines, { range: [x, x] });

/** A quantity of which only the range is known. */
export function anyIn(lines: Lines, range: Range, why: string): Amount {
  if (!range.every(Number.isFinite)) throw new NotWritten(why);
  return new Amount(lines, { range });
}

const ANY: Range = [-Infinity, Infinity];

/** An expression of one line as a quantity. */
function madeOf(lines: Lines, of: OfLine, known: Known = { range: ANY }): Amount {
  const { range } = of.steps;
  if (!range.every(Number.isFinite)) throw new NotWritten('a quantity has no end');
  return new Amount(lines, { ...known, of });
}

/** What some quantities are of one line that all of them read. Undefined where they read more. A number reads none. */
function ofOneLine(all: readonly Amount[]): readonly (OfLine | number)[] | undefined {
  const of = all.map((a) => (a.isNumber ? a.range[0] : a.ofLine()));
  const keys = new Set(of.flatMap((one) => (typeof one === 'number' ? [] : [one.key])));
  return keys.size === 1 ? of : undefined;
}

/** The sum or the product of some quantities that read one line. */
const together = (
  all: readonly (OfLine | number)[],
  by: (a: OfLine['steps'], b: OfLine['steps'] | number) => OfLine['steps'],
): OfLine =>
  [...all]
    .sort((a, b) => Number(typeof a === 'number') - Number(typeof b === 'number'))
    .reduce((a, b) => ({
      ...(a as OfLine),
      steps: by((a as OfLine).steps, typeof b === 'number' ? b : b.steps),
    })) as OfLine;

/** What gives the sum of some quantities of one transistor as one quantity. Undefined where its table has none. */
export type OfTransistor = (device: OfDevice) => Amount | undefined;

/** The sum of some quantities of any sign. */
export function sumOf(lines: Lines, all: readonly Amount[], ofTransistor: OfTransistor): Amount {
  const parts = termsOf(all);
  const isBelow = ({ range }: Amount): boolean => range[0] < 0;
  const isAbove = ({ range }: Amount): boolean => range[1] > 0;
  const hasBoth = parts.some(isBelow) && parts.some(isAbove);
  // What is taken off again inside another sum goes out exactly.
  const terms = joined(lines, hasBoth ? parts : all, ofTransistor).filter(
    ({ range }) => range[0] || range[1],
  );
  if (!terms.length) return numberOf(lines, 0);
  if (terms.length === 1) return terms[0];
  const range = terms.map((t) => t.range).reduce(plus);
  const known = { range, terms: termsOf(terms) };
  if (!terms.every((t) => t.isStraight)) {
    const one = ofOneLine(terms) ?? ofOneLine(all);
    if (one)
      return madeOf(
        lines,
        together(one, (a, b) => a.plus(b)),
        known,
      );
    const ups = terms.filter(({ sign }) => sign > 0);
    const downs = terms.filter(({ sign }) => sign < 0).map((t) => t.times(-1));
    if (ups.length + downs.length === terms.length) {
      const [up, down] = [ups, downs].map((of) =>
        of.length ? sumOfPositive(lines, of) : undefined,
      );
      if (!down) return new Amount(lines, { ...known, ln: up!.ln() });
      if (!up) return new Amount(lines, { ...known, ln: down.ln() });
      const off = difference(lines, up, down);
      if (off) return new Amount(lines, { ...off.known, terms: known.terms });
    }
  }
  const own = terms.map((t) => t.own()).reduce((a, b) => plusLine(a, b));
  return new Amount(lines, { ...known, own });
}

const termsOf = (all: readonly Amount[]): readonly Amount[] =>
  all.flatMap((a) => a.known.terms ?? [a]);

/** The numbers added up first, and what is the same but for a number, and the quantities of each transistor. Its table
 *  gives their sum with less room than each of them has. */
function joined(lines: Lines, all: readonly Amount[], ofTransistor: OfTransistor): Amount[] {
  const byPath = new Map<string, Amount[]>();
  const others: { one: Amount; times: number }[] = [];
  let number = 0;
  for (const one of all) {
    const { device } = one.known;
    if (device) byPath.set(device.path, [...(byPath.get(device.path) ?? []), one]);
    else if (one.isNumber) number += one.range[0];
    else {
      const same = others.find((of) => ratioOf(one, of.one) !== undefined);
      if (same) same.times += ratioOf(one, same.one)!;
      else others.push({ one, times: 1 });
    }
  }
  return [
    ...others.map(({ one, times }) => one.times(Math.abs(times) < LITTLE ? 0 : times)),
    numberOf(lines, number),
    ...[...byPath].flatMap(([path, of]) => {
      if (of.length === 1) return of;
      const sum = new Map<string, number>();
      for (const { known } of of)
        for (const [name, n] of known.device!.of) {
          const now = (sum.get(name) ?? 0) + n;
          if (now) sum.set(name, now);
          else sum.delete(name);
        }
      if (!sum.size) return [];
      const one = ofTransistor({ path, of: sum });
      return one ? [one] : of;
    }),
  ];
}

/** How often one quantity is another one, where both stand as logarithms. Undefined where that isn't a number. */
function ratioOf(a: Amount, b: Amount): number | undefined {
  if (!a.isLog || !b.isLog) return undefined;
  const { k, of } = plusLine(a.ln(), b.ln(), -1);
  return [...of.values()].every((times) => Math.abs(times) < LITTLE)
    ? a.sign * b.sign * Math.exp(k)
    : undefined;
}

/** The sum of some positive quantities by their logarithms. */
function sumOfPositive(lines: Lines, all: readonly Amount[]): Amount {
  const [first, ...others] = [...all].sort((a, b) => b.range[1] - a.range[1]);
  return others.reduce((sum, next) => {
    const range = plus(sum.range, next.range);
    const u = plusLine(next.ln(), sum.ln(), -1);
    const [a, b] = [rangeOfLn(next.range), rangeOfLn(sum.range)];
    const more = lines.curve('lnOfSum', u, [a[0] - b[1] - LITTLE, a[1] - b[0] + LITTLE]);
    return new Amount(lines, { range, ln: plusLine(sum.ln(), more) });
  }, first);
}

/** How far a difference has to stay from zero, as a part of what is taken off. Nearer to zero, its logarithm has no lower
 *  end. */
const CLEAR = 1e-6;

/** The difference of two positive quantities that is clear of zero. Undefined where it isn't. */
function difference(lines: Lines, a: Amount, b: Amount): Amount | undefined {
  const range = plus(a.range, [-b.range[1], -b.range[0]]);
  const isClear = range[0] > CLEAR * b.range[1] || range[1] < -CLEAR * a.range[1];
  if (!isClear) return undefined;
  const sign = range[0] > 0 ? 1 : -1;
  const [large, small] = sign > 0 ? [a, b] : [b, a];
  // The larger one is the smaller one and the difference together.
  const size = (sign > 0 ? range : [-range[1], -range[0]]) as Range;
  const { line: ln } = lines.joint(rangeOfLn(size), [large.ln(), small.ln()]);
  const off = new Amount(lines, { range: size, ln });
  lines.equal(plusLine(sumOfPositive(lines, [small, off]).ln(), large.ln(), -1));
  return off.times(sign);
}

/** The product of two quantities. */
export function productOf(lines: Lines, a: Amount, b: Amount): Amount {
  if (a.isNumber) return b.times(a.range[0]);
  if (b.isNumber) return a.times(b.range[0]);
  const range = times(a.range, b.range);
  const one = a.isLog && b.isLog ? undefined : ofOneLine([a, b]);
  if (one)
    return madeOf(
      lines,
      together(one, (x, y) => x.times(y)),
      { range },
    );
  if (a.sign && b.sign) return new Amount(lines, { range, ln: plusLine(a.ln(), b.ln()) });
  // At each corner of the two ranges, the product is above two planes and below two others.
  const sizes = [a, b].map(sizeOf);
  const size = sizes[0] * sizes[1];
  const [x, y] = [a, b].map((of, i) => timesLine(of.own(), 1 / sizes[i]));
  const [[x0, x1], [y0, y1]] = [a, b].map(({ range: r }, i) => r.map((end) => end / sizes[i]));
  const ends: Range = [range[0] / size, range[1] / size];
  const { line: out, value } = lines.joint(ends, [x, y], (p, q) => p * q);
  const plane = (p: number, q: number): Line =>
    plusLine(plusLine(timesLine(x, q), y, p), numberLine(-p * q));
  for (const [p, q, side] of [
    [x0, y0, 1],
    [x1, y1, 1],
    [x0, y1, -1],
    [x1, y0, -1],
  ])
    lines.atMost(
      plusLine(timesLine(plusLine(plane(p, q), out, -1), side), numberLine(-LITTLE)),
      value,
    );
  return new Amount(lines, { range, own: timesLine(out, size) });
}

/** One over a quantity that has one sign. */
export const inverseOf = (lines: Lines, a: Amount): Amount => powerOf(lines, a, -1);

/** A quantity to a power that is a number. */
export function powerOf(lines: Lines, a: Amount, n: number): Amount {
  if (n === 1) return a;
  if (n === 0) return numberOf(lines, 1);
  if (n < 0 && !a.sign) throw new NotWritten('a divisor can be zero');
  if (a.isNumber) return numberOf(lines, a.range[0] ** n);
  if (!a.isLog) return madeOf(lines, lines.functionOf(a.ofLine(), powerBy(n)));
  const { sign } = a;
  if (sign < 0 && !Number.isInteger(n)) throw new NotWritten('the base of a power is below zero');
  const range: Range = sign < 0 && n % 2 ? [-Infinity, 0] : [0, Infinity];
  return new Amount(lines, { range, ln: timesLine(a.ln(), n) });
}

export function absOf(lines: Lines, a: Amount): Amount {
  if (a.range[0] >= 0) return a;
  if (a.range[1] <= 0) return a.times(-1);
  const size = sizeOf(a);
  const own = timesLine(lines.curve('abs', timesLine(a.own(), 1 / size)), size);
  return new Amount(lines, { range: [0, size], own });
}

/** The natural logarithm. */
export function lnOf(lines: Lines, a: Amount): Amount {
  if (a.range[1] <= 0) throw new NotWritten('an expression has no number');
  if (a.isNumber) return numberOf(lines, Math.log(a.range[0]));
  return a.isLog
    ? new Amount(lines, { range: ANY, own: a.ln() })
    : madeOf(lines, lines.functionOf(a.ofLine(), LN));
}

export function expOf(lines: Lines, a: Amount): Amount {
  if (a.isNumber) return numberOf(lines, Math.exp(a.range[0]));
  return a.isStraight
    ? new Amount(lines, { range: [0, Infinity], ln: a.own() })
    : madeOf(lines, lines.functionOf(a.ofLine(), EXP));
}

export const atanOf = (lines: Lines, a: Amount): Amount =>
  a.isNumber
    ? numberOf(lines, Math.atan(a.range[0]))
    : madeOf(lines, lines.functionOf(a.ofLine(), ATAN));

/** The largest of some quantities, or the smallest one with `way` -1. */
export function mostOf(lines: Lines, all: readonly Amount[], way: 1 | -1): Amount {
  const of = way > 0 ? all : all.map((a) => a.times(-1));
  const least = Math.max(...of.map(({ range }) => range[0]));
  const most = Math.max(...of.map(({ range }) => range[1]));
  // One that is always below another one is never the largest.
  const can = of.filter(({ range }) => range[1] >= least);
  const [first] = can;
  if (can.length === 1) return first.times(way);
  if (least === most) return numberOf(lines, way * most);
  const isLn = can.every(({ sign, isStraight }) => sign > 0 && !isStraight);
  const parts = can.map((a) => (isLn ? a.ln() : a.own()));
  const ends: Range = isLn ? rangeOfLn([least, most]) : [least, most];
  const size = isLn ? 1 : Math.max(...ends.map(Math.abs));
  const own = parts.map((part) => timesLine(part, 1 / size));
  const { line: out, value } = lines.joint([ends[0] / size, ends[1] / size], own, Math.max);
  for (const part of own) lines.atMost(plusLine(part, out, -1), value);
  // It is not above the largest lower end by more than all of them together are above it.
  const over = parts
    .map((part) => {
      const [low] = lines.rangeOf(part);
      return plusLine(part, numberLine(-Math.min(low, ends[0])));
    })
    .reduce((a, b) => plusLine(a, b), numberLine(ends[0]));
  lines.atMost(plusLine(out, timesLine(over, 1 / size), -1), value);
  const line = timesLine(out, size);
  return new Amount(lines, {
    range: [least, most],
    ...(isLn ? { ln: line } : { own: line }),
  }).times(way);
}
