// A quantity over a stretch of a searched value: the range of the quantity, and the range of its slope
// against the searched value. The chain rule carries both through an expression. Where the slope of a
// relation has one sign over a stretch, the relation only rises or only falls there. Pure; zero DOM.
//
// Each result is widened by its rounding, so a range holds every value that the engine can calculate
// in the stretch. A stretch with no width gives the values and the slopes at one point.

import { CONSTANTS } from '../constants';
import { parse, scalarFunction, scalarOperator, type ExprNode } from '../expr';
import { printExpr } from '../expr/print';

export type Range = readonly [number, number];

/** The range of a slope along each of some values, one pair of ends after another. A list that ends early has a
 *  slope of zero along the rest. */
export type Slopes = readonly number[];

/** A quantity over ranges of several values at once: its range, and that of its slope along each of them. */
export interface Tilted {
  readonly value: Range;
  readonly slope: Slopes;
}

/** A quantity over a stretch of one value. */
export interface Span extends Tilted {
  readonly slope: Range;
}

/** Why an expression has no span. */
export type SpanReason =
  /** `form` can jump where what it reads moves: a condition, a comparison or a rounding. */
  | { readonly kind: 'jump'; readonly form: string; readonly expr: string }
  /** `form` has no rule for its slope where what it reads moves. */
  | { readonly kind: 'no-rule'; readonly form: string; readonly expr: string }
  /** `expr` reaches zero, or a sign for which the expression that reads it has no value. */
  | { readonly kind: 'sign'; readonly expr: string; readonly values: Range }
  /** Nothing gives `name` a value. */
  | { readonly kind: 'unknown-name'; readonly name: string };

/** Thrown where a span can't be formed, with the reason. */
export class NoSpan<R = SpanReason> extends Error {
  constructor(readonly reason: R) {
    super('no span');
  }
}

const refuse = (reason: SpanReason): never => {
  throw new NoSpan(reason);
};

const ZERO: Range = [0, 0];
export const pointSpan = (x: number): Span => ({ value: [x, x], slope: ZERO });

/** Whether a quantity is one number over the whole stretch. */
export const isPoint = ({ value, slope }: Tilted): boolean =>
  value[0] === value[1] && slope.every((x) => x === 0);

/** How much an end of a result is widened for the rounding of one operation, relative to the largest term
 *  that gives this end. */
const ROUNDING = 4 * Number.EPSILON;

function widened(lo: number, hi: number, ofLo = Math.abs(lo), ofHi = Math.abs(hi)): Range {
  const [low, high] = [lo - ROUNDING * ofLo, hi + ROUNDING * ofHi];
  // The logarithm of a current of zero is minus infinity, also as the largest value of a range.
  return [low === low ? low : lo, high === high ? high : hi];
}

const sizeOf = (r: Range): number => Math.max(Math.abs(r[0]), Math.abs(r[1]));

/** The least range that holds all of `ranges`. */
export const hull = (...ranges: readonly Range[]): Range => [
  Math.min(...ranges.map((r) => r[0])),
  Math.max(...ranges.map((r) => r[1])),
];

/** The least and the greatest of `values`. */
export function rangeOf(values: ArrayLike<number>): Range {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    lo = Math.min(lo, values[i]);
    hi = Math.max(hi, values[i]);
  }
  return [lo, hi];
}

export const plus = (a: Range, b: Range): Range =>
  widened(
    a[0] + b[0],
    a[1] + b[1],
    Math.abs(a[0]) + Math.abs(b[0]),
    Math.abs(a[1]) + Math.abs(b[1]),
  );

export const times = (a: Range, b: Range): Range => {
  if (a[0] === 0 && a[1] === 0) return ZERO;
  if (b[0] === 0 && b[1] === 0) return ZERO;
  // A slope that nothing bounds is infinite, and zero times it is zero.
  const of = (x: number, y: number): number => (x === 0 || y === 0 ? 0 : x * y);
  return widened(...rangeOf([of(a[0], b[0]), of(a[0], b[1]), of(a[1], b[0]), of(a[1], b[1])]));
};

/** Two lists of slopes, pair by pair. */
function joined(a: Slopes, b: Slopes, of: (a: Range, b: Range) => Range): Slopes {
  if (a.length === 2 && b.length === 2) return of(a as Range, b as Range);
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 2)
    out.push(...of([a[i] ?? 0, a[i + 1] ?? 0], [b[i] ?? 0, b[i + 1] ?? 0]));
  return out;
}
const added = (a: Slopes, b: Slopes): Slopes => joined(a, b, plus);

/** Each slope of a list times the same range. */
function multiplied(a: Slopes, by: Range): Slopes {
  if (a.length === 2) return times(a as Range, by);
  const out: number[] = [];
  for (let i = 0; i < a.length; i += 2) out.push(...times([a[i], a[i + 1]], by));
  return out;
}

const opposite = ([lo, hi]: Range): Range => [-hi, -lo];
const negated = (a: Slopes): Slopes => a.map((_, i) => -a[i ^ 1]);

/** The reciprocal of a range with one sign. */
export const reciprocal = ([lo, hi]: Range): Range => widened(1 / hi, 1 / lo);

/** Whether a range has one sign, and is not zero anywhere. */
export const hasOneSign = ([lo, hi]: Range): boolean => lo > 0 || hi < 0;

/** A quantity of the form of its parts: what has slopes along one value gives a span again. */
const made = <T extends Tilted>(value: Range, slope: Slopes): T => ({ value, slope }) as T;

export const minus = <T extends Tilted>({ value, slope }: T): T =>
  made(opposite(value), negated(slope));

export const sum = <T extends Tilted>(a: T, b: T): T =>
  made(plus(a.value, b.value), added(a.slope, b.slope));

export const product = <T extends Tilted>(a: T, b: T): T =>
  made(times(a.value, b.value), added(multiplied(a.slope, b.value), multiplied(b.slope, a.value)));

/** One over `a`, whose value has one sign. */
const inverse = <T extends Tilted>(a: T): T => {
  const value = reciprocal(a.value);
  return made(value, negated(multiplied(a.slope, times(value, value))));
};

/** `a / b`, or undefined where `b` reaches zero. */
export const quotient = <T extends Tilted>(a: T, b: T): T | undefined =>
  hasOneSign(b.value) ? product(a, inverse(b)) : undefined;

/** A function that only rises or only falls over the value of `a`, with its derivative, which does
 *  too. */
function through<T extends Tilted>(
  a: T,
  f: (x: number) => number,
  slope: (x: number) => number,
): T {
  const [lo, hi] = rangeOf(a.value.map(f));
  return made(widened(lo, hi), multiplied(a.slope, rangeOf(a.value.map(slope))));
}

type Rule = <T extends Tilted>(a: T) => T | undefined;
const positive =
  (f: (x: number) => number, slope: (x: number) => number): Rule =>
  (a) =>
    a.value[0] > 0 ? through(a, f, slope) : undefined;

/** The absolute value. At zero, its slope is both the slope of `a` and the opposite. */
export const magnitude = <T extends Tilted>(a: T): T =>
  a.value[0] >= 0
    ? a
    : a.value[1] <= 0
      ? minus(a)
      : made([0, sizeOf(a.value)], joined(a.slope, negated(a.slope), hull));

const root = positive(Math.sqrt, (x) => 0.5 / Math.sqrt(x));

const DEGREES = 180 / Math.PI;
/** The rule of each function of one value. It gives nothing where the function has no value. */
const RULES: Readonly<Record<string, Rule>> = {
  sqrt: root,
  ln: positive(Math.log, (x) => 1 / x),
  log10: positive(Math.log10, (x) => 1 / (x * Math.LN10)),
  exp: (a) => through(a, Math.exp, Math.exp),
  deg: (a) =>
    through(
      a,
      (x) => x * DEGREES,
      () => DEGREES,
    ),
  // The derivative of the arctangent is largest at zero, so a range on both sides of zero reaches it.
  atan: (a) => {
    const at = through(a, Math.atan, (x) => 1 / (1 + x * x));
    return hasOneSign(a.value)
      ? at
      : { ...at, slope: multiplied(a.slope, [1 / (1 + sizeOf(a.value) ** 2), 1]) };
  },
  abs: magnitude,
  dB: (a) => {
    return positive(
      (x) => 20 * Math.log10(x),
      (x) => 20 / (x * Math.LN10),
    )(magnitude(a));
  },
};
const squared = <T extends Tilted>(a: T): T => {
  const size = magnitude(a);
  return through(
    size,
    (x) => x * x,
    (x) => 2 * x,
  );
};
const scaled = <T extends Tilted>(a: T, k: number): T => product(a, pointSpan(k) as Tilted as T);

/** The rule of each function of the device formulas (device/). It gives nothing where the function has no value. */
const DEVICE_RULES: Readonly<
  Record<string, <T extends Tilted>(args: readonly T[]) => T | undefined>
> = {
  pelgrom_vos: ([avt, abeta, W, L, gm_id]) => {
    const beta = quotient(abeta, gm_id);
    return beta && root(overArea(scaled(sum(squared(avt), squared(beta)), 2), W, L));
  },
  pelgrom_irel: ([avt, abeta, W, L, gm_id]) =>
    root(overArea(sum(squared(product(gm_id, avt)), squared(abeta)), W, L)),
  // Only the noise and the corner of a transistor move with its operating point as a rule.
  noise_rms: ([white, corner, from, to, slope]) => {
    if (!(corner.value[0] > 0)) return refuse({ kind: 'sign', expr: 'fc', values: corner.value });
    const [f0, f1, ef] = [from, to, slope].map(({ value }) => value[0]);
    // The integral of 1/f^ef over the band.
    const span = Math.log(f1 / f0);
    const z = (1 - ef) * span;
    const band = f0 ** (1 - ef) * span * (z === 0 ? 1 : Math.expm1(z) / z);
    const flicker = through(
      corner,
      (x) => band * x ** ef,
      (x) => band * ef * x ** (ef - 1),
    );
    return root(product(white, sum(flicker, pointSpan(f1 - f0) as Tilted as typeof white)));
  },
};
/** A sum of squares over the area of the two transistors of a pair. */
const overArea = <T extends Tilted>(of: T, W: T, L: T): T => {
  const by = quotient(of, scaled(product(W, L), 2));
  return by ?? refuse({ kind: 'sign', expr: 'W*L', values: product(W, L).value });
};

const JUMPS: ReadonlySet<string> = new Set([
  'sign',
  'not',
  'and',
  'or',
  '==',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
]);

const YES = pointSpan(1);
const NO = pointSpan(0);

/** What `form` gives for ranges that decide it, or undefined where they don't. */
function decided(form: string, args: readonly Tilted[]): Span | undefined {
  const as = (is: boolean): Span => (is ? YES : NO);
  const [[a0, a1], [b0, b1] = [NaN, NaN]] = args.map(({ value }) => value);
  const isTrue = ([lo, hi]: Range): boolean => lo > 0 || hi < 0;
  const isFalse = ([lo, hi]: Range): boolean => lo === 0 && hi === 0;
  const all = args.map(({ value }) => value);
  switch (form) {
    case '<':
    case '>=':
      return a1 < b0 ? as(form === '<') : a0 >= b1 ? as(form !== '<') : undefined;
    case '>':
    case '<=':
      return a0 > b1 ? as(form === '>') : a1 <= b0 ? as(form !== '>') : undefined;
    case '==':
    case '!=':
      return a1 < b0 || a0 > b1 ? as(form === '!=') : undefined;
    case 'sign':
      return a0 > 0 ? YES : a1 < 0 ? pointSpan(-1) : undefined;
    case 'not':
      return isTrue([a0, a1]) ? NO : isFalse([a0, a1]) ? YES : undefined;
    case 'and':
      return all.some(isFalse) ? NO : all.every(isTrue) ? YES : undefined;
    case 'or':
      return all.some(isTrue) ? YES : all.every(isFalse) ? NO : undefined;
    default:
      return undefined;
  }
}

/** What can jump between two values where one of `on` moves. Nothing bounds its slope along what moves them. */
function jumping<T extends Tilted>(value: Range, on: readonly Tilted[]): T {
  const moved = on.map(({ slope }) => slope).reduce((a, b) => joined(a, b, hull));
  return made(value, multiplied(moved, [-Infinity, Infinity]));
}

const isKnown = (rec: object, key: string): boolean => Object.hasOwn(rec, key);

/** The name of the function that a call calls. */
const calledIn = ({ callee }: Extract<ExprNode, { type: 'CallExpression' }>): string =>
  callee.type === 'Identifier' ? callee.name : printExpr(callee);

/** The value of an expression whose names are all one number: what the engine calculates. */
function atPoint(n: ExprNode, args: readonly Tilted[]): Span | undefined {
  if (!args.every(isPoint)) return undefined;
  const [x, y] = args.map((a) => a.value[0]);
  switch (n.type) {
    case 'UnaryExpression':
      return pointSpan(n.operator === '-' ? -x : n.operator === '+' ? x : Number(!x));
    case 'BinaryExpression': {
      const f = scalarOperator(n.operator);
      return f && pointSpan(f(x, y));
    }
    case 'CallExpression': {
      const f = scalarFunction(calledIn(n));
      return f && pointSpan(f(...args.map((a) => a.value[0])));
    }
    default:
      return undefined;
  }
}

/** The span of an expression, with each name it reads given by `read`. A name that `read` does not give
 *  is a constant of the engine. Throws NoSpan where there is none. With `withJumps`, an expression that can jump has a
 *  span too, and nothing bounds its slope. */
export function spanOf<T extends Tilted = Span>(
  n: ExprNode,
  read: (name: string) => T | undefined,
  withJumps = false,
): T {
  const of = (part: ExprNode): T => spanOf(part, read, withJumps);
  /** One number has no slope along any value. */
  const point = (x: Span): T => x as Tilted as T;
  const sign = (part: ExprNode, a: Tilted): never =>
    refuse({ kind: 'sign', expr: printExpr(part), values: a.value });
  const noRule = (form: string, args: readonly Tilted[] = []): T => {
    if (!withJumps || !JUMPS.has(form))
      return refuse({ kind: JUMPS.has(form) ? 'jump' : 'no-rule', form, expr: printExpr(n) });
    const at = decided(form, args);
    return at ? point(at) : jumping(form === 'sign' ? [-1, 1] : [0, 1], args);
  };
  switch (n.type) {
    case 'Literal':
      return point(pointSpan(Number(n.value)));
    case 'Identifier': {
      const known = read(n.name);
      if (known) return known;
      return isKnown(CONSTANTS, n.name)
        ? point(pointSpan(CONSTANTS[n.name]))
        : refuse({ kind: 'unknown-name', name: n.name });
    }
    case 'ConditionalExpression': {
      const test = of(n.test);
      if (isPoint(test)) return of(test.value[0] ? n.consequent : n.alternate);
      if (!withJumps) return refuse({ kind: 'jump', form: 'condition', expr: printExpr(n) });
      if (hasOneSign(test.value)) return of(n.consequent);
      const [a, b] = [of(n.consequent), of(n.alternate)];
      const jump = jumping<T>(ZERO, [test]);
      return made(
        hull(a.value, b.value),
        [b, jump].map(({ slope }) => slope).reduce((x, y) => joined(x, y, hull), a.slope),
      );
    }
    case 'UnaryExpression': {
      const a = of(n.argument);
      const known = atPoint(n, [a]);
      if (known) return point(known);
      return n.operator === '-' ? minus(a) : n.operator === '+' ? a : noRule('not', [a]);
    }
    case 'BinaryExpression': {
      const [a, b] = [of(n.left), of(n.right)];
      const known = atPoint(n, [a, b]);
      if (known) return point(known);
      switch (n.operator) {
        case '+':
          return sum(a, b);
        case '-':
          return sum(a, minus(b));
        case '*':
          return product(a, b);
        case '/':
          return quotient(a, b) ?? sign(n.right, b);
        case '^': {
          if (!isPoint(b)) {
            const ln = RULES.ln(a);
            return ln ? RULES.exp(product(b, ln))! : sign(n.left, a);
          }
          const k = b.value[0];
          const slope = (x: number): number => k * x ** (k - 1);
          // An even or an odd whole power has a value and a slope on both sides of zero.
          if (Number.isInteger(k) && k >= 1 && a.value[0] <= 0) {
            const ends = through(a, (x) => x ** k, slope);
            return hasOneSign(a.value) || k === 1
              ? ends
              : made(
                  hull(ends.value, ZERO),
                  multiplied(a.slope, hull(rangeOf(a.value.map(slope)), ZERO)),
                );
          }
          return a.value[0] > 0 ? through(a, (x) => x ** k, slope) : sign(n.left, a);
        }
        default:
          return noRule(n.operator, [a, b]);
      }
    }
    case 'CallExpression': {
      const args = n.arguments.map(of);
      const known = atPoint(n, args);
      if (known) return point(known);
      const f = calledIn(n);
      if (f === 'min' || f === 'max') {
        const pick = f === 'min' ? Math.min : Math.max;
        const value: Range = [
          pick(...args.map((a) => a.value[0])),
          pick(...args.map((a) => a.value[1])),
        ];
        // An argument that is never the least, or the greatest, gives no slope.
        const taken = args.filter((a) =>
          f === 'min' ? a.value[0] <= value[1] : a.value[1] >= value[0],
        );
        return made(
          value,
          taken.map((a) => a.slope).reduce((a, b) => joined(a, b, hull)),
        );
      }
      if (f === 'par') {
        const parts = args.map((a, i) =>
          hasOneSign(a.value) ? inverse(a) : sign(n.arguments[i], a),
        );
        const whole = parts.reduce(sum);
        return hasOneSign(whole.value) ? inverse(whole) : sign(n, whole);
      }
      const rule = isKnown(RULES, f) && args.length === 1 ? RULES[f] : undefined;
      if (rule) return rule(args[0]) ?? sign(n.arguments[0], args[0]);
      // The band of a noise and the slope of its flicker part have to be numbers.
      if (!isKnown(DEVICE_RULES, f) || (f === 'noise_rms' && !args.slice(2).every(isPoint)))
        return noRule(f, args);
      const last = args.length - 1;
      return DEVICE_RULES[f](args) ?? sign(n.arguments[last], args[last]);
    }
  }
}

/** spanOf an expression as it is written. */
export const spanOfText = <T extends Tilted = Span>(
  src: string,
  read: (name: string) => T | undefined,
): T => spanOf(parse(src), read);
