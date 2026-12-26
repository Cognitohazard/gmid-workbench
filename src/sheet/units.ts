// Whether the units of a sheet agree. Each expression of the sheet is read for its unit, from the
// units that the params, the equations, the device quantities and the constants state. The unit is
// then compared with the one that its entry declares or needs, or with the other side of a check.
//
// A difference is a warning only where it is proved. Where a value states no unit, the expression
// is listed as not checked instead (UnitsNotChecked). A difference changes no value and no verdict.
//
// One expression gives no number because of its units: `C1 || C2`, because `||` is for resistances
// (refusalAt).
//
// Decibels and ratios are both pure numbers, so the units of a requirement can agree where its two sides
// are in different scales. That is a warning too.

import {
  parse,
  functionRefusal,
  nameRefusal,
  refusal,
  syntaxAt,
  type SyntaxProblem,
} from '../expr';
import {
  compareUnits,
  quantityUnit,
  readUnit,
  statedOver,
  statedUnit,
  unitSpelling,
  type ExpressionUnits,
  type UnitClash,
  type UnitRead,
} from '../expr/units';
import { namespaceUnit } from '../namespace';
import { fewNames, spellUnit } from '../units';
import type { QAWarning } from '../types';
import { scaleOf, scaleOfUnit, type Scale } from './file/scale';
import { type LinedSheet } from './lines';
import { expressionSites, type ExpressionSite } from './sites';
import { namesOfSheet, type NameMeaning, type SheetNames } from './meaning';
import {
  MAX_BLOCK_DEPTH,
  childPath,
  isMadeName,
  splitProvide,
  type UnitsNotChecked,
  withDots,
} from './types';

/** What the units of one sheet show, its blocks left out. */
interface SheetUnits {
  readonly problems: readonly QAWarning[];
  readonly notChecked: readonly UnitsNotChecked[];
}

/** A unit in a sentence. */
const spelled = (u: UnitRead): string => spellUnit(unitSpelling(u)) || 'a pure number';
/** The unit that a value is in, in a sentence. */
const isIn = (u: UnitRead): string => `is ${spellUnit(unitSpelling(u)) ? 'in ' : ''}${spelled(u)}`;

/** Units that don't fit in one place of a sheet: inside an expression, between the two sides of a
 *  relation, between the scales of the two sides, or beside the unit that the place needs or declares. */
type UnitFault =
  | { readonly kind: 'inside'; readonly clash: UnitClash }
  | {
      readonly kind: 'sides' | 'needed' | 'declared';
      readonly left: UnitRead;
      readonly right: UnitRead;
    }
  | { readonly kind: 'scales'; readonly isLeft: boolean };

/** What a finding says of the units in the entry `what`: `x adds V and A`. */
function faultText(what: string, fault: UnitFault): string {
  if (fault.kind === 'inside') return clashText(what, fault.clash);
  if (fault.kind === 'scales')
    return `${what} compares ${fault.isLeft ? 'dB with a ratio' : 'a ratio with dB'}`;
  const { kind, left, right } = fault;
  if (kind === 'sides') return `${what} compares ${spelled(left)} with ${spelled(right)}`;
  return `${what} ${isIn(left)}, ${kind === 'needed' ? 'needs' : kind} ${spelled(right)}`;
}

/** The same in the few words that stand under the line or the field itself: `V plus A`. */
function faultWords(fault: UnitFault): string {
  if (fault.kind === 'inside') return clashWords(fault.clash);
  if (fault.kind === 'scales')
    return fault.isLeft ? 'dB compared with a ratio' : 'A ratio compared with dB';
  const [a, b] = [spelled(fault.left), spelled(fault.right)];
  return fault.kind === 'sides' ? `${a} compared with ${b}` : `This gives ${a}, not ${b}`;
}

/** What a clash inside an expression says of the entry `what`. */
function clashText(what: string, { how, left, right, fn }: UnitClash): string {
  const [a, b] = [spelled(left), spelled(right)];
  switch (how) {
    case 'add':
      return `${what} adds ${a} and ${b}`;
    case 'subtract':
      return `${what} subtracts ${b} from ${a}`;
    case 'compare':
      return `${what} compares ${a} with ${b}`;
    case 'parallel':
      return `${what} puts ${a} in parallel with ${b}`;
    case 'choose':
      return `${what} chooses between ${a} and ${b}`;
    case 'pass':
      return `${what} gives ${a} to ${fn}, which needs ${b}`;
  }
}

/** Two units inside an expression that don't fit, in a few words: `V plus A`. */
function clashWords({ how, left, right, fn }: UnitClash): string {
  const [a, b] = [spelled(left), spelled(right)];
  switch (how) {
    case 'add':
      return `${a} plus ${b}`;
    case 'subtract':
      return `${a} minus ${b}`;
    case 'compare':
      return `${a} compared with ${b}`;
    case 'parallel':
      return `${a} in parallel with ${b}`;
    case 'choose':
      return `${a} or ${b}`;
    case 'pass':
      return `${fn} takes ${b}, not ${a}`;
  }
}

/** Reads the unit of an expression that the level at `path` writes. `post` says whether the level's
 *  transistor is sized where the expression is read. */
type UnitReader = (expr: string, path: string, post?: boolean) => ExpressionUnits;

const READERS = new WeakMap<UnitTree, UnitReader>();
type UnitTree = Pick<SheetNames, 'meaning'>;

/** The reader of the units of one tree. An equation in which the units do not agree has no unit for
 *  what reads it, so one fault gives one warning. */
function unitReader(tree: UnitTree): UnitReader {
  const known = READERS.get(tree);
  if (known) return known;
  const equations = new Map<string, UnitRead | undefined>();

  const unitOfName = (name: string, path: string, post: boolean): UnitRead | undefined => {
    const m = tree.meaning(name, path, post);
    switch (m.kind) {
      case 'param': {
        const param = m.at.params.find((p) => p.name === m.name);
        // A number of a design that has no name in the sheet, such as a limit, takes the unit of the other
        // side where it states none.
        const isTyped = param?.unit === undefined && isMadeName(name);
        return isTyped && typeof param?.value === 'number'
          ? read(String(param.value), path).unit
          : statedUnit(name, param?.unit);
      }
      case 'equation':
        return unitOfEquation(m);
      case 'device':
        return quantityUnit(name, m.name);
      case 'node':
        return statedUnit(name, 'V');
      case 'capacitance':
        return statedUnit(name, 'F');
      case 'value':
        return undefined;
      case 'nothing':
        // On a sheet that sizes a device, this can be a column of the table.
        return path === '' && m.at.line && !splitProvide(name)
          ? statedUnit(name, undefined)
          : undefined;
    }
  };
  const read: UnitReader = (expr, path, post = true) => {
    try {
      return readUnit(parse(expr), (name) => unitOfName(name, path, post));
    } catch {
      return { open: [] }; // an expression that does not parse is reported where it is read
    }
  };
  function unitOfEquation({ name, at }: NameMeaning): UnitRead | undefined {
    const key = at.path + name;
    if (!equations.has(key)) {
      equations.set(key, undefined); // what an equation that reads itself finds
      const e = at.equations.find((q) => q.name === name);
      const found = e ? read(e.expr, at.path) : { open: [] };
      const stated = statedUnit(name, e?.unit);
      const wrong = found.clash || (found.unit && compareUnits(found.unit, stated) === 'differ');
      equations.set(
        key,
        wrong ? undefined : stated.unstated.length ? found.unit : statedOver(stated, found.unit),
      );
    }
    return equations.get(key);
  }
  READERS.set(tree, read);
  return read;
}

/** What the units of an expression show that a sheet writes itself. */
export const unitsOfExpression = (sheet: LinedSheet, expr: string): ExpressionUnits =>
  unitReader(namesOfSheet(sheet))(expr, '');

/** The unit that both sides of a relation of a sheet are in, from the first side whose names all state
 *  theirs. It is `1` for a pure number, such as the ratio of two currents. */
export function unitOfRelation(sheet: LinedSheet, ...sides: readonly string[]): string | undefined {
  const tree = namesOfSheet(sheet);
  for (const side of sides) {
    const unit = unitAt(tree, side, '');
    if (unit !== undefined) return unit;
  }
  return undefined;
}

/** The unit of an expression of the sheet at `path`, where every name in it states one. */
export function unitAt(tree: UnitTree, expr: string, path: string): string | undefined {
  const { unit, clash } = unitReader(tree)(expr, path);
  return unit && !clash && unit.number === undefined && !unit.unstated.length
    ? unitSpelling(unit)
    : undefined;
}

/** Why the engine gives no number for an expression that parses: a prefix or an operator in it is also
 *  a name of the sheet (nameRefusal), it calls a function that there is not, or it puts values that are not resistances in parallel with
 *  `||`. */
export const refusalAt = (
  tree: UnitTree,
  expr: string,
  path: string,
  post?: boolean,
): SyntaxProblem | undefined =>
  nameRefusal(expr, (n) => !NO_NAME.has(tree.meaning(n, path, post).kind)) ??
  functionRefusal(expr) ??
  (expr.includes('||') ? unitReader(tree)(expr, path, post).refused : undefined);
/** A constant is no name that a sheet gives, so `10k` stays 10 thousand. */
const NO_NAME: ReadonlySet<NameMeaning['kind']> = new Set(['value', 'nothing']);

/** An expression that is not read, as the sheet writes it, with the reason. */
export interface ExpressionProblem extends SyntaxProblem {
  readonly expression: string;
}

/** Why an expression that the level at `path` writes is not read: where its parser stops, or why the
 *  engine refuses it. */
export function problemAt(
  tree: SheetNames,
  expression: string,
  path: string,
  post?: boolean,
): ExpressionProblem | undefined {
  const found = refusalAt(tree, expression, path, post) ?? syntaxAt(expression);
  if (!found) return undefined;
  const { at, to, problem, use } = found;
  const place = (i: number): number => withDots(expression.slice(0, i)).length;
  return {
    ...found,
    expression: withDots(expression),
    problem: withDots(problem),
    ...(at === undefined ? {} : { at: place(at) }),
    ...(to === undefined ? {} : { to: place(to) }),
    ...(use && { use: use.map(withDots) }),
  };
}

/** problemAt for an expression that a sheet writes itself. */
export function expressionProblem(
  doc: LinedSheet | undefined,
  expression: string,
): ExpressionProblem | undefined {
  if (doc) return problemAt(namesOfSheet(doc), expression, '');
  const found = syntaxAt(expression);
  return found && { ...found, expression };
}

/**
 * Reads whether the result of an expression of the level at `path` is in decibels (scaleOf). A name has
 * the scale of the equation that gives it, else the scale of the unit that is stated for it. It has none
 * where neither says it.
 */
function scaleReader(tree: UnitTree): (expr: string, path: string) => Scale | undefined {
  const equations = new Map<string, Scale | undefined>();
  const ofUnit = (unit: string | undefined): Scale | undefined =>
    unit === undefined ? undefined : scaleOfUnit(unit);
  const read = (expr: string, path: string): Scale | undefined =>
    scaleOf(expr, (name) => ofName(tree.meaning(name, path)));
  function ofName({ kind, name, at }: NameMeaning): Scale | undefined {
    if (kind === 'param') return ofUnit(at.params.find((p) => p.name === name)?.unit);
    if (kind === 'device') return ofUnit(namespaceUnit(name));
    const equation = kind === 'equation' && at.equations.find((e) => e.name === name);
    if (!equation) return undefined;
    const key = at.path + name;
    if (!equations.has(key)) {
      equations.set(key, undefined); // what an equation that reads itself finds
      // An expression such as `dB(x)` says more of its result than the unit beside it.
      const found = read(equation.expr, at.path);
      equations.set(
        key,
        found === undefined || found === 'plain' ? (ofUnit(equation.unit) ?? found) : found,
      );
    }
    return equations.get(key);
  }
  return read;
}

/** What is wrong with the units in one place of a sheet; or the names whose missing unit leaves it
 *  open. */
function checkUnits(tree: UnitTree, site: PlacedExpressions): UnitFault | readonly string[] {
  const { exprs, what, unit } = site;
  const read = unitReader(tree);
  const sides = exprs.map((e) => read(e, '', !site.beforeSizing));
  const clash = sides.find((r) => r.clash)?.clash;
  if (clash) return { kind: 'inside', clash };
  const open = new Set(sides.flatMap((r) => r.open));
  const against = (
    left: UnitRead | undefined,
    right: UnitRead,
    kind: 'sides' | 'needed' | 'declared',
  ): UnitFault | undefined => {
    const found = left ? compareUnits(left, right) : 'same';
    if (left && found === 'differ') return { kind, left, right };
    if (Array.isArray(found)) for (const n of found) open.add(n);
    return undefined;
  };
  const [first, second] = sides.map((r) => r.unit);
  let wrong: UnitFault | undefined;
  if (second) wrong = against(first, second, 'sides');
  if (unit.kind !== 'none' && unit.unit !== undefined) {
    const own = first?.number !== undefined && second ? second : first;
    const kind = unit.kind === 'needed' ? 'needed' : 'declared';
    wrong ??= against(own, statedUnit(what, unit.unit), kind);
  } else if (unit.kind === 'needed') against(first, statedUnit(what, undefined), 'needed');
  // A typed number has the scale of the other side.
  if (
    unit.kind === 'sides' &&
    site.requirement &&
    !sides.some((r) => r.unit?.number !== undefined)
  ) {
    const scale = scaleReader(tree);
    const [a, b] = exprs.map((e) => scale(e, ''));
    if ((a === 'dB' && b === 'plain') || (a === 'plain' && b === 'dB'))
      wrong ??= { kind: 'scales', isLeft: a === 'dB' };
  }
  return wrong ?? [...open];
}

/** What the check of the units needs of a place, which is also there for a line that no sheet has yet. */
type PlacedExpressions = Pick<ExpressionSite, 'exprs' | 'what' | 'unit' | 'beforeSizing'> & {
  readonly requirement?: unknown;
};

/** The units that don't fit in expressions of `sheet`, in the few words that stand under them:
 *  `V plus A`. Undefined where they fit or where that is not known. */
export function unitWords(sheet: LinedSheet, place: PlacedExpressions): string | undefined {
  const found = checkUnits(namesOfSheet(sheet), place);
  return 'kind' in found ? faultWords(found) : undefined;
}

/** The units of the expressions that one sheet writes. */
function unitsOf(sheet: LinedSheet): SheetUnits {
  const tree = namesOfSheet(sheet);
  const problems: QAWarning[] = [];
  const notChecked: UnitsNotChecked[] = [];
  for (const site of expressionSites(sheet)) {
    const refused = site.exprs.flatMap((value) => {
      const p = problemAt(tree, value, '', !site.beforeSizing);
      return p?.refused ? { value, why: p.problem } : [];
    });
    if (refused.length) {
      const [{ value, why }] = refused;
      if (site.unsaid)
        problems.push({
          rule: 'sheet-parse',
          severity: 'error',
          message: `${site.what}: ${refusal(why).message}`,
          location: site.location,
          about: { kind: 'entry', field: site.what, value, problem: 'syntax', refused: why },
        });
      continue;
    }
    const found = checkUnits(tree, site);
    if ('kind' in found)
      problems.push({
        rule: 'sheet-units',
        severity: 'warning',
        message: faultText(site.what, found),
        location: site.location,
      });
    else if (found.length) notChecked.push({ name: site.what, path: '', without: found });
  }
  return { problems, notChecked };
}

/** A warning for each expression of a sheet whose units do not agree, its blocks left out, and an error
 *  for each one that the engine refuses (problemAt) where no result says so. */
export const unitProblems = (sheet: LinedSheet): readonly QAWarning[] => unitsOf(sheet).problems;

/** The expressions of a sheet and its blocks whose units could not be checked. */
export function unitsNotChecked(sheet: LinedSheet, path = '', depth = 0): UnitsNotChecked[] {
  return [
    ...unitsOf(sheet).notChecked.map((u) => ({ ...u, path })),
    ...(depth < MAX_BLOCK_DEPTH ? sheet.blocks : []).flatMap(({ name, doc }) =>
      doc ? unitsNotChecked(doc, childPath(path, name), depth + 1) : [],
    ),
  ];
}

/** The expressions whose units could not be checked, in one line that names three of them at most:
 *  `CL has no unit · p_out and SR not checked`. Undefined where there are none. */
export function unitsNotCheckedText(list: readonly UnitsNotChecked[]): string | undefined {
  if (!list.length) return undefined;
  const without = [...new Set(list.flatMap((u) => u.without))];
  const where = list.map(({ name, path }) => (path ? `${name} of ${path}` : name));
  return `${fewNames(without)} ${without.length > 1 ? 'have' : 'has'} no unit · ${fewNames(where)} not checked`;
}
