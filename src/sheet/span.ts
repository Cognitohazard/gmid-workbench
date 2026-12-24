// A quantity over a stretch of a searched value: the range of the quantity, and the range of its slope
// against the searched value. The chain rule carries both through an expression. Where the slope of a
// relation has one sign over a stretch, the relation only rises or only falls there. Pure; zero DOM.
//
// Each result is widened by its rounding, so a range holds every value that the engine can calculate
// in the stretch. A stretch with no width gives the values and the slopes at one point.

import { CONSTANTS } from '../constants';
import { parse, scalarFunction, type ExprNode } from '../expr';
import { printExpr } from '../expr/print';

export type Range = readonly [number, number];

export interface Span {
  readonly value: Range;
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
export const isPoint = ({ value, slope }: Span): boolean =>
  value[0] === value[1] && slope[0] === 0 && slope[1] === 0;

/** How much a result is widened for the rounding of one operation, relative to its largest term. */
const ROUNDING = 4 * Number.EPSILON;

const widened = (lo: number, hi: number, size: number): Range => [
  lo - ROUNDING * size,
  hi + ROUNDING * size,
];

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
  widened(a[0] + b[0], a[1] + b[1], sizeOf(a) + sizeOf(b));

export const times = (a: Range, b: Range): Range => {
  if (a[0] === 0 && a[1] === 0) return ZERO;
  if (b[0] === 0 && b[1] === 0) return ZERO;
  const [lo, hi] = rangeOf([a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]]);
  return widened(lo, hi, Math.max(Math.abs(lo), Math.abs(hi)));
};

const opposite = ([lo, hi]: Range): Range => [-hi, -lo];

/** The reciprocal of a range with one sign. */
export const reciprocal = ([lo, hi]: Range): Range =>
  widened(1 / hi, 1 / lo, sizeOf([lo, hi]) ** -1);

/** Whether a range has one sign, and is not zero anywhere. */
export const hasOneSign = ([lo, hi]: Range): boolean => lo > 0 || hi < 0;

export const minus = ({ value, slope }: Span): Span => ({
  value: opposite(value),
  slope: opposite(slope),
});

export const sum = (a: Span, b: Span): Span => ({
  value: plus(a.value, b.value),
  slope: plus(a.slope, b.slope),
});

export const product = (a: Span, b: Span): Span => ({
  value: times(a.value, b.value),
  slope: plus(times(a.slope, b.value), times(a.value, b.slope)),
});

/** One over `a`, whose value has one sign. */
const inverse = (a: Span): Span => {
  const value = reciprocal(a.value);
  return { value, slope: opposite(times(a.slope, times(value, value))) };
};

/** `a / b`, or undefined where `b` reaches zero. */
export const quotient = (a: Span, b: Span): Span | undefined =>
  hasOneSign(b.value) ? product(a, inverse(b)) : undefined;

/** A function that only rises or only falls over the value of `a`, with its derivative, which does
 *  too. */
function through(a: Span, f: (x: number) => number, slope: (x: number) => number): Span {
  const [lo, hi] = rangeOf(a.value.map(f));
  return {
    value: widened(lo, hi, sizeOf([lo, hi])),
    slope: times(a.slope, rangeOf(a.value.map(slope))),
  };
}

type Rule = (a: Span) => Span | undefined;
const positive =
  (f: (x: number) => number, slope: (x: number) => number): Rule =>
  (a) =>
    a.value[0] > 0 ? through(a, f, slope) : undefined;

/** The absolute value. At zero, its slope is both the slope of `a` and the opposite. */
const magnitude: Rule = (a) =>
  a.value[0] >= 0
    ? a
    : a.value[1] <= 0
      ? minus(a)
      : { value: [0, sizeOf(a.value)], slope: hull(a.slope, opposite(a.slope)) };

const DEGREES = 180 / Math.PI;
/** The rule of each function of one value. It gives nothing where the function has no value. */
const RULES: Readonly<Record<string, Rule>> = {
  sqrt: positive(Math.sqrt, (x) => 0.5 / Math.sqrt(x)),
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
      : { ...at, slope: times(a.slope, [1 / (1 + sizeOf(a.value) ** 2), 1]) };
  },
  abs: magnitude,
  dB: (a) => {
    const size = magnitude(a) as Span;
    return positive(
      (x) => 20 * Math.log10(x),
      (x) => 20 / (x * Math.LN10),
    )(size);
  },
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

const isKnown = (rec: object, key: string): boolean => Object.hasOwn(rec, key);

/** The name of the function that a call calls. */
const calledIn = ({ callee }: Extract<ExprNode, { type: 'CallExpression' }>): string =>
  callee.type === 'Identifier' ? callee.name : printExpr(callee);

/** The value of an expression whose names are all one number: what the engine calculates. */
function atPoint(n: ExprNode, args: readonly Span[]): Span | undefined {
  if (!args.every(isPoint)) return undefined;
  const [x, y] = args.map((a) => a.value[0]);
  switch (n.type) {
    case 'UnaryExpression':
      return pointSpan(n.operator === '-' ? -x : n.operator === '+' ? x : Number(!x));
    case 'BinaryExpression':
      return pointSpan(BINARY[n.operator](x, y));
    case 'CallExpression': {
      const f = scalarFunction(calledIn(n));
      return f && pointSpan(f(...args.map((a) => a.value[0])));
    }
    default:
      return undefined;
  }
}

const BINARY: Readonly<Record<string, (x: number, y: number) => number>> = {
  '+': (x, y) => x + y,
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => x / y,
  '^': (x, y) => x ** y,
  '>': (x, y) => Number(x > y),
  '<': (x, y) => Number(x < y),
  '>=': (x, y) => Number(x >= y),
  '<=': (x, y) => Number(x <= y),
  '==': (x, y) => Number(x === y),
  '!=': (x, y) => Number(x !== y),
  and: (x, y) => Number(!!x && !!y),
  or: (x, y) => Number(!!x || !!y),
};

/** The span of an expression, with each name it reads given by `read`. A name that `read` does not give
 *  is a constant of the engine. Throws NoSpan where there is none. */
export function spanOf(n: ExprNode, read: (name: string) => Span | undefined): Span {
  const of = (part: ExprNode): Span => spanOf(part, read);
  const sign = (part: ExprNode, a: Span): never =>
    refuse({ kind: 'sign', expr: printExpr(part), values: a.value });
  const noRule = (form: string): never =>
    refuse({ kind: JUMPS.has(form) ? 'jump' : 'no-rule', form, expr: printExpr(n) });
  switch (n.type) {
    case 'Literal':
      return pointSpan(Number(n.value));
    case 'Identifier': {
      const known = read(n.name);
      if (known) return known;
      return isKnown(CONSTANTS, n.name)
        ? pointSpan(CONSTANTS[n.name])
        : refuse({ kind: 'unknown-name', name: n.name });
    }
    case 'ConditionalExpression': {
      const test = of(n.test);
      return isPoint(test)
        ? of(test.value[0] ? n.consequent : n.alternate)
        : refuse({ kind: 'jump', form: 'condition', expr: printExpr(n) });
    }
    case 'UnaryExpression': {
      const a = of(n.argument);
      return (
        atPoint(n, [a]) ??
        (n.operator === '-' ? minus(a) : n.operator === '+' ? a : noRule(n.operator))
      );
    }
    case 'BinaryExpression': {
      const [a, b] = [of(n.left), of(n.right)];
      const known = atPoint(n, [a, b]);
      if (known) return known;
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
          if (!isPoint(b)) return noRule('^');
          const k = b.value[0];
          const slope = (x: number): number => k * x ** (k - 1);
          // An even or an odd whole power has a value and a slope on both sides of zero.
          if (Number.isInteger(k) && k >= 1 && a.value[0] <= 0) {
            const ends = through(a, (x) => x ** k, slope);
            return hasOneSign(a.value) || k === 1
              ? ends
              : {
                  value: hull(ends.value, ZERO),
                  slope: times(a.slope, hull(rangeOf(a.value.map(slope)), ZERO)),
                };
          }
          return a.value[0] > 0 ? through(a, (x) => x ** k, slope) : sign(n.left, a);
        }
        default:
          return noRule(n.operator);
      }
    }
    case 'CallExpression': {
      const args = n.arguments.map(of);
      const known = atPoint(n, args);
      if (known) return known;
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
        return { value, slope: hull(...taken.map((a) => a.slope)) };
      }
      if (f === 'par') {
        const parts = args.map((a, i) =>
          hasOneSign(a.value) ? inverse(a) : sign(n.arguments[i], a),
        );
        const whole = parts.reduce(sum);
        return hasOneSign(whole.value) ? inverse(whole) : sign(n, whole);
      }
      const rule = isKnown(RULES, f) && args.length === 1 ? RULES[f] : undefined;
      return rule ? (rule(args[0]) ?? sign(n.arguments[0], args[0])) : noRule(f);
    }
  }
}

/** spanOf an expression as it is written. */
export const spanOfText = (src: string, read: (name: string) => Span | undefined): Span =>
  spanOf(parse(src), read);
