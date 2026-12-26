// Every place of a sheet that holds an expression. The unit check, the list of the names that a sheet
// reads and the search for unread equations go through this one list, so a key that holds an expression
// joins it in the edit that adds the key.
//
// Pure; zero DOM.

import { namespaceUnit } from '../namespace';
import {
  asLines,
  belowOf,
  inNamesOfSheet,
  isLine,
  headroomLabel,
  leastHeadroomsOf,
  membersOf,
  ownLine,
  placeOf,
  type LinedSheet,
  type LinedVar,
  type TransistorLine,
  EMPTY_VOLTAGE,
  FINGER,
} from './lines';
import {
  ELEMENT_UNITS,
  constrained,
  holds,
  isObject,
  torn,
  type SheetCheck,
  type SheetDoc,
  type SheetEquation,
  type SheetVar,
} from './types';

/** What the unit of an authored expression must agree with (see ExpressionSite). `unit` is absent
 *  where the entry states none. */
export type SiteUnit =
  /** The unit that an equation declares for its own value. */
  | { readonly kind: 'declared'; readonly unit?: string }
  /** The unit of what the value is given to. */
  | { readonly kind: 'needed'; readonly unit?: string }
  /** The two expressions are compared with each other, in `unit` where the entry states one. */
  | { readonly kind: 'sides'; readonly unit?: string }
  /** Nothing outside the expression: `hold`, and an override of a param nobody can read yet. */
  | { readonly kind: 'none' };

/** One place of a sheet that holds an expression, or the two sides of one relation. */
export interface ExpressionSite {
  readonly exprs: readonly string[];
  /** The entry that holds it, as a finding locates it. */
  readonly location: string;
  /** What the value is, in a sentence: `Rout`, `I_D of in`, `node out`. */
  readonly what: string;
  readonly unit: SiteUnit;
  /** Whether it is read before the sizing of the sheet's transistor, as a statement of that
   *  transistor and what the sheet sets for a block are. */
  readonly beforeSizing?: true;
  /** Whether no result says that it gives no number, so validation says so. */
  readonly unsaid?: true;
  /** The equation or the requirement that the place is of, where it is of one. */
  readonly equation?: SheetEquation;
  readonly requirement?: Pick<SheetCheck, 'id' | 'kind'>;
}

/**
 * Every place of a sheet that holds an expression which is written in the names of that sheet: what it
 * states about its own transistor and about each transistor of a file that has no small sheets, each
 * least headroom, the params that an expression gives, the constrained and solved ones, the equations,
 * both sides of every check and of what the design must reach, what it sets for each member, each
 * setting of a range end, the two ends of each axis, each imposed level, and each element value and
 * analysis frequency that is an expression. What is inside a member is a place of that member.
 */
export function expressionSites(from: SheetDoc | LinedSheet): ExpressionSite[] {
  const sheet = asLines(from);
  const out: ExpressionSite[] = [];
  // A persisted document may carry the wrong shape, which validation names.
  const entries = <T>(list: readonly T[] | undefined) =>
    (Array.isArray(list) ? list.filter(isObject) : []) as Extract<T, object>[];
  const add = (location: string, what: string, unit: SiteUnit, ...exprs: string[]): void =>
    void out.push({ exprs, location, what, unit });
  const needed = (unit: string | undefined): SiteUnit => ({ kind: 'needed', unit });
  /** The unit that the value `name` among `params` needs; none where there is no such value to read. */
  const ofParam = (params: readonly SheetVar[] | undefined, name: string): SiteUnit => {
    const p = entries(params).find((q) => q.name === name);
    return p ? needed(p.unit) : { kind: 'none' };
  };
  const beforeSizing = true;
  /** What a line states, each quantity named by `what`. */
  const stated = (line: TransistorLine, location: string, what: (k: string) => string): void => {
    for (const [k, s] of Object.entries(line.states))
      if (typeof s?.written === 'string')
        out.push({
          exprs: [s.written],
          location,
          what: what(k),
          unit: needed(namespaceUnit(k)),
          beforeSizing,
        });
  };
  const own = ownLine(sheet);
  if (own) stated(own, 'givens', (k) => k);
  for (const requirement of leastHeadroomsOf(sheet)) {
    const { id, min, of } = requirement;
    const what = headroomLabel(of ? [of.name] : []);
    out.push({ exprs: [min], location: id, what, unit: needed('V'), requirement });
  }
  if (typeof sheet.Wf === 'string')
    add('givens', 'finger width', needed(namespaceUnit(FINGER)), sheet.Wf);
  for (const p of entries<LinedVar>(sheet.params)) {
    if (p.expr !== undefined) add(p.name, `value of ${p.name}`, needed(p.unit), p.expr);
    const relation = `relation of ${p.name}`;
    if (constrained(p))
      add(p.name, relation, { kind: 'sides' }, p.designConstraint.lhs, p.designConstraint.rhs);
    if (torn(p)) add(p.name, relation, needed(p.unit), p.solveFor);
    if (holds(p)) add(p.name, `hold of ${p.name}`, { kind: 'none' }, p.hold);
  }
  for (const equation of entries(sheet.equations)) {
    const { name, unit, expr } = equation;
    const declared: SiteUnit = { kind: 'declared', unit };
    out.push({ exprs: [expr], location: name, what: name, unit: declared, equation });
  }
  for (const requirement of entries(sheet.checks)) {
    const { id, label, unit, lhs, rhs } = requirement;
    const sides: SiteUnit = { kind: 'sides', unit };
    out.push({ exprs: [lhs, rhs], location: id, what: label ?? id, unit: sides, requirement });
  }
  for (const [left, right] of Object.entries(sheet.required ?? {}))
    add(left, `required ${left}`, { kind: 'sides' }, left, right);
  const members = membersOf(sheet);
  for (const m of members) {
    const at = belowOf(m);
    for (const [k, v] of Object.entries(m.params ?? {})) {
      const [what, unit] = [`${k} of ${m.name}`, ofParam(at && placeOf(at).params, k)];
      out.push({ exprs: [v], location: m.name, what, unit, beforeSizing });
    }
    if (!isLine(m) || !inNamesOfSheet(m)) continue;
    const location = `${m.name}.givens`;
    stated(m, location, (k) => `${k} of ${m.name}`);
    if (typeof m.Wf === 'string') {
      const [what, unit] = [`${FINGER} of ${m.name}`, needed(namespaceUnit(FINGER))];
      out.push({ exprs: [m.Wf], location, what, unit, beforeSizing });
    }
  }
  for (const e of entries(sheet.operatingRange))
    for (const [k, v] of Object.entries(e.set ?? {}))
      add(e.name, `${k} at ${e.name}`, ofParam(sheet.params, k), v);
  for (const a of entries(sheet.operatingAxes))
    add(a.param, `range of ${a.param}`, ofParam(sheet.params, a.param), a.lo, a.hi);
  /** A place that no item of the result is about. */
  const addUnsaid = (location: string, what: string, unit: string, expr: unknown): void => {
    if (typeof expr === 'string')
      out.push({ exprs: [expr], location, what, unit: needed(unit), unsaid: true });
  };
  const levels: unknown = sheet.levels;
  if (isObject(levels))
    for (const [k, v] of Object.entries(levels))
      if (v !== EMPTY_VOLTAGE) addUnsaid(k, `node ${k}`, 'V', v);
  for (const e of entries(sheet.elements))
    addUnsaid(e.name, `component ${e.name}`, ELEMENT_UNITS[e.kind], e.value);
  for (const a of entries(sheet.analyses)) addUnsaid(a.name, `frequency of ${a.name}`, 'Hz', a.at);
  for (const s of [sheet, ...members].flatMap((d) => entries(d.simplifications)))
    addUnsaid('simplifications', 'vds of the simplification', 'V', s.vds);
  return out;
}

/** Every expression that a sheet writes, in one list (see expressionSites). */
export const docExpressions = (sheet: SheetDoc | LinedSheet): string[] =>
  expressionSites(sheet).flatMap((s) => s.exprs);
