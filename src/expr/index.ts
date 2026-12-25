// jsep-backed expression engine for the gm/ID namespace. Pure, deterministic,
// zero DOM imports.
//
// Values are scalars or flat numeric columns (number | Float64Array). Binary
// arithmetic (+ - * / ^), `||` (in parallel) and unary minus are ELEMENTWISE with
// scalar<->array broadcast; array⊗array requires equal length. Comparisons and
// `or`, `and`, `not` are SCALAR-only (they drive ternary conditions). A small fixed
// set of math functions is supported. Identifiers resolve via the Scope, then the
// engine's constant map, else ExprError.

import jsep from 'jsep';
import type { CompiledExpr, ExprEngine, Scope, Value } from '../types';
import { ExprError } from '../types';
import { CONSTANTS } from '../constants';
import { asciiMinus, parseSI } from '../units';
import { withoutUnit } from './symbols';

// --- the grammar -------------------------------------------------------------
//
// An expression reads as a designer writes it by hand, which differs from the grammar of jsep:
//
// - `2^3^2` is 2^(3^2), and a sign before a power applies to the whole power: `-a^2` is -(a^2).
// - `a || b` is a in parallel with b. Its two sides are single values, because `gm*a || b` has two
//   readings. Logic is written `or`, `and` and `not`, and `not a > b` is not (a > b).
// - A number takes the prefixes of a value field: `10M` is mega and `10m` is milli. A prefix that is
//   also a name in the expression gives the number two readings.
// - `V(out)` is the voltage of the node `out`, and `C(out)` its capacitance. Each is one name, so a node
//   and a value can share a name.
//
// A form that a designer can read in two ways is refused, with a sentence that says what to write.
//
// jsep is a module singleton. It registers a plugin once per name and overwrites an operator with the
// same one, so this is safe at each load of the module.

const POWER = '^';
const PARALLEL = '||';
jsep.addBinaryOp(POWER, 11, true);
for (const op of [PARALLEL, '|', '&&', '&']) jsep.removeBinaryOp(op);
jsep.removeUnaryOp('!');

/** What the engine says of the signs and the name that it refuses (SyntaxProblem). */
const REFUSED = {
  log: {
    problem: 'The name `log` stands for two functions, so write `ln` or `log10`.',
    use: ['log10', 'ln'],
  },
  and: { problem: 'Write `and` for a logical and.', use: ['and'] },
  not: { problem: 'Write `not` for a logical not.', use: ['not'] },
  or: {
    problem: 'The sign `||` means in parallel, so write `or` for a logical or.',
    use: ['or'],
  },
  mixed: { problem: 'Beside another operator, `||` needs brackets, as in `gm*(ro1 || ro2)`.' },
};

/** The error of an expression that the engine refuses, from the sentence that says why. */
export const refusal = (why: string): ExprError => new ExprError(why.replaceAll('`', '"'));

/** Stops at a form that the engine refuses. */
function refuse({ at: index, problem: description, ...form }: Refusal): never {
  throw Object.assign(refusal(description), { index, description, ...form });
}

/** Stops at the sign or the name `refused`, which has `length` characters from `at`. */
const refuseWord = (refused: keyof typeof REFUSED, at: number, length: number): never =>
  refuse({ at, to: at + length, refused, ...REFUSED[refused] });

jsep.plugins.register({
  name: 'hand-equations',
  init() {
    jsep.hooks.add('gobble-expression', function (env) {
      const node = either(this);
      if (!node) return;
      if (this.char === '?') condition(node);
      env.node = node;
    });
    jsep.hooks.add('gobble-token', function (env) {
      const operator = this.char;
      if (operator === '-' || operator === '+') {
        this.index++;
        const argument = gobblePower(this);
        if (!argument) this.throwError('missing unaryOp argument');
        env.node = { type: 'UnaryExpression', operator, argument, prefix: true };
      } else if (operator === '!') refuseWord('not', this.index, 1);
      else if (matchAt(this, /log\s*\(/y)) refuseWord('log', this.index, 3);
      else env.node = gobbleNodeRead(this) ?? gobbleNumber(this);
    });
  },
});

/** The voltage of a node, `V(out)`, or its capacitance, `C(out)`. */
const NODE_READ = /([VC])\s*\(\s*([A-Za-z_]\w*)\s*\)/y;

/** The name that an expression reads the voltage of a node by. */
export const nodeVoltageName = (node: string): string => `V(${node})`;

/** The name that an expression reads the capacitance of a node by. */
export const nodeCapacitanceName = (node: string): string => `C(${node})`;

/** The node whose voltage a name is, or undefined for any other name. */
export const nodeOfName = (name: string): string | undefined => /^V\((\w+)\)$/.exec(name)?.[1];

/** The node whose capacitance a name is, or undefined for any other name. */
export const nodeOfCapacitance = (name: string): string | undefined =>
  /^C\((\w+)\)$/.exec(name)?.[1];

/** The node whose voltage or capacitance a name is, or undefined for any other name. */
export const nodeIn = (name: string): string | undefined =>
  nodeOfName(name) ?? nodeOfCapacitance(name);

/** Reads the voltage or the capacitance of a node, which is a name and no call. */
function gobbleNodeRead(parser: jsep.HookScope): jsep.Expression | undefined {
  const found = matchAt(parser, NODE_READ);
  if (!found) return undefined;
  parser.index += found[0].length;
  return { type: 'Identifier', name: `${found[1]}(${found[2]})` };
}

/** What `pattern`, which is sticky, matches where the parser stands. */
function matchAt(parser: jsep.HookScope, pattern: RegExp): RegExpExecArray | null {
  pattern.lastIndex = parser.index;
  return pattern.exec(parser.expr);
}

/** The words that are operators, so no value can have one as its name. */
export const LOGIC_WORDS: ReadonlySet<string> = new Set(['or', 'and', 'not']);

const SIGNS = {
  or: /or(?![\w\u0080-\uffff])/y,
  and: /and(?![\w\u0080-\uffff])/y,
  not: /not(?![\w\u0080-\uffff])/y,
  [PARALLEL]: /\|\|/y,
};

/** Whether `sign` comes next, which is then read. */
function take(parser: jsep.HookScope, sign: keyof typeof SIGNS): boolean {
  parser.gobbleSpaces();
  if (!matchAt(parser, SIGNS[sign])) return false;
  parser.index += sign.length;
  return true;
}

/** The parts that `sign` joins, from the left. */
function joined(
  parser: jsep.HookScope,
  sign: 'or' | 'and',
  part: (parser: jsep.HookScope) => jsep.PossibleExpression,
): jsep.PossibleExpression {
  let left = part(parser);
  while (left && take(parser, sign)) {
    condition(left);
    const right = part(parser);
    if (!right) return parser.throwError(`Expected expression after ${sign}`);
    condition(right);
    left = { type: 'BinaryExpression', operator: sign, left, right };
  }
  return left;
}

const either = (parser: jsep.HookScope): jsep.PossibleExpression => joined(parser, 'or', both);
const both = (parser: jsep.HookScope): jsep.PossibleExpression => joined(parser, 'and', negated);

function negated(parser: jsep.HookScope): jsep.PossibleExpression {
  if (!take(parser, 'not')) return parallel(parser);
  const argument = negated(parser);
  if (!argument) return parser.throwError('Expected expression after not');
  condition(argument);
  return { type: 'UnaryExpression', operator: 'not', argument, prefix: true };
}

/** Refuses a parallel value as a condition: whoever writes it means a logical or. */
function condition(node: jsep.Expression): void {
  const { infix } = node as unknown as CallExpression;
  if (infix) refuseWord('or', infix.sign, PARALLEL.length);
}

/** Reads `a || b || c`, which is the call `par(a, b, c)` in another form. */
function parallel(parser: jsep.HookScope): jsep.PossibleExpression {
  const parts: jsep.Expression[] = [];
  parser.gobbleSpaces();
  const start = parser.index;
  let sign = 0;
  do {
    parser.gobbleSpaces();
    const from = parser.index;
    const part = parser.gobbleBinaryExpression();
    if (!part)
      return parts.length ? parser.throwError(`Expected expression after ${PARALLEL}`) : part;
    if (parts.length || parser.expr.startsWith(PARALLEL, parser.index)) {
      sign ||= parser.index;
      if (/^(?:[<>=]=?|!=|or|and|not)$/.test(String(part.operator)))
        refuseWord('or', sign, PARALLEL.length);
      if (!isSingle(parser, from)) refuseWord('mixed', sign, PARALLEL.length);
    }
    parts.push(part);
  } while (take(parser, PARALLEL));
  if (parser.expr.startsWith('&&', parser.index)) refuseWord('and', parser.index, 2);
  if (parts.length === 1) return parts[0];
  const callee = { type: 'Identifier', name: 'par' };
  const to = start + parser.expr.slice(start, parser.index).trimEnd().length;
  return { type: 'CallExpression', callee, arguments: parts, infix: { from: start, to, sign } };
}

/** Whether the text from `from` to where the parser stands is one value: a name, a number, a call,
 *  brackets or a power of one of these. */
function isSingle(parser: jsep.HookScope, from: number): boolean {
  const end = parser.index;
  parser.index = from;
  const signed = parser.char === '-' || parser.char === '+';
  gobblePower(parser);
  parser.gobbleSpaces();
  const single = !signed && parser.index === end;
  parser.index = end;
  return single;
}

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

const DIGITS = String.raw`((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`;
/** The prefixes of a value field without tera, because `T` is the temperature, and the small `g`. */
const PREFIXES = String.raw`(?:[fpnu\u00b5\u03bcmkMGg]|[mM][eE][gG])`;
/** A number, the spaces after it and the letters that follow. The no-break space is the one that the
 *  app writes between a value and its unit. */
const NUMBER = new RegExp(
  String.raw`${DIGITS}([ \u00a0]*)([A-Za-z_\u00a1-\uffff][\w\u00a1-\uffff]*)`,
  'y',
);
const PREFIX = new RegExp(`^${PREFIXES}$`);
/** A number with a prefix, or an operator that is a word, anywhere in an expression. */
const NAMELIKE = new RegExp(
  String.raw`(?<![\w.\u00a1-\uffff])(?:${DIGITS}(${PREFIXES})|or|and|not)(?![\w\u00a1-\uffff])`,
  'g',
);

const prefixed = (digits: string, letters: string): number =>
  parseSI(digits + (letters === 'g' ? 'G' : letters));

/** Why the engine refuses the number at `at`, whose prefix is also a name, such as `2n` beside a value
 *  `n`. */
function twoReadings([raw, digits, letters]: readonly string[], at: number): Refusal {
  const power = Math.round(Math.log10(prefixed('1', letters)));
  const plain = /e/i.test(digits) ? String(prefixed(digits, letters)) : `${digits}e${power}`;
  const use = [plain, `${digits}*${letters}`];
  const problem = `The number \`${raw}\` can be read as \`${use[0]}\` or as \`${use[1]}\`, so write one of the two.`;
  return { at, to: at + raw.length, problem, refused: 'prefix', use };
}

const NAMELIKE_IN = new Map<string, readonly RegExpExecArray[]>();

/** Why the engine refuses an expression with a prefix or an operator that is also a name there: `2n`
 *  beside a value `n`, or `not + 1` beside a value `not`. Undefined where there is none. */
export function nameRefusal(src: string, isName: (word: string) => boolean): Refusal | undefined {
  let words = NAMELIKE_IN.get(src);
  if (!words) NAMELIKE_IN.set(src, (words = [...asciiMinus(src).matchAll(NAMELIKE)]));
  const found = words.find(([word, , letters]) => isName(letters ?? word));
  if (!found) return undefined;
  if (found[2]) return twoReadings(found, found.index);
  const [word] = found;
  return {
    at: found.index,
    to: found.index + word.length,
    problem: `The word \`${word}\` is a logical operator, so give the value \`${word}\` a different name.`,
    refused: 'operator-name',
  };
}

/** A name before a bracket that is no node, `V(out)` or `C(out)`, and no logical operator. The parser
 *  itself refuses `log`. */
const CALL = /(?<![\w.])(?!(?:V|C|and|or|not|log)\b)([A-Za-z_]\w*)\s*\(/g;

/** Why the engine refuses an expression that calls a function it doesn't have: `sin(x)`. */
export function functionRefusal(src: string): Refusal | undefined {
  const known = functionNames();
  const wrong = [...src.matchAll(CALL)].find(([, name]) => !known.includes(name));
  if (!wrong) return undefined;
  const [, name] = wrong;
  const problem = `The tool has no function \`${name}\`.`;
  return { at: wrong.index, to: wrong.index + name.length, problem, refused: 'function' };
}

/** Whether `k` after a number can be the Boltzmann constant: in `4k*T`, which is 4kT by hand, and not
 *  in `4*k*T*10k`, where the constant stands already. */
const besideTemperature = (src: string): boolean =>
  /(?<![\w.])T(?!\w)/.test(src) && !/(?<![\w.])k(?!\w)/.test(src);

/** Reads a number with a prefix. Nothing where no prefix follows it, which jsep then reads. */
function gobbleNumber(parser: jsep.HookScope): jsep.Expression | undefined {
  const found = matchAt(parser, NUMBER);
  if (!found) return undefined;
  const [raw, digits, space, letters] = found;
  const at = parser.index;
  if (!space && PREFIX.test(letters)) {
    if (letters === 'k' && besideTemperature(parser.expr))
      refuse(twoReadings([raw, digits, letters], at));
    parser.index += raw.length;
    return { type: 'Literal', value: prefixed(digits, letters), raw };
  }
  const to = at + raw.length;
  if (letters === 'K')
    refuse({
      at,
      to,
      problem: `The number \`${raw}\` can be in thousands or in kelvins, so write \`${digits}k\` or \`${digits}\`.`,
      refused: 'kelvin',
      use: [`${digits}k`, digits],
    });
  const prefix = withoutUnit(letters);
  if (prefix !== undefined) {
    const use = digits + prefix;
    const problem = `A number in an equation has no unit, so write \`${use}\`.`;
    refuse({ at, to, problem, refused: 'unit', use: [use] });
  }
  return undefined;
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
  /** Set on a call of `par` that the expression writes as `a || b`: its characters, from the first
   *  value to the end of the last one, and the first `||` between them. */
  infix?: { readonly from: number; readonly to: number; readonly sign: number };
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

/** Whether an expression is written `a || b`. */
export const isParallel = (n: ExprNode): n is CallExpression =>
  n.type === 'CallExpression' && n.infix !== undefined;

// --- known function names ----------------------------------------------------

const UNARY_IMPL: Readonly<Record<string, (x: number) => number>> = {
  sqrt: Math.sqrt,
  ln: Math.log,
  log10: Math.log10,
  /** A ratio of voltages or currents in decibels. */
  dB: (x) => 20 * Math.log10(Math.abs(x)),
  exp: Math.exp,
  abs: Math.abs,
  atan: Math.atan,
  /** An angle in radians, in degrees. */
  deg: (x) => (x * 180) / Math.PI,
  sign: Math.sign,
};
const UNARY_FNS = new Set(Object.keys(UNARY_IMPL));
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

/** The name of every function that an expression can call. */
export const functionNames = (): readonly string[] => [
  ...FUNCTION_NAMES,
  ...Object.keys(REGISTERED),
];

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

// --- parsing -----------------------------------------------------------------

/** The tree of each expression parsed so far. The readers of a sheet's structure each parse the same
 *  few strings, which its author fixed, so the map stays small. */
const PARSED = new Map<string, ExprNode>();

/**
 * Parse an expression the way the engine does and return its tree. Throws ExprError where the
 * parser refuses it. The one parse step every reader of an expression's structure shares.
 *
 * The minus sign (U+2212), which the app writes for a negative value, reads as the hyphen, so a value
 * copied from the display parses.
 */
export function parse(src: string): ExprNode {
  const known = PARSED.get(src);
  if (known) return known;
  try {
    const tree = jsep(asciiMinus(src)) as unknown as ExprNode;
    PARSED.set(src, tree);
    return tree;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new ExprError(`parse error in "${src}": ${msg}`);
  }
}

/** A form that the engine refuses:
 *
 *  - `log`: a call of `log`, which can be `ln` or `log10`;
 *  - `and`, `or`, `not`: a logical operator written as `&&`, `||` or `!`;
 *  - `mixed`: `||` beside another operator without brackets;
 *  - `kelvin`: a number such as `10K`, in thousands or in kelvins;
 *  - `unit`: a number with its unit, such as `1.5V`;
 *  - `prefix`: a number whose prefix is also a name, such as `4k` in `4k*T`;
 *  - `operator-name`: `and`, `or` or `not` where a value has that name;
 *  - `function`: a call of a function that the engine doesn't have;
 *  - `capacitances`, `conductances`: `||` between two of these, which add in parallel;
 *  - `not-resistance`: `||` on any other value that is not a resistance. */
export type RefusedForm =
  | 'log'
  | 'and'
  | 'or'
  | 'not'
  | 'mixed'
  | 'kelvin'
  | 'unit'
  | 'prefix'
  | 'operator-name'
  | 'function'
  | 'capacitances'
  | 'conductances'
  | 'not-resistance';

/** Why the engine does not read an expression. */
export interface SyntaxProblem {
  /** The character where the parser stops, from 0, in the expression as the sheet writes it. */
  readonly at?: number;
  /** The character after the part that is wrong, where the problem is about one part. */
  readonly to?: number;
  /** The parser's description. */
  readonly problem: string;
  /** Set where the expression is well formed and the engine refuses it: which form it has. `problem`
   *  is then a sentence that says what to write, with each name and expression in backticks. */
  readonly refused?: RefusedForm;
  /** What to write in place of the characters from `at` to `to`, each a choice of the designer. */
  readonly use?: readonly string[];
}

/** Why the engine refuses a well-formed expression, and where. */
export type Refusal = SyntaxProblem & Required<Pick<SyntaxProblem, 'at' | 'to' | 'refused'>>;

/** Why the parser refuses `src`. Undefined for an expression that parses. */
export function syntaxAt(src: string): SyntaxProblem | undefined {
  try {
    jsep(asciiMinus(src));
    return undefined;
  } catch (e) {
    const { index, description, message, to, refused, use } = e as Partial<
      Error & { index: number; description: string } & SyntaxProblem
    >;
    return {
      ...(typeof index === 'number' ? { at: index } : {}),
      problem: typeof description === 'string' ? description : String(message ?? e),
      ...(refused ? { to, refused, ...(use ? { use } : {}) } : {}),
    };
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

/** The scalar implementation of an operator between two values, for a reader that folds constants.
 *  Undefined for an operator that the engine does not know. */
export function scalarOperator(op: string): ((x: number, y: number) => number) | undefined {
  if (op === 'and') return (x, y) => (x && y ? 1 : 0);
  if (op === 'or') return (x, y) => (x || y ? 1 : 0);
  if (op in CMP) return (x, y) => (CMP[op](x, y) ? 1 : 0);
  return op in ARITH ? ARITH[op] : undefined;
}

/** Why the function `fn` refuses `count` arguments. Undefined for a count that it takes, and for a name
 *  that is no function. */
export function countRefusal(fn: string, count: number): string | undefined {
  if (UNARY_FNS.has(fn))
    return count === 1 ? undefined : `${fn}() takes exactly 1 argument, got ${count}`;
  if (VARIADIC_FNS.has(fn)) return count ? undefined : `${fn}() requires at least 1 argument`;
  if (fn === 'par') return count < 2 ? 'par() requires at least 2 arguments' : undefined;
  const arity = Object.hasOwn(REGISTERED, fn) ? REGISTERED[fn].arity : count;
  return count === arity ? undefined : `${fn}() takes exactly ${arity} arguments, got ${count}`;
}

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
      if (node.operator === 'not') {
        const v = asScalar(evalNode(node.argument, scope, constants), 'logical "not"');
        return v ? 0 : 1;
      }
      throw new ExprError(`unsupported unary operator: ${node.operator}`);
    }
    case 'BinaryExpression': {
      const op = node.operator;
      if (op === 'and' || op === 'or') {
        const l = asScalar(evalNode(node.left, scope, constants), `logical "${op}"`);
        // The left side decides alone where it is false in an `and`, or true in an `or`.
        if (!l === (op === 'and')) return l ? 1 : 0;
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
      const wrong = countRefusal(fn, args.length);
      if (wrong) {
        const help = REGISTERED[fn]?.arityHelp;
        throw new ExprError(help ? `${wrong}. ${help}` : wrong);
      }

      if (UNARY_FNS.has(fn)) return map1(args[0], UNARY_IMPL[fn]);
      if (VARIADIC_FNS.has(fn)) {
        const pick = fn === 'min' ? Math.min : Math.max;
        return args.reduce((acc, cur) => broadcast2(acc, cur, pick));
      }
      if (fn === 'par') {
        // par(a,b,...) = 1 / sum(1/ai), elementwise.
        const recipSum = args
          .map((a) => map1(a, (x) => 1 / x))
          .reduce((acc, cur) => broadcast2(acc, cur, (x, y) => x + y));
        return map1(recipSum, (x) => 1 / x);
      }
      const reg = REGISTERED[fn];
      if (reg) {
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

/** Whether an expression reads the voltage or the capacitance of a node, which only a circuit has. */
export const readsNode = (expr: string): boolean =>
  namesOf(expr).some((name) => nodeIn(name) !== undefined);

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
