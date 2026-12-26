// The finger width of each transistor of a sheet. A transistor has its own, or else that of the nearest
// sheet around it. It is a decision like a length, and it selects the table that the transistor reads,
// so it is known before anything is calculated. Pure; zero DOM.

import {
  valuesSet,
  FINGER,
  isLine,
  mapMembers,
  type LineEntry,
  type LinedSheet,
  type TransistorLine,
} from './lines';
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
 *  and a name `unknown` or declared `twice`. */
export type NoFinger = 'result' | 'spec' | 'find' | 'loop' | 'open' | 'unknown' | 'twice';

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

/** The sheet with the finger width of each transistor as a number: its own, or that of the nearest
 *  sheet around it. The same sheet where nothing states one. */
export function withFingers(sheet: LinedSheet): LinedSheet {
  if (!states(sheet)) return sheet;
  const tree = treeOf(sheet);
  /** What a level states, and else what holds around it. */
  const widthAt = (path: string, around: number | undefined): number | undefined => {
    const lv = tree.levels.get(path);
    if (!lv || lv.at.Wf === undefined) return around;
    const is = statedBy(tree, lv);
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
  if (text !== '' && Number.isFinite(Number(text))) return { value: Number(text), at };
  if (text === FIND) return no('find');
  const lv = tree.levels.get(path);
  if (!lv || !IDENTIFIER.test(text)) return no('result');

  const names = splitProvide(text) ? text.split(PROVIDE_SEP) : [];
  if (names.pop() === FINGER) {
    // One without a finger width of its own has that of the nearest sheet that states one.
    let of = tree.levels.get(`${path}${names.join(PATH_SEP)}${PATH_SEP}`);
    if (!of) return no('unknown');
    while (of && of.at.Wf === undefined) of = of.parent;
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
  return Number.isFinite(p.value) ? { value: p.value, at: own } : no('open', own);
}
