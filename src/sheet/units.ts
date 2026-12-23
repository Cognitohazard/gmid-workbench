// Whether the units of a sheet agree. Each expression of the sheet is read for its unit, from the
// units that the params, the equations, the device quantities and the constants state. The unit is
// then compared with the one that its entry declares or needs, or with the other side of a check.
//
// A difference is a warning only where it is proved. Where a value states no unit, the expression
// is listed as not checked instead (UnitsNotChecked). A difference changes no value and no verdict.
//
// One expression gives no number because of its units: `C1 || C2`, because `||` is for resistances
// (refusalAt).

import { parse, nameRefusal, refusal, syntaxAt, type SyntaxProblem } from '../expr';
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
import { andList, spellUnit } from '../units';
import type { QAWarning } from '../types';
import { linesOf, type LinedSheet } from './lines';
import { treeOf, type NameMeaning, type SheetTree } from './structure';
import {
  MAX_BLOCK_DEPTH,
  childPath,
  expressionSites,
  splitProvide,
  type ExpressionSite,
  type SheetDoc,
  type UnitsNotChecked,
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

/** Reads the unit of an expression that the level at `path` writes. `post` says whether the level's
 *  transistor is sized where the expression is read. */
type UnitReader = (expr: string, path: string, post?: boolean) => ExpressionUnits;

const READERS = new WeakMap<UnitTree, UnitReader>();
type UnitTree = Pick<SheetTree, 'meaning'>;

/** The reader of the units of one tree. An equation in which the units do not agree has no unit for
 *  what reads it, so one fault gives one warning. */
function unitReader(tree: UnitTree): UnitReader {
  const known = READERS.get(tree);
  if (known) return known;
  const equations = new Map<string, UnitRead | undefined>();

  const unitOfName = (name: string, path: string, post: boolean): UnitRead | undefined => {
    const m = tree.meaning(name, path, post);
    switch (m.kind) {
      case 'param':
        return statedUnit(name, m.at.params.find((p) => p.name === m.name)?.unit);
      case 'equation':
        return unitOfEquation(m);
      case 'device':
        return quantityUnit(name, m.name);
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

/** Why the engine gives no number for an expression that parses, as SyntaxProblem.problem: a prefix or
 *  an operator in it is also a name of the sheet (nameRefusal), or it puts values that are not
 *  resistances in parallel with `||`. */
export const refusalAt = (
  tree: UnitTree,
  expr: string,
  path: string,
  post?: boolean,
): string | undefined =>
  nameRefusal(expr, (n) => !NO_NAME.has(tree.meaning(n, path, post).kind)) ??
  (expr.includes('||') ? unitReader(tree)(expr, path, post).refused : undefined);
/** A constant is no name that a sheet gives, so `10k` stays 10 thousand. */
const NO_NAME: ReadonlySet<NameMeaning['kind']> = new Set(['value', 'nothing']);

/** Why an expression that the level at `path` writes is not read: where its parser stops, or why the
 *  engine refuses it. */
export function problemAt(
  tree: UnitTree,
  expr: string,
  path: string,
  post?: boolean,
): SyntaxProblem | undefined {
  const problem = refusalAt(tree, expr, path, post);
  return problem ? { problem, refused: true } : syntaxAt(expr);
}

/** problemAt for an expression that a sheet writes itself. */
export const expressionProblem = (
  doc: SheetDoc | LinedSheet | undefined,
  expr: string,
): SyntaxProblem | undefined =>
  doc ? problemAt(treeOf('transistors' in doc ? doc : linesOf(doc)), expr, '') : syntaxAt(expr);

/** The units of the expressions that one sheet writes. */
function unitsOf(doc: SheetDoc): SheetUnits {
  const tree = treeOf(linesOf(doc));
  const read = unitReader(tree);

  /** What is wrong with one place, in words; or the names whose missing unit leaves it open. */
  const check = (site: ExpressionSite): string | readonly string[] => {
    const { exprs, what, unit } = site;
    const sides = exprs.map((e) => read(e, '', !site.beforeSizing));
    const clash = sides.find((r) => r.clash)?.clash;
    if (clash) return clashText(what, clash);
    const open = new Set(sides.flatMap((r) => r.open));
    const against = (
      a: UnitRead | undefined,
      b: UnitRead,
      words: (a: UnitRead) => string,
    ): string | undefined => {
      const found = a ? compareUnits(a, b) : 'same';
      if (a && found === 'differ') return `${what} ${words(a)} ${spelled(b)}`;
      if (Array.isArray(found)) for (const n of found) open.add(n);
      return undefined;
    };
    const [first, second] = sides.map((r) => r.unit);
    let wrong: string | undefined;
    if (second) wrong = against(first, second, (a) => `compares ${spelled(a)} with`);
    if (unit.kind !== 'none' && unit.unit !== undefined) {
      const word = unit.kind === 'needed' ? 'needs' : 'declared';
      const own = first?.number !== undefined && second ? second : first;
      wrong ??= against(own, statedUnit(what, unit.unit), (a) => `${isIn(a)}, ${word}`);
    } else if (unit.kind === 'needed') against(first, statedUnit(what, undefined), () => '');
    return wrong ?? [...open];
  };

  const problems: QAWarning[] = [];
  const notChecked: UnitsNotChecked[] = [];
  for (const site of expressionSites(doc)) {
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
    const found = check(site);
    if (typeof found === 'string')
      problems.push({
        rule: 'sheet-units',
        severity: 'warning',
        message: found,
        location: site.location,
      });
    else if (found.length) notChecked.push({ name: site.what, path: '', without: found });
  }
  return { problems, notChecked };
}

/** A warning for each expression of a sheet whose units do not agree, its blocks left out, and an error
 *  for each one that the engine refuses (problemAt) where no result says so. */
export const unitProblems = (doc: SheetDoc): readonly QAWarning[] => unitsOf(doc).problems;

/** The expressions of a sheet and its blocks whose units could not be checked. */
export function unitsNotChecked(doc: SheetDoc, path = '', depth = 0): UnitsNotChecked[] {
  return [
    ...unitsOf(doc).notChecked.map((u) => ({ ...u, path })),
    ...(depth < MAX_BLOCK_DEPTH ? (doc.blocks ?? []) : []).flatMap((b) =>
      b.doc ? unitsNotChecked(b.doc, childPath(path, b.name), depth + 1) : [],
    ),
  ];
}

/** The expressions whose units could not be checked, in one line that names three of them at most:
 *  `CL has no unit · p_out and SR not checked`. Undefined where there are none. */
export function unitsNotCheckedText(list: readonly UnitsNotChecked[]): string | undefined {
  if (!list.length) return undefined;
  const few = (names: readonly string[]): string =>
    names.length > 3
      ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
      : andList(names);
  const without = [...new Set(list.flatMap((u) => u.without))];
  const where = list.map(({ name, path }) => (path ? `${name} of ${path}` : name));
  return `${few(without)} ${without.length > 1 ? 'have' : 'has'} no unit · ${few(where)} not checked`;
}
