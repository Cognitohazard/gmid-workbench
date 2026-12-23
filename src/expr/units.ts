// The unit of an expression, from the units of what it reads. Pure, deterministic, zero DOM.
//
// A unit is held as powers of V, A, s, m and K, with the power of ten of its prefix, so `S` and
// `A/V` are one unit and `mV` is not `V`. Two units that differ are reported only where the
// expression proves it. A value whose unit nobody states, a typed number among them, can be what
// makes the two sides agree, so a difference beside one is left undecided.
//
// Angles, decibels and ratios are pure numbers here, so a missing 2π between rad/s and Hz is not
// seen. A wrong sign and a missing term are not seen either.

import { CONSTANTS, CONSTANT_UNITS } from '../constants';
import { AT_ONE_HERTZ, DERIVED_QUANTITIES, namespaceUnit } from '../namespace';
import { functionUnits, parse, type ExprNode, type SyntaxProblem } from './index';
import { printExpr } from './print';
import {
  NONE,
  UNITS,
  equal,
  own,
  plainLetters,
  symbolUnit,
  ten,
  times,
  type Powers,
} from './symbols';

/** What is known of the unit of a value. */
export interface UnitRead {
  readonly powers: Powers;
  /** The number itself, where the value is made of typed numbers alone: it takes the unit of
   *  whatever it is added to or compared with. */
  readonly number?: number;
  /** The names and the numbers in it whose unit nobody states, each read as a pure number. */
  readonly unstated: readonly string[];
  /** What its unit is multiplied by in each other reading, which is as good as the first. A typed
   *  power of ten can convert a prefix, so `V_od*1e3` can be V_od in mV. A noise density at 1 Hz
   *  can stand for its product with that 1 Hz (AT_ONE_HERTZ). */
  readonly others?: readonly Powers[];
  /** The unit as the sheet writes it, where the value is one name that states its unit. */
  readonly said?: string;
}

const PURE: UnitRead = { powers: NONE, unstated: [] };

const UNIT_CACHE = new Map<string, Powers | undefined>();

/** The powers a unit's spelling stands for (`V/sqrt(Hz)`, `fF/µm`, `Ω`), or undefined for one that
 *  is not known. */
function powersOf(unit: string): Powers | undefined {
  if (UNIT_CACHE.has(unit)) return UNIT_CACHE.get(unit);
  const src = plainLetters(unit)
    .replace(/°(?!C)/g, 'deg')
    .replace(/%/g, 'percent')
    .replace(/√([A-Za-z]+)/g, 'sqrt($1)')
    .replace(/√\(/g, 'sqrt(')
    .replace(/²/g, '^2')
    .replace(/·/g, '*');
  let known = true;
  let read: UnitRead | undefined;
  try {
    read = readUnit(parse(src), (name) => {
      const powers = symbolUnit(name);
      if (!powers) known = false;
      return powers && { powers, unstated: [] };
    }).unit;
  } catch {
    // a spelling that is no expression, such as `°C`, is a unit that is not known
  }
  const powers = known && read && !read.unstated.length ? read.powers : undefined;
  UNIT_CACHE.set(unit, powers);
  return powers;
}

/** What is known of the unit of `name`, which states `unit`: a name that states none, or one that
 *  is not known, is among the unstated ones. */
export function statedUnit(name: string, unit: string | undefined): UnitRead {
  const powers = typeof unit === 'string' && unit ? powersOf(unit) : undefined;
  return powers ? { powers, unstated: [], said: unit } : { powers: NONE, unstated: [name] };
}

/** The first eight different ones, so that a long chain of products stays short. */
const distinct = (all: readonly Powers[]): readonly Powers[] =>
  all.filter((x, i) => all.findIndex((y) => equal(x, y)) === i).slice(0, 8);

const readings = (u: UnitRead): Powers[] => [
  u.powers,
  ...(u.others ?? []).map((o) => times(u.powers, o)),
];

/** What is known of the unit of the quantity `key` of a device, which an expression reads as
 *  `name`. */
export function quantityUnit(name: string, key: string): UnitRead {
  const hertz = own(AT_ONE_HERTZ, key);
  const read = statedUnit(name, namespaceUnit(key));
  return hertz === undefined ? read : { ...read, others: [times(NONE, UNITS.Hz, hertz)] };
}

/** The unit of a value that states `stated` and is calculated in `found`: the stated one, with the
 *  other readings of the calculated one where the two agree in the first. */
export const statedOver = (stated: UnitRead, found: UnitRead | undefined): UnitRead =>
  found?.others && equal(found.powers, stated.powers)
    ? { ...stated, others: found.others }
    : stated;

/** Whether two values are in one unit: `same`, `differ` where that is proved, or the names and
 *  numbers whose missing unit leaves it open. */
export function compareUnits(a: UnitRead, b: UnitRead): 'same' | 'differ' | readonly string[] {
  if (a.number !== undefined || b.number !== undefined || equal(a.powers, b.powers)) return 'same';
  if (readings(a).some((x) => readings(b).some((y) => equal(x, y)))) return 'same';
  const open = [...new Set([...a.unstated, ...b.unstated])];
  return open.length ? open : 'differ';
}

/** Two values in different units that an expression adds, compares or passes to a function. */
export interface UnitClash {
  readonly how: 'add' | 'subtract' | 'compare' | 'parallel' | 'choose' | 'pass';
  readonly left: UnitRead;
  readonly right: UnitRead;
  /** The function that `left` is passed to, which reads `right` (`pass`). */
  readonly fn?: string;
}

/** What an expression says about units: its own (absent where it cannot be read), the first two
 *  units in it that do not match, and what leaves other pairs open. */
export interface ExpressionUnits {
  readonly unit?: UnitRead;
  readonly clash?: UnitClash;
  readonly open: readonly string[];
  /** Why the engine does not calculate the expression: it puts values that are not resistances in
   *  parallel with `||`. */
  readonly refused?: SyntaxProblem;
}

/** Whether a value can be in the unit `powers`, its prefix left aside. A typed number can be in any
 *  unit, and so can a value whose unit is not known. */
const canBeIn = (u: UnitRead | undefined, powers: Powers): boolean =>
  !u ||
  u.number !== undefined ||
  u.unstated.length > 0 ||
  readings(u).some((p) => equal([...p.slice(0, 5), 0], powers));

/** Why the `||` of `n` does not join the values `args`, or undefined where each can be a resistance.
 *  Capacitances and conductances in parallel add. */
function notInParallel(
  n: ExprNode & { type: 'CallExpression' },
  args: readonly (UnitRead | undefined)[],
): SyntaxProblem | undefined {
  const parts = n.arguments;
  const wrong = args.findIndex((a) => !canBeIn(a, UNITS.ohm));
  if (!n.infix || wrong < 0) return undefined;
  const { from: at, to } = n.infix;
  const only = 'The sign `||` is for resistances only';
  const all = (unit: Powers): boolean => args.every((a) => canBeIn(a, unit));
  const refused = all(UNITS.F) ? 'capacitances' : all(UNITS.S) ? 'conductances' : 'not-resistance';
  if (refused === 'not-resistance')
    return {
      at,
      to,
      refused,
      problem: `${only}, and \`${printExpr(parts[wrong])}\` is not a resistance.`,
    };
  const sum = parts.map(printExpr).join(' + ');
  return { at, to, refused, problem: `${only}, so write \`${sum}\`.`, use: [sum] };
}

/**
 * Whether a number in a product can only be a factor: a whole number up to 20, or a half, as in
 * `2*pi`, `4*k*T`, `20*log10(x)` and `0.5*x`. Any other one can be a quantity that the author typed
 * without its unit, such as `W/1e-6` (1 µm) or `4*k*300` (300 K).
 */
const onlyFactor = (v: number): boolean => Math.abs(v) <= 20 && Number.isInteger(2 * v);

/** A typed number, or what typed numbers alone give; `unstated` are the ones that could carry a
 *  unit. A power of ten among them can convert a prefix (`others`). */
function numberRead(number: number, unstated: readonly string[]): UnitRead {
  const k = Math.log10(number);
  const whole = Math.abs(k - Math.round(k)) < 1e-9;
  return {
    powers: NONE,
    number,
    unstated,
    ...(unstated.length && whole ? { others: [ten(-Math.round(k))] } : {}),
  };
}

const HOW: Readonly<Record<string, UnitClash['how']>> = {
  '+': 'add',
  '-': 'subtract',
  par: 'parallel',
};

/** The number that `op` gives on two typed numbers; NaN for an operator that is not arithmetic. */
const folded = (op: string, a: number, b: number): number =>
  op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a ** b;

/**
 * The unit of an expression. `resolve` gives what is known of the unit of a name. It returns
 * undefined for a name that it does not know, which is then a named constant or a value that
 * nothing can be said of.
 */
export function readUnit(
  node: ExprNode,
  resolve: (name: string) => UnitRead | undefined,
): ExpressionUnits {
  let clash: UnitClash | undefined;
  let refused: SyntaxProblem | undefined;
  const open = new Set<string>();

  /** The one unit of two values that must have the same; `how` says what joins them. */
  const join = (
    left: UnitRead | undefined,
    right: UnitRead | undefined,
    how: UnitClash['how'],
    fn?: string,
  ): UnitRead | undefined => {
    if (!left || !right) return left ?? right;
    const found = compareUnits(left, right);
    if (found === 'differ') {
      clash ??= { how, left, right, ...(fn ? { fn } : {}) };
      return undefined;
    }
    if (found !== 'same') {
      for (const n of found) open.add(n);
      return !left.unstated.length ? left : !right.unstated.length ? right : undefined;
    }
    if (left.number !== undefined) return right;
    if (right.number !== undefined || !left.unstated.length) return left;
    return right.unstated.length
      ? { ...left, unstated: [...left.unstated, ...right.unstated] }
      : right;
  };

  /** The other readings of a power of `a`. The corner of a flicker noise that falls as 1/f^ef is
   *  1 Hz times `(sfl/sth)^(1/ef)`, so a power of such a ratio can also be in Hz. */
  const othersOf = (a: UnitRead, k?: number): { others?: readonly Powers[] } => {
    if (!a.others) return {};
    const corner = equal(a.powers, NONE) && a.others.some((o) => o[2] !== 0);
    return {
      others: [
        ...(k === undefined ? [] : a.others.map((o) => times(NONE, o, k))),
        ...(corner ? [UNITS.Hz] : []),
      ],
    };
  };
  const power = (a: UnitRead, k: number): UnitRead =>
    a.number !== undefined
      ? numberRead(a.number ** k, a.unstated)
      : { powers: times(NONE, a.powers, k), unstated: a.unstated, ...othersOf(a, k) };

  const call = (n: ExprNode & { type: 'CallExpression' }): UnitRead | undefined => {
    const fn = n.callee.type === 'Identifier' ? n.callee.name : '';
    const args = n.arguments.map(read);
    const [first] = args;
    refused ??= notInParallel(n, args);
    switch (fn) {
      case 'sqrt':
        return first && power(first, 0.5);
      case 'abs':
        return first;
      case 'min':
      case 'max':
      case 'par':
        return args.reduce((a, b) => join(a, b, HOW[fn] ?? 'compare'));
      case 'sign':
        return PURE;
      case 'atan':
      case 'exp':
      case 'dB':
      case 'deg':
        join(first, PURE, 'pass', fn);
        return { powers: NONE, unstated: first?.unstated ?? [] };
      case 'ln':
      case 'log10': {
        // The log of a value with a unit is a number that only a second log can make sense of, as
        // in log10(f2) - log10(f1).
        const of = n.arguments[0];
        const said = `${fn}(${of?.type === 'Identifier' ? of.name : '…'})`;
        const pure = !first || equal(first.powers, NONE);
        return { powers: NONE, unstated: pure ? (first?.unstated ?? []) : [said] };
      }
    }
    const units = functionUnits(fn);
    if (!units) return undefined;
    units.args.forEach((unit, i) => {
      if (unit !== undefined) join(args[i], statedUnit(fn, unit), 'pass', fn);
    });
    const at = (name: string): UnitRead | undefined => {
      const arg = /^arg(\d+)$/.exec(name);
      if (arg) return args[Number(arg[1]) - 1];
      const powers = symbolUnit(name);
      return powers && { powers, unstated: [] };
    };
    return readUnit(parse(units.result), at).unit;
  };

  const read = (n: ExprNode): UnitRead | undefined => {
    switch (n.type) {
      case 'Literal':
        return typeof n.value !== 'number'
          ? PURE
          : numberRead(n.value, onlyFactor(n.value) ? [] : [n.raw]);
      case 'Identifier': {
        const known = resolve(n.name);
        if (known || !Object.prototype.hasOwnProperty.call(CONSTANTS, n.name)) return known;
        const unit = own(CONSTANT_UNITS, n.name);
        return unit === undefined
          ? { powers: NONE, number: CONSTANTS[n.name], unstated: [] }
          : statedUnit(n.name, unit);
      }
      case 'UnaryExpression': {
        const a = read(n.argument);
        if (n.operator === 'not') return PURE;
        return a?.number !== undefined && n.operator === '-' ? { ...a, number: -a.number } : a;
      }
      case 'BinaryExpression': {
        const a = read(n.left);
        const b = read(n.right);
        const op = n.operator;
        if (op === 'and' || op === 'or') return PURE;
        if (!'+-*/^'.includes(op)) {
          join(a, b, 'compare');
          return PURE;
        }
        if (a?.number !== undefined && b?.number !== undefined)
          return numberRead(folded(op, a.number, b.number), [...a.unstated, ...b.unstated]);
        if (op === '+' || op === '-') return join(a, b, HOW[op]);
        if (!a || !b) return undefined;
        if (op === '^')
          return b.number !== undefined
            ? power(a, b.number)
            : equal(a.powers, NONE)
              ? { powers: NONE, unstated: a.unstated, ...othersOf(a) }
              : undefined;
        const k = op === '*' ? 1 : -1;
        const { others = [NONE] } = a;
        return {
          powers: times(a.powers, b.powers, k),
          unstated: [...a.unstated, ...b.unstated],
          ...(a.others || b.others
            ? {
                others: distinct(
                  others.flatMap((x) => (b.others ?? [NONE]).map((y) => times(x, y, k))),
                ),
              }
            : {}),
        };
      }
      case 'ConditionalExpression':
        read(n.test);
        return join(read(n.consequent), read(n.alternate), 'choose');
      case 'CallExpression':
        return call(n);
      default:
        return undefined;
    }
  };

  const unit = read(node);
  return {
    ...(unit ? { unit } : {}),
    ...(clash ? { clash } : {}),
    open: [...open],
    ...(refused ? { refused } : {}),
  };
}

/** The shortest spelling of each unit made of one or two of the common ones, by its powers. The
 *  units of the derived quantities come before the ones that are only combinations. */
let spellings: Map<string, string> | undefined;
const keyOf = (p: Powers): string => p.map((x) => Math.round(x * 1e6) / 1e6 + 0).join();
function spellingOf(p: Powers): string | undefined {
  if (!spellings) {
    const made = new Map<string, string>();
    const add = (unit: string): void => {
      const powers = powersOf(unit);
      if (powers && !made.has(keyOf(powers))) made.set(keyOf(powers), unit);
    };
    const us = ['V', 'A', 'S', 'ohm', 'F', 'Hz', 's', 'm', 'C', 'K'];
    for (const u of [...us, 'W', 'H', 'J']) add(u);
    for (const q of DERIVED_QUANTITIES) add(q.unit);
    for (const u of ['A^2/Hz', 'A/V^2']) add(u);
    const pairs = (spell: (u: string, v: string) => string): void => {
      for (const u of us) for (const v of us) if (u !== v) add(spell(u, v));
    };
    for (const u of us) add(`1/${u}`);
    pairs((u, v) => `${u}/${v}`);
    for (const u of us) add(`${u}^2`);
    pairs((u, v) => `${u}*${v}`);
    for (const u of us) add(`sqrt(${u})`);
    pairs((u, v) => `${u}^2/${v}`);
    pairs((u, v) => `${u}/${v}^2`);
    pairs((u, v) => `${u}/sqrt(${v})`);
    for (const u of us) add(`1/${u}^2`);
    spellings = made;
  }
  return spellings.get(keyOf(p));
}

/** A unit as a sheet writes it: as the sheet states it where it does, else its shortest spelling
 *  (`S`, `V/sqrt(Hz)`); `1` for a pure number. */
export function unitSpelling(u: UnitRead): string {
  if (u.said) return u.said;
  const n = u.powers[5];
  const rest = times(u.powers, ten(1), -n);
  const spelled = equal(rest, NONE)
    ? '1'
    : (spellingOf(rest) ??
      ['V', 'A', 's', 'm', 'K']
        .flatMap((b, i) =>
          rest[i] ? [rest[i] === 1 ? b : `${b}^${Number(rest[i].toFixed(2))}`] : [],
        )
        .join('*'));
  return n ? `10^${Number(n.toFixed(2))}*${spelled}` : spelled;
}
