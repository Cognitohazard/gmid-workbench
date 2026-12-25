// The voltages that a sheet writes, as linear forms over its params and the quantities of its
// transistors, with their signs as differences between two nodes. What gives each node its voltage
// (voltages.ts) and the check of what the wiring states twice (wiring.ts) read these forms. A form
// holds what a statement says, not how it is spelt, so `VDD - (VDD - V_x)` and `V_x` are one form.
// Pure; zero DOM.

import type { DeviceTable, Scope } from '../types';
import { compileExpr } from '../derive';
import type { ExprNode as Node } from '../expr';
import { CONSTANTS } from '../constants';
import { prefixAt } from './flat';
import {
  add,
  atomPoly,
  constPoly,
  constantOf as constantValue,
  normalize,
  normalizeSrc,
  parseExpr,
  scale,
  selectorRoot,
  type Poly,
} from './linear';
import {
  AXIS_GIVENS,
  FINGER,
  inNamesOfSheet,
  isSelector,
  passedTo,
  type TransistorLine,
} from './lines';
import type { Level, SheetTree } from './structure';
import { GROUND, META_PUBLISHED } from './types';
import { capacitanceId, type TerminalSigns } from './voltages';

/** The value of an expression, or of a number, in a scope; undefined where it is neither, does not
 *  evaluate, or is not finite. */
export function valueIn(src: unknown, scope: Scope): number | undefined {
  try {
    const v = typeof src === 'string' ? compileExpr(src).eval(scope) : src;
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Each table's axis directions by axis name, worked out once per table (see axisDirection). */
const AXIS_DIRECTION = new WeakMap<DeviceTable, Map<string, 1 | -1 | undefined>>();

/** The direction of a table's axis `name`: +1 where it holds no negative value, -1 where it holds
 *  no positive one (a signed p export), undefined where it holds both or is absent. */
export function axisDirection(table: DeviceTable, name: string): 1 | -1 | undefined {
  let byAxis = AXIS_DIRECTION.get(table);
  if (!byAxis) AXIS_DIRECTION.set(table, (byAxis = new Map()));
  if (byAxis.has(name)) return byAxis.get(name);
  const values = table.grid.axes.find((a) => a.name === name)?.values;
  let dir: 1 | -1 | undefined;
  if (values?.length) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    dir = lo >= 0 ? 1 : hi <= 0 ? -1 : undefined;
  }
  byAxis.set(name, dir);
  return dir;
}

/** Which way the two bias axes of a table run that give a transistor its physical voltages. */
interface AxisDirections {
  /** The vgs axis: +1 where it holds no negative value, -1 where it holds no positive one (a signed p
   *  export); absent where it holds both. */
  axis?: 1 | -1;
  /** The vsb axis, read on its own, because a signed p export can store vgs and vds negative and vsb
   *  positive: -1 where it holds a negative value, a signed axis that follows the vgs one. Else +1, a
   *  magnitude: the body is above the source for a p device, and below it for an n device. */
  bodyAxis: 1 | -1;
}

/** The directions of a table's bias axes (AxisDirections). */
export function axesOf(table: DeviceTable | undefined): AxisDirections {
  if (!table) return { bodyAxis: 1 };
  const axis = axisDirection(table, 'vgs');
  const signed = table.grid.axes.some((a) => a.name === 'vsb') && axisDirection(table, 'vsb') !== 1;
  return { ...(axis !== undefined ? { axis } : {}), bodyAxis: signed ? -1 : 1 };
}

/** Where a voltage of a transistor is written, followed up through each param that a parent sets. */
export interface VoltageSource {
  readonly src: string;
  readonly at: Level;
  readonly place: string;
}

/** The expression that `src`, read at `at`, comes from. */
export function sourceOf(src: string, at: Level, place: string): VoltageSource {
  const node = parseExpr(src);
  const over = node?.type === 'Identifier' ? overrideOf(at, node.name) : undefined;
  return over !== undefined && at.parent && node?.type === 'Identifier'
    ? sourceOf(over, at.parent, overridePlace(at, node.name))
    : { src, at, place };
}

/** What a voltage of a transistor stands for on a table whose vgs axis runs `axis`. A declared
 *  axis-sign selector (SheetVar.convention) that multiplies the whole expression is that direction,
 *  because the table sets it. */
export function axisPoly(
  sym: Forms,
  axis: 1 | -1 | undefined,
  { src, at, place }: VoltageSource,
): Poly {
  const node = parseExpr(src);
  const root =
    node &&
    selectorRoot(node, (n) =>
      isSelector(
        at,
        at.params.find((q) => q.name === n),
      ),
    );
  if (root && axis)
    return sym.keyed(scale(sym.fromNode(root.inner, at, false), axis * root.sign), place);
  return sym.srcIn(src, at, place, false);
}

/** What the line of a transistor types for one of its quantities, as its table states it. A sheet file
 *  gives the gate and drain voltages of a p-channel transistor by their size, with either sign, because
 *  the transistor never conducts backwards. The V_DS that a simplification types is a size for a transistor
 *  of either type, so one number holds for a whole sheet. */
export function typedOf(
  line: TransistorLine,
  key: string,
  axis: 1 | -1 | undefined,
): string | undefined {
  const { written, at } = line.states[key] ?? {};
  const isSize = (key === 'vgs' || key === 'vds') && (line.polarity === 'p' || at !== undefined);
  if (!isSize || !axis || !written?.trim() || !inNamesOfSheet(line)) return written;
  return `${axis < 0 ? '-' : ''}abs(${written})`;
}

/** The signs that turn the gate, drain and body voltages of the transistor `who`, as its table states
 *  them, into differences above its source (TerminalSigns), or why they cannot be read. A p device on a
 *  table in N-style convention stores magnitudes, so its differences are the negatives. A line that
 *  declares no channel type is read as n-channel. */
export function signsOf(
  polarity: 'n' | 'p' | undefined,
  directions: { readonly axis: 1 },
): TerminalSigns;
export function signsOf(
  polarity: 'n' | 'p' | undefined,
  directions: Partial<AxisDirections>,
  who?: string,
): TerminalSigns | string;
export function signsOf(
  polarity: 'n' | 'p' | undefined,
  { axis, bodyAxis = 1 }: Partial<AxisDirections>,
  who = '',
): TerminalSigns | string {
  if (polarity === 'p' && axis === undefined)
    return (
      `the wiring check leaves out ${who}, because it is p-channel and its table holds vgs of ` +
      `both signs. Load a table whose vgs runs one way`
    );
  if (polarity !== 'p' && axis === -1)
    return (
      `the wiring check leaves out ${who}, because it is n-channel and its table holds no positive ` +
      `vgs. Bind it to an n-channel table`
    );
  const m = polarity === 'p' && axis === 1 ? -1 : 1;
  // The body's direction, from the table's own vsb axis: a magnitude puts a p device's body
  // above its source and an n device's below it; a signed vsb axis follows the vgs one.
  const k = bodyAxis === -1 ? (-m as 1 | -1) : polarity === 'p' ? 1 : -1;
  return { m, k, axis };
}

/** How the voltages of a tree read as forms (formsOf). */
export type Forms = ReturnType<typeof formsOf>;

/** What the forms of a tree are read for. */
interface FormOptions {
  /** Filled with the unknown of the graph that each plain term stands for. */
  readonly ids?: Map<string, string>;
  /** Filled with a term for each place that writes a number: a number is then a decision of its own,
   *  and two places that write one value state it twice. */
  readonly literals?: Map<string, string>;
  /** The value of a named constant at a level: the one of its table, or null where that table is not
   *  known. */
  readonly constantAt?: (name: string, at: Level) => number | null | undefined;
  /** Whether a scalar of a table that has the name of a constant (`T`) stays a term. Its number is
   *  otherwise the constant's. */
  readonly scalarsStay?: boolean;
}

/**
 * Read an expression anywhere in the walk as a polynomial over canonical atoms — the normalization
 * the rank count needs. Each name stands for what the tree says that it stands for. A param of the
 * walk's own sheet is itself, and a param that a parent overrides is the override, read where the
 * parent writes it. Any other param is `block__name` along its path. A device quantity is the
 * device's (`vgs`, `block__vgs`), except a gate, drain or body voltage the device's givens state,
 * which is the stated expression. An equation, and anything else, is an opaque term. Constants fold.
 */
export function formsOf(
  tree: Pick<SheetTree, 'meaning'>,
  { ids, literals, constantAt, scalarsStay = false }: FormOptions = {},
) {
  const visiting = new Set<string>();
  const guarded = (key: string, read: () => Poly): Poly => {
    if (visiting.has(key)) return atomPoly(`cycle(${key})`);
    visiting.add(key);
    try {
      return read();
    } finally {
      visiting.delete(key);
    }
  };
  /** A named constant's value at a level: the table's, for a scalar the level's table gives (`T`,
   *  `UT`); null where that table is not resolved, so the value is not known; else the expression
   *  scope's. */
  const constantOf = (name: string, at: Level): number | null => {
    const v = constantAt?.(name, at);
    return v === undefined ? CONSTANTS[name] : v;
  };
  /** Whether `name`, read at a level, is a named constant rather than a name of the sheet. */
  const isConstant = (name: string, at: Level): boolean =>
    hasConstant(name) && tree.meaning(name, at.path).kind === 'value';
  /** One shared symbol per constant value: two values that agree within a relative 1e-12 are one,
   *  so rounding cannot part two spellings of the same constant. */
  const shared: { value: number; symbol: string }[] = [];
  /** The form of a parsed expression. Where numbers are decisions (`literals`), every named
   *  constant is folded to its number. Then the terms made only of named constants and numbers
   *  (`UT`, `10*UT`, `k*T/q*23`, `-UT*(-23)`) are summed and moved to one shared symbol keyed by
   *  their value: no decision of the designer's, the same wherever that value is written, so it
   *  cancels as a param's name does. A constant in a product or a quotient with anything else
   *  (`n*UT`) stays its number, and a term of numbers alone stays a number written here. */
  const fromNode = (node: Node, at: Level, post = true): Poly => {
    let p = normalize(node, (n) => resolve(n, at, post));
    if (!literals) return p;
    let total = 0;
    for (const t of constantTerms(node, (n) => isConstant(n, at))) {
      const v = constantValue(normalize(t.node, (n) => resolve(n, at, post)));
      if (v === undefined) return p;
      total += t.sign * v;
    }
    if (total === 0 || !Number.isFinite(total)) return p;
    let symbol = shared.find(
      (c) => Math.abs(c.value - total) <= 1e-12 * Math.max(Math.abs(c.value), Math.abs(total)),
    )?.symbol;
    if (symbol === undefined) {
      symbol = `${CONSTANT_SYMBOL}${shared.length}`;
      shared.push({ value: total, symbol });
    }
    literals.set(`constant ${symbol}`, symbol);
    p = add(
      p,
      new Map([
        ['', -total],
        [symbol, total],
      ]),
    );
    const left = p.get('');
    if (left !== undefined && Math.abs(left) <= 1e-12 * Math.abs(total)) p.delete('');
    return p;
  };
  /** `p` with its constant term read as a decision of its own, written at `place` (see
   *  repeatedStatements): one atom per place, so numbers written at two places never cancel. Only where
   *  the reader asked for it (`literals`); else `p` itself. */
  const keyed = (p: Poly, place: string | undefined): Poly => {
    const c = p.get('');
    if (!literals || place === undefined || c === undefined) return p;
    let atom = literals.get(place);
    if (atom === undefined) literals.set(place, (atom = `lit__${literals.size}`));
    const out = new Map(p);
    out.delete('');
    out.set(atom, c);
    return out;
  };
  /** `post` says whether the level's transistor is sized where the expression is read. */
  const srcIn = (src: string, at: Level, place?: string, post = true): Poly => {
    const node = parseExpr(src);
    return keyed(
      node ? fromNode(node, at, post) : normalizeSrc(src, (n) => resolve(n, at, post)),
      place,
    );
  };
  const resolve = (read: string, from: Level, post: boolean): Poly | undefined => {
    const { kind, name, at } = tree.meaning(read, from.path, post);
    const spelt = `${prefixAt(at)}${name}`;
    const atom = (as: string, id: string): Poly => {
      ids?.set(as, `${id}${at.path}${name}`);
      return atomPoly(as);
    };
    if (kind === 'param') {
      const over = overrideOf(at, name);
      return over !== undefined
        ? guarded(spelt, () => srcIn(over, at.parent as Level, overridePlace(at, name), false))
        : atom(spelt, 'p:');
    }
    if (kind === 'equation') return atom(`eq(${spelt})`, 'e:');
    if (kind === 'node') {
      if (name === GROUND) return new Map();
      ids?.set(`n:${name}`, `n:${name}`);
      return atomPoly(`n:${name}`);
    }
    if (kind === 'capacitance') {
      const id = capacitanceId(name);
      ids?.set(id, id);
      return atomPoly(id);
    }
    if (kind === 'device') {
      const given = at.line?.states[name]?.written;
      return (AXIS_GIVENS as readonly string[]).includes(name) && typeof given === 'string'
        ? guarded(`${spelt}#`, () => srcIn(given, at, givenPlace(at, name), false))
        : atom(spelt, 'd:');
    }
    // A finger width is a number that the table of its transistor is selected by.
    if (kind === 'value' && name === FINGER) return atomPoly(`scalar(${spelt})`);
    // Neither a constant nor a name of the sheet: an unresolved term (see Resolver).
    if (kind === 'nothing' || !hasConstant(name)) return atomPoly(`unresolved(${spelt})`);
    if (!literals)
      return scalarsStay && META_PUBLISHED.has(name) ? atomPoly(`scalar(${spelt})`) : undefined;
    // A table scalar that is a physical constant (`UT`, `T`) is the table's value of it, set by the
    // table and no decision of the designer's: its number, as a constant's is (see fromNode). One of
    // a table that is not resolved is not known: a term that reads it is not one the count can read.
    const v = constantOf(name, at);
    return v === null ? atomPoly(`unknown(${spelt})`) : constPoly(v);
  };
  return { srcIn, keyed, fromNode };
}

/** The expression a parent sets for the param `name` of a level (see passedTo). */
const overrideOf = (at: Level, name: string): string | undefined =>
  at.member && passedTo(at.member, name);

/** Where a parent's override of `name` is written: the block entry of the level. */
const overridePlace = (at: Level, name: string): string => `set ${at.path}${name}`;

/** Where a device's given `key` is written: the givens of the level. */
export const givenPlace = (at: Level, key: string): string => `given ${at.path}${key}`;

/**
 * The additive terms of an expression made only of named constants and numbers, with at least one
 * constant (`UT`, `10*UT`, `k*T/q*23`, `-UT*(-23)`), each with the sign the sum gives it.
 */
function constantTerms(
  node: Node,
  isConstant: (name: string) => boolean,
): { node: Node; sign: number }[] {
  const out: { node: Node; sign: number }[] = [];
  /** Whether a term reads only numbers and constants, and how many constants. */
  const only = (n: Node): number | undefined => {
    if (n.type === 'Literal') return typeof n.value === 'number' ? 0 : undefined;
    if (n.type === 'Identifier') return isConstant(n.name) ? 1 : undefined;
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+'))
      return only(n.argument);
    if (n.type === 'BinaryExpression' && ['*', '/', '^'].includes(n.operator)) {
      const a = only(n.left);
      const b = only(n.right);
      return a === undefined || b === undefined ? undefined : a + b;
    }
    return undefined;
  };
  const term = (n: Node, sign: number): void => {
    if (n.type === 'BinaryExpression' && (n.operator === '+' || n.operator === '-')) {
      term(n.left, sign);
      term(n.right, n.operator === '-' ? -sign : sign);
      return;
    }
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
      term(n.argument, n.operator === '-' ? -sign : sign);
      return;
    }
    if ((only(n) ?? 0) > 0) out.push({ node: n, sign });
  };
  term(node, 1);
  return out;
}

/** Whether `name` is a physical constant of the expression scope. */
const hasConstant = (name: string): boolean =>
  Object.prototype.hasOwnProperty.call(CONSTANTS, name);

/** The prefix of the shared symbol a named constant is read as where numbers are decisions. */
const CONSTANT_SYMBOL = 'const__';
