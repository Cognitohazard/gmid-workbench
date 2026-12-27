// The voltages that a sheet writes, as linear forms over its params and the quantities of its
// transistors, with their signs as differences between two nodes. What gives each node its voltage
// (voltages.ts) and the check of what the wiring states twice (wiring.ts) read these forms. A form
// holds what a statement says, not how it is spelt, so `VDD - (VDD - V_x)` and `V_x` are one form.
// Pure; zero DOM.

import type { DeviceTable, Scope } from '../types';
import { compileExpr } from '../derive';
import { CONSTANTS } from '../constants';
import { prefixAt } from './flat';
import { atomPoly, normalizeSrc, parseExpr, type Poly } from './linear';
import {
  FINGER,
  passedTo,
  placeOf,
  type LinedSheet,
  type Member,
  type TransistorLine,
} from './lines';
import type { Level } from './meaning';
import type { SheetTree } from './structure';
import { GROUND, META_PUBLISHED } from './types';
import { capacitanceId, type TerminalSigns } from './voltages';

/** Whether a quantity of a transistor is a voltage between two of its terminals. */
const isBiasVoltage = (name: string): boolean => name === 'vgs' || name === 'vds' || name === 'vsb';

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

/** A sheet or a transistor in a tree, with the entry that places it in the sheet above it. */
export interface Placed {
  readonly at: LinedSheet | TransistorLine;
  readonly member?: Member;
  readonly parent?: Placed;
}

/** The number that follows from the typed values alone, for an expression that is read at `from`. Undefined
 *  where it reads a value that the tool finds or that a table gives. */
export function typedNumber(src: unknown, from: Placed): number | undefined {
  const { at, member, parent } = from;
  const { params, equations } = placeOf(at);
  const known = new Map<string, number | undefined>();
  const read = (expr: unknown): number | undefined => valueIn(expr, { resolve: numberOf });
  const numberOf = (name: string): number | undefined => {
    const set = member && passedTo(member, name);
    const param = params.find((p) => p.name === name);
    const equation = equations.find((q) => q.name === name);
    if (!param && !equation) return undefined;
    if (!known.has(name)) {
      // An expression that reads itself has no number.
      known.set(name, undefined);
      if (set !== undefined) known.set(name, parent && typedNumber(set, parent));
      else if (!param?.open)
        known.set(name, read(param ? (param.expr ?? param.value) : equation!.expr));
    }
    const number = known.get(name);
    // What reads it has no number either, also where it stands in a condition. A constant of this name does not
    // count.
    if (number === undefined) throw new RangeError(`${name} has no number`);
    return number;
  };
  return read(src);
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
}

/** The expression that `src`, read at `at`, comes from. */
export function sourceOf(src: string, at: Level): VoltageSource {
  const node = parseExpr(src);
  const over = node?.type === 'Identifier' ? overrideOf(at, node.name) : undefined;
  return over !== undefined && at.parent && node?.type === 'Identifier'
    ? sourceOf(over, at.parent)
    : { src, at };
}

/** What the line of a transistor types for one of its quantities, as its table states it. A sheet file
 *  gives the gate and drain voltages of a p-channel transistor by their size, with either sign, because
 *  the transistor never conducts backwards. One that conducts both ways has them with their sign, from the drawn
 *  source. The V_DS that a simplification types is a size for a transistor of either type, so one number holds for a
 *  whole sheet. */
export function typedOf(
  line: TransistorLine,
  key: string,
  axis: 1 | -1 | undefined,
): string | undefined {
  const { expr, at } = line.states[key] ?? {};
  const isSize = (key === 'vgs' || key === 'vds') && (line.polarity === 'p' || at !== undefined);
  if (!isSize || !axis || !expr?.trim()) return expr;
  if (line.bothWays && at === undefined) return axis < 0 ? expr : `-(${expr})`;
  return `${axis < 0 ? '-' : ''}abs(${expr})`;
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
  { ids, scalarsStay = false }: FormOptions = {},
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
  /** `post` says whether the level's transistor is sized where the expression is read. */
  const srcIn = (src: string, at: Level, post = true): Poly =>
    normalizeSrc(src, (n) => resolve(n, at, post));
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
        ? guarded(spelt, () => srcIn(over, at.parent as Level, false))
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
      const given = at.line?.states[name]?.expr;
      return isBiasVoltage(name) && typeof given === 'string'
        ? guarded(`${spelt}#`, () => srcIn(given, at, false))
        : atom(spelt, 'd:');
    }
    // A finger width is a number that the table of its transistor is selected by.
    if (kind === 'value' && name === FINGER) return atomPoly(`scalar(${spelt})`);
    // Neither a constant nor a name of the sheet: an unresolved term (see Resolver).
    if (kind === 'nothing' || !hasConstant(name)) return atomPoly(`unresolved(${spelt})`);
    return scalarsStay && META_PUBLISHED.has(name) ? atomPoly(`scalar(${spelt})`) : undefined;
  };
  return { srcIn };
}

/** The expression a parent sets for the param `name` of a level (see passedTo). */
const overrideOf = (at: Level, name: string): string | undefined =>
  at.member && passedTo(at.member, name);

/** Whether `name` is a physical constant of the expression scope. */
const hasConstant = (name: string): boolean =>
  Object.prototype.hasOwnProperty.call(CONSTANTS, name);
