// Which way an expression moves as one unknown rises across a range: rising, falling, constant,
// or not shown. Pure and DOM-free.
//
// "Not shown" means only that the rules below do not establish a direction. It is never evidence
// that the expression is not monotonic, and a caller must not treat it as such.
//
// The rules work from the direction of each name the expression reads and from the value of each
// sub-expression at the two ends of the range. A sign is taken from those two end values, and only
// for a sub-expression already shown to move one way (or to stay constant): such a value that has
// the same strict sign at both ends keeps it everywhere between. No other source of sign is used.

import { parse, scalarFunction, type ExprNode } from '../expr';
import { CONSTANTS } from '../constants';

/** How a shown quantity moves as the unknown rises. */
export type Way = 'rising' | 'falling' | 'constant';

/** A direction that was established. `strict` means the quantity never stays level across the
 *  range (always false for `constant`). */
export interface Shown {
  readonly shown: true;
  readonly way: Way;
  readonly strict: boolean;
}

/** Why an expression's direction was not established, with what a sentence about it needs. */
export type ExpressionReason =
  /** A name the expression reads has no direction given for it. */
  | { readonly kind: 'unknown-name'; readonly name: string }
  /** Two parts of a sum, difference, min, max, par or product move the whole opposite ways. Each
   *  part is given with its own direction, which for a part subtracted, or for a factor of a
   *  negative product, is not the way it moves the whole. */
  | {
      readonly kind: 'opposed';
      readonly form: 'sum' | 'difference' | 'product' | 'quotient' | 'min' | 'max' | 'par';
      readonly expr: string;
      readonly parts: readonly [
        { readonly expr: string; readonly way: Way },
        { readonly expr: string; readonly way: Way },
      ];
    }
  /** The rule for `form` needs the sign of `expr`, and its end values do not give one (they
   *  differ in sign, or one is zero). */
  | {
      readonly kind: 'sign';
      readonly form: 'product' | 'quotient' | 'power' | 'abs' | 'par';
      readonly expr: string;
      readonly values: readonly [number, number];
    }
  /** A form with no rule that reads a moving value: a function other than those covered, a
   *  conditional, a comparison or logical operator, or a power whose exponent moves. */
  | { readonly kind: 'no-rule'; readonly form: string; readonly expr: string }
  /** A sub-expression is not a finite number at an end of the range. */
  | {
      readonly kind: 'not-finite';
      readonly expr: string;
      readonly values: readonly [number, number];
    };

/** A direction that was not established, and the first reason found. The reason type is open so
 *  that a caller can carry its own reasons (a device, a table) through an expression. */
export interface NotShown<R = ExpressionReason> {
  readonly shown: false;
  readonly reason: R;
}

export type Direction<R = ExpressionReason> = Shown | NotShown<R>;

export const CONSTANT: Shown = Object.freeze({ shown: true, way: 'constant', strict: false });

export const shownWay = (way: Way, strict: boolean): Shown =>
  way === 'constant' ? CONSTANT : { shown: true, way, strict };

const notShown = <R>(reason: R): NotShown<R> => ({ shown: false, reason });

/** The opposite way. */
export const reversed = (d: Shown): Shown =>
  d.way === 'constant' ? d : shownWay(d.way === 'rising' ? 'falling' : 'rising', d.strict);

/**
 * The direction of a sum of parts that each move the given way, or undefined where two of them
 * move opposite ways. A sum is strict where any moving part is.
 */
export function commonWay(parts: readonly Shown[]): Shown | undefined {
  let way: Way = 'constant';
  let strict = false;
  for (const p of parts) {
    if (p.way === 'constant') continue;
    if (way !== 'constant' && p.way !== way) return undefined;
    way = p.way;
    strict ||= p.strict;
  }
  return shownWay(way, strict);
}

/** The direction of `d` scaled by a factor of strict sign `sign` (+1 or -1). */
const scaled = (d: Shown, sign: number): Shown => (sign > 0 ? d : reversed(d));

/** The strict sign shared by both end values, or 0 where they give none. */
const endSign = (v: readonly [number, number]): number =>
  v[0] > 0 && v[1] > 0 ? 1 : v[0] < 0 && v[1] < 0 ? -1 : 0;

// --- printing a sub-expression for a reason ------------------------------------------------------

const PRECEDENCE: Readonly<Record<string, number>> = {
  '||': 1,
  '&&': 2,
  '==': 6,
  '!=': 6,
  '<': 7,
  '>': 7,
  '<=': 7,
  '>=': 7,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '^': 11,
};
/** A sign binds looser than a power and tighter than a product: `-a ^ 2` is -(a ^ 2). */
const SIGN = 10.5;

/** `n` written back as source, with only the parentheses its structure needs. */
export function printExpr(n: ExprNode): string {
  const wrap = (child: ExprNode, min: number): string => {
    const s = printExpr(child);
    const p = child.type === 'BinaryExpression' ? (PRECEDENCE[child.operator] ?? 0) : 99;
    return p < min || child.type === 'ConditionalExpression' ? `(${s})` : s;
  };
  switch (n.type) {
    case 'Literal':
      return n.raw;
    case 'Identifier':
      return n.name;
    case 'UnaryExpression':
      return `${n.operator}${wrap(n.argument, SIGN)}`;
    case 'BinaryExpression': {
      const p = PRECEDENCE[n.operator] ?? 0;
      // A power groups from the right (2 ^ 3 ^ 2 is 512) and every other operator from the left, so
      // the operand on the other side needs parentheses at equal precedence. A sign in front of the
      // base of a power would apply to the whole power.
      if (n.operator !== '^') return `${wrap(n.left, p)} ${n.operator} ${wrap(n.right, p + 1)}`;
      const base =
        n.left.type === 'UnaryExpression' ? `(${printExpr(n.left)})` : wrap(n.left, p + 1);
      return `${base} ^ ${wrap(n.right, p)}`;
    }
    case 'CallExpression':
      return `${printExpr(n.callee)}(${n.arguments.map(printExpr).join(', ')})`;
    case 'ConditionalExpression':
      return `${wrap(n.test, 2)} ? ${printExpr(n.consequent)} : ${printExpr(n.alternate)}`;
  }
}

// --- the rules -----------------------------------------------------------------------------------

/** What the rules know about one sub-expression: its direction and its value at both ends. */
interface Known<R> {
  readonly dir: Direction<R | ExpressionReason>;
  readonly ends: readonly [number, number];
}

/** The direction of each name an expression reads, and its value at the two ends of the range. */
export interface NameMotion<R = never> {
  readonly dir: Direction<R>;
  readonly ends: readonly [number, number];
}

const UNARY_SAME = new Set(['sqrt', 'log', 'log10', 'exp', 'atan']);

/**
 * The direction of `expr` as the unknown rises across a range, from the direction and end values
 * of every name it reads (`names`). Names the engine knows as constants (`CONSTANTS`) are
 * constant; any other name missing from `names` makes the result not shown.
 *
 * | form                               | direction                                                     |
 * | ---------------------------------- | ------------------------------------------------------------- |
 * | number, constant name              | constant                                                      |
 * | a + b, a - b                       | the common direction of a and b (b reversed for minus)        |
 * | a * b                              | each factor's direction, reversed where the other is negative |
 * | a / b                              | as a * (1/b); b must keep one sign                            |
 * | a ^ k, k constant                  | a's direction, reversed for negative k; a must be positive    |
 * | sqrt, log, log10, exp, atan        | the argument's direction                                      |
 * | abs                                | the argument's, reversed where it is negative                 |
 * | min, max, par                      | the common direction of the arguments (par: all positive)     |
 * | anything else reading a moving one | not shown                                                     |
 *
 * Any form whose parts are all constant is constant.
 */
export function expressionDirection<R = never>(
  expr: string | ExprNode,
  names: Readonly<Record<string, NameMotion<R>>>,
): Direction<R | ExpressionReason> {
  const root = typeof expr === 'string' ? parse(expr) : expr;
  return visit<R>(root, names).dir;
}

function visit<R>(n: ExprNode, names: Readonly<Record<string, NameMotion<R>>>): Known<R> {
  const at = (k: Known<R>, f: (x: number) => number): [number, number] => [
    f(k.ends[0]),
    f(k.ends[1]),
  ];
  const known = (
    dir: Direction<R | ExpressionReason>,
    ends: readonly [number, number],
  ): Known<R> => {
    if (dir.shown && !(Number.isFinite(ends[0]) && Number.isFinite(ends[1])))
      return { dir: notShown({ kind: 'not-finite', expr: printExpr(n), values: ends }), ends };
    // A value the engine computes as equal at both ends (exp of a large negative number, a small
    // term added to a large one) does not move strictly, whatever its parts do.
    if (dir.shown && dir.strict && ends[0] === ends[1])
      return { dir: shownWay(dir.way, false), ends };
    return { dir, ends };
  };
  const noRule = (form: string): Direction<ExpressionReason> =>
    notShown({ kind: 'no-rule', form, expr: printExpr(n) });

  switch (n.type) {
    case 'Literal': {
      const v =
        typeof n.value === 'number' ? n.value : typeof n.value === 'boolean' ? +n.value : NaN;
      return known(CONSTANT, [v, v]);
    }
    case 'Identifier': {
      if (Object.prototype.hasOwnProperty.call(names, n.name)) {
        const m = names[n.name];
        return known(m.dir, m.ends);
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, n.name)) {
        const v = CONSTANTS[n.name];
        return known(CONSTANT, [v, v]);
      }
      return { dir: notShown({ kind: 'unknown-name', name: n.name }), ends: [NaN, NaN] };
    }
    case 'UnaryExpression': {
      const a = visit(n.argument, names);
      if (n.operator === '+') return a;
      if (n.operator === '-')
        return known(
          a.dir.shown ? reversed(a.dir) : a.dir,
          at(a, (x) => -x),
        );
      // '!'
      const ends = at(a, (x) => (x ? 0 : 1));
      return known(allConstant([a]) ?? noRule('logical not'), ends);
    }
    case 'BinaryExpression':
      return binary(n, names, known, noRule);
    case 'CallExpression': {
      const fn = n.callee.type === 'Identifier' ? n.callee.name : '';
      const args = n.arguments.map((a) => visit(a, names));
      const failed = args.find((a) => !a.dir.shown);
      const unary = UNARY_SAME.has(fn) || fn === 'abs' || fn === 'sign';
      if (unary && args.length === 1) {
        const a = args[0];
        const f = scalarFunction(fn)!;
        const ends = at(a, (x) => f(x));
        if (!a.dir.shown) return known(a.dir, ends);
        if (a.dir.way === 'constant') return known(CONSTANT, ends);
        if (UNARY_SAME.has(fn)) return known(a.dir, ends);
        if (fn === 'abs') {
          const s = endSign(a.ends);
          return known(
            s === 0
              ? notShown({
                  kind: 'sign',
                  form: 'abs',
                  expr: printExpr(n.arguments[0]),
                  values: a.ends,
                })
              : scaled(a.dir, s),
            ends,
          );
        }
        return known(noRule(`function ${fn}`), ends);
      }
      if ((fn === 'min' || fn === 'max' || fn === 'par') && args.length >= (fn === 'par' ? 2 : 1)) {
        const pick =
          fn === 'min'
            ? (i: 0 | 1) => Math.min(...args.map((a) => a.ends[i]))
            : fn === 'max'
              ? (i: 0 | 1) => Math.max(...args.map((a) => a.ends[i]))
              : (i: 0 | 1) => 1 / args.reduce((s, a) => s + 1 / a.ends[i], 0);
        const ends: [number, number] = [pick(0), pick(1)];
        if (failed) return known(failed.dir, ends);
        if (fn === 'par') {
          const k = n.arguments.findIndex((_, i) => endSign(args[i].ends) <= 0);
          if (k >= 0 && !allConstant(args))
            return known(
              notShown({
                kind: 'sign',
                form: 'par',
                expr: printExpr(n.arguments[k]),
                values: args[k].ends,
              }),
              ends,
            );
        }
        const dirs = args.map((a) => a.dir as Shown);
        const common = commonWay(dirs);
        if (!common) return known(opposed(fn, n, n.arguments, dirs), ends);
        // par rises strictly in each argument, so it is strict where any argument is. min and max
        // are strict only where every argument is: the smaller of a rising value and a level one
        // can stay level.
        const strict = fn === 'par' ? common.strict : dirs.every((d) => d.strict);
        return known(shownWay(common.way, strict), ends);
      }
      // Any other call: constant where every argument is, else no rule.
      const impl = scalarFunction(fn);
      const value = (i: 0 | 1): number => (impl ? impl(...args.map((a) => a.ends[i])) : NaN);
      const ends: [number, number] = [value(0), value(1)];
      if (failed) return known(failed.dir, ends);
      return known(allConstant(args) ?? noRule(`function ${fn}`), ends);
    }
    case 'ConditionalExpression': {
      const parts = [n.test, n.consequent, n.alternate].map((p) => visit(p, names));
      const failed = parts.find((p) => !p.dir.shown);
      if (failed) return { dir: failed.dir, ends: [NaN, NaN] };
      if (allConstant(parts)) {
        const pickEnd = (i: 0 | 1): number =>
          parts[0].ends[i] ? parts[1].ends[i] : parts[2].ends[i];
        return { dir: CONSTANT, ends: [pickEnd(0), pickEnd(1)] };
      }
      return { dir: noRule('conditional'), ends: [NaN, NaN] };
    }
  }
}

/** CONSTANT where every part is shown constant, else undefined. */
function allConstant<R>(parts: readonly Known<R>[]): Shown | undefined {
  return parts.every((p) => p.dir.shown && p.dir.way === 'constant') ? CONSTANT : undefined;
}

function opposed(
  form: 'sum' | 'difference' | 'product' | 'quotient' | 'min' | 'max' | 'par',
  n: ExprNode,
  parts: readonly ExprNode[],
  dirs: readonly Shown[],
  own: readonly Shown[] = dirs,
): NotShown<ExpressionReason> {
  // Name the first part that moves the whole, and the first that moves it the other way, each with
  // its own direction: a part subtracted, or multiplied by a negative factor, moves the whole
  // against its own way.
  const i = dirs.findIndex((d) => d.way !== 'constant');
  const j = dirs.findIndex((d) => d.way !== 'constant' && d.way !== dirs[i].way);
  return notShown({
    kind: 'opposed',
    form,
    expr: printExpr(n),
    parts: [
      { expr: printExpr(parts[i]), way: own[i].way },
      { expr: printExpr(parts[j]), way: own[j].way },
    ],
  });
}

function binary<R>(
  n: Extract<ExprNode, { type: 'BinaryExpression' }>,
  names: Readonly<Record<string, NameMotion<R>>>,
  known: (dir: Direction<R | ExpressionReason>, ends: readonly [number, number]) => Known<R>,
  noRule: (form: string) => Direction<ExpressionReason>,
): Known<R> {
  const a = visit(n.left, names);
  const b = visit(n.right, names);
  const op = n.operator;
  const f = BINARY[op];
  const ends: [number, number] = f
    ? [f(a.ends[0], b.ends[0]), f(a.ends[1], b.ends[1])]
    : [NaN, NaN];
  if (!a.dir.shown) return known(a.dir, ends);
  if (!b.dir.shown) return known(b.dir, ends);
  const da = a.dir;
  const db = b.dir;
  if (da.way === 'constant' && db.way === 'constant') return known(CONSTANT, ends);

  switch (op) {
    case '+':
    case '-': {
      const parts = [da, op === '-' ? reversed(db) : db];
      const common = commonWay(parts);
      return known(
        common ?? opposed(op === '+' ? 'sum' : 'difference', n, [n.left, n.right], parts, [da, db]),
        ends,
      );
    }
    case '*':
    case '/': {
      // a / b is a * (1/b): 1/b moves against b and keeps its sign, which it must have.
      const form = op === '*' ? 'product' : 'quotient';
      let rb: Known<R> = b;
      if (op === '/') {
        const s = endSign(b.ends);
        if (s === 0)
          return known(
            notShown({ kind: 'sign', form, expr: printExpr(n.right), values: b.ends }),
            ends,
          );
        rb = { dir: reversed(db), ends: [1 / b.ends[0], 1 / b.ends[1]] };
      }
      return known(product(n, form, a, rb, n.left, n.right), ends);
    }
    case '^': {
      if (db.way !== 'constant') return known(noRule('power with a moving exponent'), ends);
      const k = b.ends[0];
      if (!Number.isFinite(k))
        return known(
          notShown({ kind: 'not-finite', expr: printExpr(n.right), values: b.ends }),
          ends,
        );
      if (k === 0) return known(CONSTANT, ends);
      if (endSign(a.ends) <= 0)
        return known(
          notShown({ kind: 'sign', form: 'power', expr: printExpr(n.left), values: a.ends }),
          ends,
        );
      return known(scaled(da, k > 0 ? 1 : -1), ends);
    }
    default:
      return known(noRule(`operator ${op}`), ends);
  }
}

/** The value of each binary operator the engine evaluates, as the engine computes it. */
const BINARY: Readonly<Record<string, (x: number, y: number) => number>> = {
  '+': (x, y) => x + y,
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => x / y,
  '^': (x, y) => Math.pow(x, y),
  '>': (x, y) => +(x > y),
  '<': (x, y) => +(x < y),
  '>=': (x, y) => +(x >= y),
  '<=': (x, y) => +(x <= y),
  '==': (x, y) => +(x === y),
  '!=': (x, y) => +(x !== y),
  '&&': (x, y) => +(!!x && !!y),
  '||': (x, y) => +(!!x || !!y),
};

/** The direction of a product a·b: each factor's direction, scaled by the other's sign. A factor
 *  that moves needs the other's sign; one that is constant contributes nothing. */
function product<R>(
  n: ExprNode,
  form: 'product' | 'quotient',
  a: Known<R>,
  b: Known<R>,
  aNode: ExprNode,
  bNode: ExprNode,
): Direction<ExpressionReason> {
  const da = a.dir as Shown;
  const db = b.dir as Shown;
  // A constant factor of zero makes the product zero throughout.
  const zero = (d: Shown, k: Known<R>): boolean =>
    d.way === 'constant' && k.ends[0] === 0 && k.ends[1] === 0;
  if (zero(da, a) || zero(db, b)) return CONSTANT;
  const sa = endSign(a.ends);
  const sb = endSign(b.ends);
  if (da.way !== 'constant' && sb === 0)
    return notShown({ kind: 'sign', form, expr: printExpr(bNode), values: b.ends });
  if (db.way !== 'constant' && sa === 0)
    return notShown({ kind: 'sign', form, expr: printExpr(aNode), values: a.ends });
  // Each factor's contribution: its own direction, reversed where the other factor is negative.
  const parts = [scaled(da, sb || 1), scaled(db, sa || 1)];
  return commonWay(parts) ?? opposed(form, n, [aNode, bNode], parts, [da, db]);
}
