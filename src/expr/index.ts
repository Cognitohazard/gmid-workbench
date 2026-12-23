// jsep-backed expression engine for the gm/ID namespace. Pure, deterministic,
// zero DOM imports.
//
// Values are scalars or flat numeric columns (number | Float64Array). Binary
// arithmetic (+ - * / ^) and unary minus are ELEMENTWISE with scalar<->array
// broadcast; array⊗array requires equal length. Comparison and logical operators
// are SCALAR-only (they drive ternary conditions). A small fixed set of math
// functions is supported. Identifiers resolve via the Scope, then the engine's
// constant map, else ExprError. Eng-notation numeric literals (e.g. "100n") are
// rewritten to plain numbers before parsing.

import jsep from 'jsep';
import type { CompiledExpr, ExprEngine, Scope, Value } from '../types';
import { ExprError } from '../types';
import { CONSTANTS } from '../constants';
import { asciiMinus, parseEng } from '../units';

// Powers read as a designer writes them: `2^3^2` is 2^(3^2), and a sign before a power applies to
// the whole power, so `-a^2` is -(a^2). jsep has no power operator, and it applies a sign to the one
// token after it. So '^' is added as an operator that groups from the right, and a hook reads the
// power after a sign first. jsep is a module singleton that registers a plugin once per name and
// overwrites an operator with the same one, so this is safe at each load of the module.
const POWER = '^';
jsep.addBinaryOp(POWER, 11, true);
jsep.plugins.register({
  name: 'signed-power',
  init() {
    jsep.hooks.add('gobble-token', function (env) {
      const operator = this.char;
      if (operator !== '-' && operator !== '+' && operator !== '!') return;
      this.index++;
      const argument = gobblePower(this);
      if (!argument) this.throwError('missing unaryOp argument');
      env.node = { type: 'UnaryExpression', operator, argument, prefix: true };
    });
  },
});

/** Reads one token and the powers after it, or nothing where no token follows. */
function gobblePower(parser: jsep.HookScope): jsep.PossibleExpression {
  const base = parser.gobbleToken();
  parser.gobbleSpaces();
  if (!base || parser.char !== POWER) return base;
  parser.index++;
  const exponent = gobblePower(parser);
  if (!exponent) return parser.throwError(`Expected expression after ${POWER}`);
  return { type: 'BinaryExpression', operator: POWER, left: base, right: exponent };
}

// --- minimal jsep AST shapes (we only touch the node kinds we emit) ----------

interface Literal {
  type: 'Literal';
  value: number | boolean | string | null;
  raw: string;
}
interface Identifier {
  type: 'Identifier';
  name: string;
}
interface UnaryExpression {
  type: 'UnaryExpression';
  operator: string;
  argument: Node;
  prefix: boolean;
}
interface BinaryExpression {
  type: 'BinaryExpression';
  operator: string;
  left: Node;
  right: Node;
}
interface CallExpression {
  type: 'CallExpression';
  arguments: Node[];
  callee: Node;
}
interface ConditionalExpression {
  type: 'ConditionalExpression';
  test: Node;
  consequent: Node;
  alternate: Node;
}
/** The parsed shape of an expression: the node kinds the engine evaluates. Read-only to every
 *  consumer — a parse may be shared. */
export type ExprNode =
  | Literal
  | Identifier
  | UnaryExpression
  | BinaryExpression
  | CallExpression
  | ConditionalExpression;
type Node = ExprNode;

// --- known function names ----------------------------------------------------

const UNARY_FNS = new Set(['sqrt', 'log10', 'log', 'exp', 'abs', 'atan', 'sign']);
const VARIADIC_FNS = new Set(['min', 'max']);
const FUNCTION_NAMES: ReadonlySet<string> = new Set([...UNARY_FNS, ...VARIADIC_FNS, 'par']);

/**
 * Domain functions registered by other core modules (registerExprFunction below).
 * The registry keeps each formula in its single home — e.g. the Pelgrom mismatch and
 * band-integrated noise closed-forms live in device/, which registers them here so
 * author expressions call the trusted implementation instead of re-typing the math.
 * Scalar-only by contract (sheet scopes are scalar; column math can spell the formula).
 */
const REGISTERED: Record<
  string,
  {
    arity: number;
    impl: (...args: number[]) => number;
    units: FunctionUnits;
    arityHelp?: string;
  }
> = {};

/** The units a registered function works in: the unit of each argument, absent for one that takes
 *  any unit, and the unit of its result, in which `arg1`, `arg2`, … are the units of the
 *  arguments (`sqrt(arg1*Hz)`). */
export interface FunctionUnits {
  readonly args: readonly (string | undefined)[];
  readonly result: string;
}

/** The units a registered function works in, or undefined for a name no module registered. */
export const functionUnits = (name: string): FunctionUnits | undefined =>
  Object.prototype.hasOwnProperty.call(REGISTERED, name) ? REGISTERED[name].units : undefined;

/** Register a named scalar domain function. Collisions with any existing function,
 *  or re-registration with a different shape, throw — a silent override could change
 *  the meaning of saved author expressions. Idempotent for identical re-registration
 *  (module double-loading in tests). `arityHelp` is a sentence that follows the error of a call with
 *  another number of arguments. */
export function registerExprFunction(
  name: string,
  arity: number,
  impl: (...args: number[]) => number,
  units: FunctionUnits,
  arityHelp?: string,
): void {
  const existing = REGISTERED[name];
  if (existing) {
    if (existing.arity === arity) return; // idempotent re-registration
    throw new ExprError(`registerExprFunction: "${name}" is already registered`);
  }
  if (FUNCTION_NAMES.has(name)) {
    throw new ExprError(`registerExprFunction: "${name}" is a built-in function name`);
  }
  REGISTERED[name] = { arity, impl, units, arityHelp };
}

// --- eng-notation literal preprocessing --------------------------------------

// A number body immediately followed by a known SPICE/SI suffix at a word
// boundary. The number must not be glued to a preceding identifier/digit/dot (so
// real identifiers like `x2` or member-ish text are left alone), and the suffix
// must not be followed by further identifier characters (so `1ms`, `1gain`, the
// `2` in `cgg2` etc. are not misread). "meg" is listed first so it wins over the
// single-char `m`/`g`.
const ENG_LITERAL =
  /(^|[^A-Za-z0-9_.])((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(meg|[fpnumkgt])(?![A-Za-z0-9_])/g;

/** Rewrite eng-notation numeric literals in `src` to plain decimal numbers. The minus sign
 *  (U+2212), which the app writes for a negative value, reads as the hyphen first, so a value
 *  copied from the display parses; the swap keeps every character where it was. */
function preprocess(src: string): string {
  return asciiMinus(src).replace(ENG_LITERAL, (_m, pre: string, num: string, suf: string) => {
    const v = parseEng(num + suf);
    // Emit with a leading space-safe boundary char preserved; use a parenthesis
    // wrapper so a leading '-' in `pre` keeps binding as subtraction, never as a
    // sign fused into the rewritten literal.
    return `${pre}(${String(v)})`;
  });
}

/** The tree of each expression parsed so far. The readers of a sheet's structure each parse the same
 *  few strings, which its author fixed, so the map stays small. */
const PARSED = new Map<string, ExprNode>();

/**
 * Parse an expression the way the engine does — engineering-notation literals rewritten first, so
 * `VDD - 100m` is a number subtracted from a name — and return its tree. Throws ExprError where the
 * parser refuses it. The one parse step every reader of an expression's structure shares.
 */
export function parse(src: string): ExprNode {
  const known = PARSED.get(src);
  if (known) return known;
  try {
    const tree = jsep(preprocess(src)) as unknown as ExprNode;
    PARSED.set(src, tree);
    return tree;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new ExprError(`parse error in "${src}": ${msg}`);
  }
}

/**
 * Where the parser refuses `src`, and why in its words: the character position (from 0) where the
 * expression is written as the sheet writes it, and the parser's description. The position is
 * absent where rewriting an engineering-notation literal moved the characters, so it would not
 * point into `src`. Undefined for an expression that parses.
 */
export function syntaxAt(src: string): { at?: number; problem: string } | undefined {
  const pre = preprocess(src);
  try {
    jsep(pre);
    return undefined;
  } catch (e) {
    const err = e as { index?: unknown; description?: unknown; message?: unknown };
    const problem =
      typeof err.description === 'string' ? err.description : String(err.message ?? e);
    return pre === asciiMinus(src) && typeof err.index === 'number'
      ? { at: err.index, problem }
      : { problem };
  }
}

// --- value helpers -----------------------------------------------------------

function isArray(v: Value): v is Float64Array {
  return v instanceof Float64Array;
}

/** Apply a scalar binary op elementwise with scalar<->array broadcast. */
function broadcast2(a: Value, b: Value, op: (x: number, y: number) => number): Value {
  if (isArray(a) && isArray(b)) {
    if (a.length !== b.length) {
      throw new ExprError(`array length mismatch: ${a.length} vs ${b.length}`);
    }
    const out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = op(a[i], b[i]);
    return out;
  }
  if (isArray(a)) {
    const s = b as number;
    const out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = op(a[i], s);
    return out;
  }
  if (isArray(b)) {
    const s = a as number;
    const out = new Float64Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = op(s, b[i]);
    return out;
  }
  return op(a as number, b as number);
}

/** Apply a scalar unary op elementwise. */
function map1(a: Value, op: (x: number) => number): Value {
  if (isArray(a)) {
    const out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = op(a[i]);
    return out;
  }
  return op(a);
}

/** Coerce a Value used as a scalar condition; arrays are not allowed here. */
function asScalar(v: Value, ctx: string): number {
  if (isArray(v)) {
    throw new ExprError(`${ctx} requires a scalar, got an array`);
  }
  return v;
}

const ARITH: Readonly<Record<string, (x: number, y: number) => number>> = {
  '+': (x, y) => x + y,
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => x / y,
  '^': (x, y) => Math.pow(x, y),
};

const CMP: Readonly<Record<string, (x: number, y: number) => boolean>> = {
  '>': (x, y) => x > y,
  '<': (x, y) => x < y,
  '>=': (x, y) => x >= y,
  '<=': (x, y) => x <= y,
  '==': (x, y) => x === y,
  '!=': (x, y) => x !== y,
};

const UNARY_IMPL: Readonly<Record<string, (x: number) => number>> = {
  sqrt: Math.sqrt,
  log10: Math.log10,
  log: Math.log,
  exp: Math.exp,
  abs: Math.abs,
  atan: Math.atan,
  sign: Math.sign,
};

/**
 * The scalar implementation of a function the engine evaluates — a built-in or a registered one —
 * for a reader that folds constant calls (the normal form of linear.ts). Called with an argument
 * count the engine would refuse, it returns NaN; a function name the engine does not know is
 * undefined.
 */
export function scalarFunction(name: string): ((...args: number[]) => number) | undefined {
  const unary = UNARY_IMPL[name];
  if (unary && UNARY_FNS.has(name)) return (...x) => (x.length === 1 ? unary(x[0]) : NaN);
  if (VARIADIC_FNS.has(name))
    return (...x) => (x.length ? (name === 'min' ? Math.min(...x) : Math.max(...x)) : NaN);
  if (name === 'par')
    return (...x) => (x.length >= 2 ? 1 / x.reduce((sum, v) => sum + 1 / v, 0) : NaN);
  const reg = Object.prototype.hasOwnProperty.call(REGISTERED, name) ? REGISTERED[name] : undefined;
  if (!reg) return undefined;
  return (...x) => {
    if (x.length !== reg.arity) return NaN;
    try {
      return reg.impl(...x);
    } catch {
      return NaN;
    }
  };
}

// --- evaluation --------------------------------------------------------------

function evalNode(node: Node, scope: Scope, constants: Record<string, number>): Value {
  switch (node.type) {
    case 'Literal': {
      const v = node.value;
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      throw new ExprError(`unsupported literal: ${node.raw}`);
    }
    case 'Identifier': {
      const fromScope = scope.resolve(node.name);
      if (fromScope !== undefined) return fromScope;
      if (Object.prototype.hasOwnProperty.call(constants, node.name)) {
        return constants[node.name];
      }
      throw new ExprError(`unknown identifier: ${node.name}`);
    }
    case 'UnaryExpression': {
      if (node.operator === '-') {
        return map1(evalNode(node.argument, scope, constants), (x) => -x);
      }
      if (node.operator === '+') {
        return evalNode(node.argument, scope, constants);
      }
      if (node.operator === '!') {
        const v = asScalar(evalNode(node.argument, scope, constants), 'logical "!"');
        return v ? 0 : 1;
      }
      throw new ExprError(`unsupported unary operator: ${node.operator}`);
    }
    case 'BinaryExpression': {
      const op = node.operator;
      if (op === '&&' || op === '||') {
        const l = asScalar(evalNode(node.left, scope, constants), `logical "${op}"`);
        if (op === '&&') {
          if (!l) return 0;
          return asScalar(evalNode(node.right, scope, constants), `logical "${op}"`) ? 1 : 0;
        }
        // '||'
        if (l) return 1;
        return asScalar(evalNode(node.right, scope, constants), `logical "${op}"`) ? 1 : 0;
      }
      if (op in CMP) {
        const l = asScalar(evalNode(node.left, scope, constants), `comparison "${op}"`);
        const r = asScalar(evalNode(node.right, scope, constants), `comparison "${op}"`);
        return CMP[op](l, r) ? 1 : 0;
      }
      if (op in ARITH) {
        const l = evalNode(node.left, scope, constants);
        const r = evalNode(node.right, scope, constants);
        return broadcast2(l, r, ARITH[op]);
      }
      throw new ExprError(`unsupported operator: ${op}`);
    }
    case 'ConditionalExpression': {
      const cond = asScalar(evalNode(node.test, scope, constants), 'ternary condition');
      return cond
        ? evalNode(node.consequent, scope, constants)
        : evalNode(node.alternate, scope, constants);
    }
    case 'CallExpression': {
      const callee = node.callee;
      if (callee.type !== 'Identifier') {
        throw new ExprError('only named function calls are supported');
      }
      const fn = callee.name;
      const args = node.arguments.map((a) => evalNode(a, scope, constants));

      if (UNARY_FNS.has(fn)) {
        if (args.length !== 1) {
          throw new ExprError(`${fn}() takes exactly 1 argument, got ${args.length}`);
        }
        return map1(args[0], UNARY_IMPL[fn]);
      }
      if (VARIADIC_FNS.has(fn)) {
        if (args.length === 0) {
          throw new ExprError(`${fn}() requires at least 1 argument`);
        }
        const pick = fn === 'min' ? Math.min : Math.max;
        return args.reduce((acc, cur) => broadcast2(acc, cur, pick));
      }
      if (fn === 'par') {
        if (args.length < 2) {
          throw new ExprError('par() requires at least 2 arguments');
        }
        // par(a,b,...) = 1 / sum(1/ai), elementwise.
        const recipSum = args
          .map((a) => map1(a, (x) => 1 / x))
          .reduce((acc, cur) => broadcast2(acc, cur, (x, y) => x + y));
        return map1(recipSum, (x) => 1 / x);
      }
      const reg = REGISTERED[fn];
      if (reg) {
        if (args.length !== reg.arity) {
          const help = reg.arityHelp ? `. ${reg.arityHelp}` : '';
          throw new ExprError(
            `${fn}() takes exactly ${reg.arity} arguments, got ${args.length}${help}`,
          );
        }
        const nums = args.map((a, i) => asScalar(a, `${fn}() argument ${i + 1}`));
        try {
          return reg.impl(...nums);
        } catch (e) {
          // Domain preconditions (e.g. a negative PSD) surface as engine errors so every
          // caller's existing ExprError handling (na chips, skipped equations) applies.
          throw new ExprError(`${fn}(): ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      throw new ExprError(`unknown function: ${fn}`);
    }
    default: {
      const t = (node as { type?: string }).type ?? 'unknown';
      throw new ExprError(`unsupported expression node: ${t}`);
    }
  }
}

/**
 * Collect free identifiers — those that are not constants, function names left out — into every
 * open accumulator at once. `sinks` is the stack of sets a name found here belongs to: always
 * the expression's own name set, plus one set per enclosing call site, which is how
 * CompiledExpr.calls records the arguments each call was written with. Walks the same AST the
 * evaluator will, so it inherits the parser's handling of whitespace, nesting and precedence
 * rather than re-deriving them from the source text.
 *
 * One walk over the grammar, deliberately: a second traversal with the same five node cases is
 * a copy that stops matching this one the first time a node type is added.
 */
function collectInto(
  node: Node,
  constants: Record<string, number>,
  sinks: Set<string>[],
  calls: Map<string, ReadonlySet<string>[]>,
): void {
  switch (node.type) {
    case 'Identifier':
      if (!Object.prototype.hasOwnProperty.call(constants, node.name))
        for (const acc of sinks) acc.add(node.name);
      return;
    case 'UnaryExpression':
      collectInto(node.argument, constants, sinks, calls);
      return;
    case 'BinaryExpression':
      collectInto(node.left, constants, sinks, calls);
      collectInto(node.right, constants, sinks, calls);
      return;
    case 'ConditionalExpression':
      collectInto(node.test, constants, sinks, calls);
      collectInto(node.consequent, constants, sinks, calls);
      collectInto(node.alternate, constants, sinks, calls);
      return;
    case 'CallExpression': {
      // The callee is a function name, not a free identifier; skip it.
      const fn = node.callee.type === 'Identifier' ? node.callee.name : '';
      let argSinks = sinks;
      if (fn) {
        // Registered before descending, so call sites land in source order.
        const inside = new Set<string>();
        const at = calls.get(fn);
        if (at) at.push(inside);
        else calls.set(fn, [inside]);
        argSinks = [...sinks, inside];
      }
      for (const a of node.arguments) collectInto(a, constants, argSinks, calls);
      return;
    }
    default:
      return;
  }
}

// --- public API --------------------------------------------------------------

/**
 * Create an expression engine bound to a constant map (defaults to CONSTANTS).
 */
export function createEngine(constants: Record<string, number> = { ...CONSTANTS }): ExprEngine {
  function compile(src: string): CompiledExpr {
    const ast = parse(src);
    const nameSet = new Set<string>();
    const calls = new Map<string, ReadonlySet<string>[]>();
    collectInto(ast, constants, [nameSet], calls);
    const names = [...nameSet];

    return {
      src,
      names,
      calls,
      eval(scope: Scope): Value {
        return evalNode(ast, scope, constants);
      },
    };
  }

  function evaluate(src: string, scope: Scope): Value {
    return compile(src).eval(scope);
  }

  return { compile, evaluate };
}

/** An engine with no constants: its names are every identifier that an expression reads. */
const EVERY_NAME = createEngine({});
const NAMES = new Map<string, readonly string[]>();

/**
 * Every name that an expression reads, in the order of first use, the name of a constant included.
 * A caller that has quantities of its own reads them before the constants, so one of them can have
 * the name of a constant (a param `k`, an equation `T`). None where the expression is not a string or
 * does not parse.
 */
export function namesOf(expr: unknown): readonly string[] {
  if (typeof expr !== 'string') return [];
  let names = NAMES.get(expr);
  if (names === undefined) {
    try {
      names = EVERY_NAME.compile(expr).names;
    } catch {
      names = [];
    }
    NAMES.set(expr, names);
  }
  return names;
}

/**
 * The coefficient of `name` when `src` is a chain of top-level `+` / `-` terms in which `name`
 * appears EXACTLY ONCE in the whole expression, as one of those terms: bare, or multiplied by a
 * numeric literal. Undefined for any other shape — a second occurrence anywhere (a function
 * argument included), the name under `/`, `^` or a call, a non-literal coefficient, a zero
 * coefficient, or an expression that does not parse. Parentheses and unary signs around terms are
 * transparent, so `a - (X - b)` reads -1 and `-(2*X) + a` reads -2.
 *
 * A purely syntactic test, on purpose: it promises that the expression has an explicit linear
 * term in `name`, which is all a caller needs to scale a slope by, and it attempts no algebra.
 */
export function additiveCoefficient(src: string, name: string): number | undefined {
  let ast: Node;
  try {
    ast = parse(src);
  } catch {
    return undefined;
  }
  const isName = (n: Node): boolean => n.type === 'Identifier' && n.name === name;
  // NaN poisons the count for anything the engine does not evaluate — a member access, a call
  // through an expression, a string literal — so such a source is refused, not half-read.
  const occurrences = (n: Node): number => {
    switch (n.type) {
      case 'Identifier':
        return n.name === name ? 1 : 0;
      case 'Literal':
        return typeof n.value === 'number' ? 0 : NaN;
      case 'UnaryExpression':
        return occurrences(n.argument);
      case 'BinaryExpression':
        return occurrences(n.left) + occurrences(n.right);
      case 'CallExpression':
        return n.callee.type === 'Identifier'
          ? n.arguments.reduce((sum, a) => sum + occurrences(a), 0)
          : NaN;
      case 'ConditionalExpression':
        return occurrences(n.test) + occurrences(n.consequent) + occurrences(n.alternate);
      default:
        return NaN;
    }
  };
  const literal = (n: Node): number | undefined => {
    if (n.type === 'Literal') return typeof n.value === 'number' ? n.value : undefined;
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
      const v = literal(n.argument);
      return v === undefined ? undefined : n.operator === '-' ? -v : v;
    }
    return undefined;
  };
  /** The signed coefficient of `name` among the additive terms under `n`, if it is one of them. */
  const term = (n: Node, sign: number): number | undefined => {
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+'))
      return term(n.argument, n.operator === '-' ? -sign : sign);
    if (n.type === 'BinaryExpression' && (n.operator === '+' || n.operator === '-'))
      return term(n.left, sign) ?? term(n.right, n.operator === '-' ? -sign : sign);
    if (isName(n)) return sign;
    if (n.type === 'BinaryExpression' && n.operator === '*') {
      const k = isName(n.left) ? literal(n.right) : isName(n.right) ? literal(n.left) : undefined;
      if (k !== undefined) return sign * k;
    }
    return undefined;
  };
  if (occurrences(ast) !== 1) return undefined;
  const coef = term(ast, 1);
  return coef !== undefined && Number.isFinite(coef) && coef !== 0 ? coef : undefined;
}

/**
 * A Scope over a flat record of named scalars. Unknown names return undefined and
 * fall through to the engine's constant map. Resolves against the LIVE record — it
 * closes over `values`, so entries written after construction are visible (sheet
 * equations rely on this). The shared helper for every scalar-evaluation site.
 */
export function scalarScope(values: Record<string, number>): Scope {
  return {
    resolve(name: string): Value | undefined {
      return Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;
    },
  };
}
