// The finger width of each transistor of a sheet. A transistor has its own, or else that of the transistor
// that it matches, or else that of the nearest sheet around it. It is a decision like a length, and it selects
// the table that the transistor reads, so it is known before anything is calculated. Pure; zero DOM.

import { FINGERS } from '../namespace';
import {
  valuesSet,
  FINGER,
  isLine,
  passedTo,
  mapMembers,
  type LineEntry,
  type LinedSheet,
  type Statement,
  type TransistorLine,
} from './lines';
import { isOfPoint } from './relations';
import { treeOf, type SheetTree } from './structure';
import { type Level } from './meaning';
import {
  type SheetVar,
  IDENTIFIER,
  PATH_SEP,
  PROVIDE_SEP,
  sameStructure,
  splitProvide,
} from './types';
import { duplicateNames } from './validate';

/** The finger width [m] of a transistor, or the one that a sheet gives to those without one, in a sheet
 *  with its finger widths as numbers (withFingers). NaN where it has no value yet, and undefined where
 *  nothing states one. */
export const fingerOf = (at: LinedSheet | TransistorLine | undefined): number | undefined =>
  at?.Wf === undefined || typeof at.Wf === 'number' ? at?.Wf : NaN;

/** What a sheet file says in place of a number that the tool finds. */
const FIND: SheetVar['open'] = 'find';

/** Why a finger width has no number. It reads a `result`, such as an equation, or a `spec`. The tool can't
 *  `find` one yet. In a `loop`, each finger width is that of another transistor. A choice can be `open`,
 *  and a name `unknown` or declared `twice`. A number that is not above 0 is `no-width`. */
export type NoFinger =
  'result' | 'spec' | 'find' | 'loop' | 'open' | 'unknown' | 'twice' | 'no-width';

/** A finger width without a number. */
export interface FingerFault {
  readonly why: NoFinger;
  /** The transistor or the block that states it, by its path. Empty for the sheet itself. */
  readonly of: string;
  /** The key of the file that says why. */
  readonly at: LineEntry;
  /** The transistors of a loop, by the path of each. */
  readonly loop?: readonly string[];
}

/** What a finger width that is stated comes to: its number [m] and the key that gives it, or why it has
 *  none. */
type Followed = { readonly value: number; readonly at: LineEntry } | FingerFault;

const states = (sheet: LinedSheet): boolean =>
  sheet.Wf !== undefined ||
  sheet.transistors.some((t) => t.Wf !== undefined) ||
  sheet.blocks.some((b) => b.doc !== undefined && states(b.doc));

/** The place of the finger width that a transistor or a sheet states. */
const placeIn = (sheet: string, { at }: Level): LineEntry =>
  isLine(at)
    ? { sheet, list: 'transistors', name: at.name, key: FINGER }
    : { sheet, list: FINGER, name: '' };

/** The path of the sheet in whose names a level states its finger width. */
const sheetOf = (lv: Level): string => (isLine(lv.at) ? lv.parent!.path : lv.path);

/** What each finger width that a sheet and its blocks state comes to. */
function stated(sheet: LinedSheet): Followed[] {
  if (!states(sheet)) return [];
  const tree = treeOf(sheet);
  return [...tree.levels.values()].flatMap((lv) =>
    lv.at.Wf === undefined ? [] : [statedBy(tree, lv)],
  );
}

/** Each finger width of a sheet and its blocks that has no number, with the reason. One that several
 *  transistors read is there for each of them. */
export const fingerFaults = (sheet: LinedSheet): FingerFault[] =>
  stated(sheet).flatMap((is) => ('why' in is ? [is] : []));

/** The choices of the top sheet that are the finger width of a transistor. There is nothing between two
 *  finger widths, so no result moves with a small change of one. */
export const fingerChoices = (sheet: LinedSheet): ReadonlySet<string> =>
  new Set(
    stated(sheet).flatMap(({ at }) => (at.list === 'params' && at.sheet === '' ? [at.name] : [])),
  );

/** The transistors whose quantity in `of` the expression `expr` of the sheet at `path` reads, also through a
 *  value or an equation that passes it on. */
function readFrom(
  tree: SheetTree,
  expr: string,
  path: string,
  of: ReadonlySet<string>,
  passed = new Set<string>(),
): Level[] {
  return [...tree.meanings(expr, path, false).values()].flatMap(({ kind, name, at }): Level[] => {
    const id = at.path + name;
    if (kind === 'device') return of.has(name) ? [at] : [];
    if ((kind !== 'param' && kind !== 'equation') || passed.has(id)) return [];
    // Several equations can read one value, and it is followed once.
    passed.add(id);
    const { member, parent } = at;
    const set = kind === 'param' && member ? passedTo(member, name) : undefined;
    const [by, from] =
      set !== undefined && parent
        ? [set, parent]
        : [[...at.params, ...at.equations].find((x) => x.name === name)?.expr, at];
    return by === undefined ? [] : readFrom(tree, by, from.path, of, passed);
  });
}

const WIDTHS: ReadonlySet<string> = new Set(['W', FINGERS]);

/** The transistor that the one of `lv` matches: the only one that its width reads the width of, such as
 *  `4*M1.W`. One that states no width can take the quantity that sizes it instead, such as `M1.gm_id`. Both
 *  are on one device, because the two transistors of an inverter can have such widths too. */
function matchOf(tree: SheetTree, lv: Level): Level | undefined {
  if (!isLine(lv.at)) return undefined;
  const { states, device, polarity } = lv.at;
  const path = sheetOf(lv);
  const from = (said: Statement, of: ReadonlySet<string>): Level[] =>
    readFrom(tree, said.expr, said.at ?? path, of);
  const read = states.W
    ? from(states.W, WIDTHS)
    : Object.entries(states).flatMap(([q, said]) =>
        said && isOfSize(q) ? from(said, new Set([q])) : [],
      );
  const [of, ...others] = new Set(read.filter((x) => x !== lv));
  if (!of || others.length || !isLine(of.at)) return undefined;
  return of.at.device === device && of.at.polarity === polarity ? of : undefined;
}

/** Whether a quantity says how strongly a transistor is on, such as gm/ID. A length and the voltages of the
 *  drain and the body don't. */
export const isOfSize = (q: string): boolean => isOfPoint(q) && !['L', 'vds', 'vsb'].includes(q);

/** The transistor that each transistor matches (matchOf), by the paths of the two. */
export function matchesIn(sheet: LinedSheet): ReadonlyMap<string, string> {
  const tree = treeOf(sheet);
  return new Map(
    [...tree.levels.values()].flatMap((lv) => {
      const of = matchOf(tree, lv);
      return of ? [[nameOf(lv), nameOf(of)]] : [];
    }),
  );
}

/** The level that states the finger width of a level: itself, or that of the transistor that it matches, or
 *  else the nearest sheet around it. `passed` are those that the question comes from. */
function holderOf(tree: SheetTree, lv: Level, passed: readonly Level[] = []): Level | undefined {
  if (lv.at.Wf !== undefined) return lv;
  const match = matchOf(tree, lv);
  const of = match && !passed.includes(match) && holderOf(tree, match, [...passed, lv]);
  return of || (lv.parent && holderOf(tree, lv.parent));
}

/** What states the finger width of each transistor, by the path of the transistor: itself, the transistor that it
 *  matches, or a sheet around it, which is empty for the top one. A transistor is not there where nothing
 *  states one. */
export function fingersFrom(sheet: LinedSheet): ReadonlyMap<string, string> {
  if (!states(sheet)) return new Map();
  const tree = treeOf(sheet);
  return new Map(
    [...tree.levels.values()].flatMap((lv) => {
      const of = isLine(lv.at) && holderOf(tree, lv);
      return of ? [[nameOf(lv), nameOf(of)]] : [];
    }),
  );
}

/** The sheet with the finger width of each transistor as a number: its own, that of the transistor that it
 *  matches, or that of the nearest sheet around it. The same sheet where nothing states one. */
export function withFingers(sheet: LinedSheet): LinedSheet {
  if (!states(sheet)) return sheet;
  const tree = treeOf(sheet);
  /** The finger width of the level at `path`. The one around it holds where the tree does not have it. */
  const widthAt = (path: string, around: number | undefined): number | undefined => {
    const lv = tree.levels.get(path);
    const of = lv && holderOf(tree, lv);
    if (!of) return around;
    const is = statedBy(tree, of);
    return 'why' in is ? NaN : is.value;
  };
  const fill = (doc: LinedSheet, path: string, around: number | undefined): LinedSheet => {
    const own = widthAt(path, around);
    const below = mapMembers(doc, (m) => {
      const at = `${path}${m.name}${PATH_SEP}`;
      if (!isLine(m)) return m.doc ? { ...m, doc: fill(m.doc, at, own) } : m;
      const Wf = widthAt(at, own);
      return Object.is(Wf, m.Wf) ? m : { ...m, Wf };
    });
    return Object.is(own, doc.Wf) ? below : { ...below, Wf: own };
  };
  const out = fill(sheet, '', undefined);
  // The structure of a sheet reads no table, and so no finger width.
  if (out !== sheet) sameStructure(out, sheet);
  return out;
}

/** The path of a level without its last separator, as a result names it. */
const nameOf = ({ path }: Level): string => path.slice(0, -PATH_SEP.length);

/** What the finger width that a level states comes to. `passed` are the levels whose finger width it
 *  is. */
const statedBy = (tree: SheetTree, lv: Level, passed: readonly Level[] = []): Followed =>
  follow(tree, sheetOf(lv), lv.at.Wf!, placeIn(sheetOf(lv), lv), [...passed, lv]);

/** What a finger width that is written in the sheet at `path` comes to: a typed number, a value that a
 *  designer types, also in a sheet around it, or the finger width of another transistor. `at` is the key
 *  that says it. */
function follow(
  tree: SheetTree,
  path: string,
  written: string | number,
  at: LineEntry,
  passed: readonly Level[],
): Followed {
  const text = String(written).trim();
  const no = (why: NoFinger, by = at): FingerFault => ({ why, of: nameOf(passed.at(-1)!), at: by });
  const width = (value: number, by: LineEntry): Followed =>
    value > 0 ? { value, at: by } : no('no-width', by);
  if (text !== '' && Number.isFinite(Number(text))) return width(Number(text), at);
  if (text === FIND) return no('find');
  const lv = tree.levels.get(path);
  if (!lv || !IDENTIFIER.test(text)) return no('result');

  const names = splitProvide(text) ? text.split(PROVIDE_SEP) : [];
  if (names.pop() === FINGER) {
    const read = tree.levels.get(`${path}${names.join(PATH_SEP)}${PATH_SEP}`);
    if (!read) return no('unknown');
    const of = holderOf(tree, read, passed);
    if (!of) return no('open');
    if (!passed.includes(of)) return statedBy(tree, of, passed);
    const loop = passed.slice(passed.indexOf(of)).map(nameOf);
    return { why: 'loop', of: nameOf(of), at: placeIn(sheetOf(of), of), loop };
  }
  const p = lv.params.find((q) => q.name === text);
  if (!p) return no(tree.meaning(text, path, false).kind === 'nothing' ? 'unknown' : 'result');
  const own: LineEntry = { sheet: path, list: 'params', name: text, key: 'value' };
  // Neither declaration is preferred over the other, so the order in the file selects no table.
  if (duplicateNames(lv.at as LinedSheet).some(({ names: [name] }) => name === text))
    return no('twice', own);
  if (p.role === 'spec') return no('spec');
  const { member, parent } = lv;
  const given = member && valuesSet(member)[text];
  if (given !== undefined && parent) {
    const from: LineEntry = { sheet: parent.path, list: 'blocks', name: member!.name, key: text };
    return follow(tree, parent.path, given, from, passed);
  }
  const { from } = lv.at as LinedSheet;
  // A second copy of a block has the values of the first one.
  if (p.expr === text && from !== undefined) return follow(tree, from, text, at, passed);
  if (p.open === 'find') return no('find', own);
  if (p.expr !== undefined) return no('result', own);
  return Number.isFinite(p.value) ? width(p.value, own) : no('open', own);
}
