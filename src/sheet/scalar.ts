// One expression of a sheet as one number: its value in a scope, or none, with a finding that says
// why. Pure; zero DOM.

import { compileExpr } from '../derive';
import { refusal, scalarScope, namesOf } from '../expr';
import type { QAWarning, Scope, Value } from '../types';
import type { CircuitLevel } from './circuit';
import type { Said } from './relations';
import type { SheetTree } from './structure';
import { isConstantName } from './types';
import { refusalAt } from './units';

/** For a reading whose failure is said elsewhere. */
export const NO_WARN = (): void => {};

export const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The scope that the expressions of one level read. */
interface SheetScope extends Scope {
  /** The names that the level gives a meaning of its own and that are also a constant's: such a name
   *  is the level's, so where it has no number, what reads it has none either, and never reads the
   *  constant in its place. */
  readonly named?: readonly string[];
  /** Why the engine refuses an expression that parses (refusalAt). */
  readonly refused?: (src: string) => string | undefined;
}

export const sheetScope = (
  tree: Pick<SheetTree, 'meaning'>,
  { path, place, names }: Pick<CircuitLevel, 'path' | 'place' | 'names'>,
  values: Record<string, number>,
): SheetScope => {
  const own = [...place.params, ...place.equations].map((x) => x.name);
  const named = [...own, ...(names?.gives ?? [])].filter(isConstantName);
  return {
    ...scalarScope(values),
    ...(named.length ? { named } : {}),
    refused: (src) => refusalAt(tree, src, path)?.problem,
  };
};

/** An expression that is nothing but a decimal number — exactly the spellings `String` emits
 *  for a finite value, plus a leading sign. Deliberately narrower than `Number`, which also
 *  accepts hex, binary and `Infinity` literals the expression grammar need not share. */
export const NUMERIC_LITERAL = /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * Compile + evaluate one expression to a scalar against `scope`, or undefined when it
 * cannot resolve (parse error, an undeclared free name, an eval error, or — defensively
 * — an array result, which a scalar-only sheet scope never actually produces). Pushes a
 * warning for each failure. A finite-but-`Infinity`/`NaN` numeric result IS returned so
 * the caller can classify it (an equation drops it; a check side surfaces as `na`).
 */
export function evalScalar(
  src: string,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  where: string,
): number | undefined {
  // A bare number is its own value: it compiles to itself and has no free names, so the whole
  // path below is a no-op for it. Worth short-circuiting because a design with fixed sizes states
  // each size as such a number (sized.ts), and each one would be a permanent entry in the compile
  // memo that can never be hit again. Anything the
  // pattern does not cover — a non-decimal spelling, a value that overflows to infinity — falls
  // through to the parser, which stays the authority on what the grammar accepts.
  if (NUMERIC_LITERAL.test(src)) {
    const lit = Number(src);
    if (Number.isFinite(lit)) return lit;
  }
  const { named, refused } = scope as SheetScope;
  let compiled;
  try {
    compiled = compileExpr(src);
    const why = refused?.(src);
    if (why) throw refusal(why);
  } catch (e) {
    warn({
      rule: 'sheet-parse',
      severity: 'error',
      message: `${where}: ${msg(e)}`,
      location: where,
    });
    return undefined;
  }
  for (const n of named ? namesOf(src) : compiled.names) {
    if (
      !Object.prototype.hasOwnProperty.call(values, n) &&
      (!isConstantName(n) || named?.includes(n))
    ) {
      warn({
        rule: 'sheet-undeclared',
        severity: 'warning',
        message: `${where}: "${n}" is not defined`,
        location: where,
        symbol: n,
      });
      return undefined;
    }
  }
  let v: Value;
  try {
    v = compiled.eval(scope);
  } catch (e) {
    warn({
      rule: 'sheet-eval',
      severity: 'warning',
      message: `${where}: ${msg(e)}`,
      location: where,
    });
    return undefined;
  }
  if (v instanceof Float64Array) {
    // defensive — the sheet scope is scalar-only, so this never fires, but
    // the engine's Value type allows arrays, so we refuse one rather than mis-read it.
    warn({
      rule: 'sheet-array',
      severity: 'warning',
      message: `${where}: expression is array-valued, expected a scalar`,
      location: where,
    });
    return undefined;
  }
  return v;
}

/** evalScalar for a value that has to be a finite number: undefined for one that did not resolve,
 *  and for one that resolved to infinity or NaN, which the caller then refuses in its own words. */
export function evalFinite(
  src: string,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  where: string,
): number | undefined {
  const v = evalScalar(src, values, scope, warn, where);
  return v !== undefined && Number.isFinite(v) ? v : undefined;
}

/** The value of an expression whose names stand for unknowns, or undefined where one of them has no number. */
export function evalBound(
  { expr, binds }: Pick<Said, 'expr' | 'binds'>,
  numberOf: (id: string) => number | undefined,
): number | undefined {
  const values = Object.fromEntries(
    Object.entries(binds).flatMap(([name, id]) => {
      const x = numberOf(id);
      return x === undefined ? [] : [[name, x]];
    }),
  );
  return evalScalar(expr, values, scalarScope(values), NO_WARN, '');
}
