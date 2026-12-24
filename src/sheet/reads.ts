// Which parts of a sheet read a given name: its equations, checks, block overrides, imposed levels,
// element values and solved relations, each as a message names it. A fact about a table, such as an
// assumed temperature, is said once with the parts of the sheet that rest on it.

import { treeOf, type Level, type NameMeaning, type SheetTree } from './structure';
import { readsNoted, type NotedFigures, type ReaderNote } from '../derive';
import type { QAWarning } from '../types';
import { isLine, membersOf, solvedRelation, type LinedSheet } from './lines';
import { OWN_DEVICE, blockMessage, type TreeSizings, PATH_SEP } from './types';

/** The entries of a value that is a plain object; none where it is anything else. */
const entriesOf = (v: unknown): [string, unknown][] =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.entries(v) : [];

/** Every part of the math that one sheet of a tree writes that reads a name of a meaning that `reads`
 *  accepts, in document order. */
export function readersOf(
  tree: SheetTree,
  { at: doc, path }: Level,
  reads: (meaning: NameMeaning) => boolean,
): string[] {
  if (isLine(doc)) return [];
  const hit = (expr: unknown): boolean => [...tree.meanings(expr, path).values()].some(reads);
  const out: string[] = [];
  for (const e of doc.equations) if (hit(e.expr)) out.push(`equation "${e.name}"`);
  for (const c of doc.checks) if (hit(c.lhs) || hit(c.rhs)) out.push(`check "${c.id}"`);
  for (const b of membersOf(doc))
    for (const [k, v] of Object.entries(b.params ?? {}))
      if (hit(v)) out.push(`block "${b.name}" override ${k}`);
  for (const [w, v] of entriesOf(doc.levels)) if (hit(v)) out.push(`levels "${w}"`);
  for (const e of Array.isArray(doc.elements) ? doc.elements : [])
    if (hit(e?.value)) out.push(`component "${e.name}"`);
  for (const p of doc.params) {
    const rel = solvedRelation(p);
    if (rel && (hit(rel.lhs) || hit(rel.rhs))) out.push(`the relation solving "${p.name}"`);
  }
  return out;
}

/** The rule of the warning about each kind of noted figure. */
const RULE: Readonly<Record<NotedFigures, string>> = {
  'gate-capacitance': 'sheet-channel-capacitance',
  'flicker-slope': 'sheet-flicker-slope',
  'gm-slope': 'sheet-gm-slope',
};

/**
 * The notes that the tables of a run owe to each reader of some figures (readerNotes), each as one
 * warning for one table. The warning names every part of the tree that reads such a figure, of the
 * sheet's own device or of a block's. A table owes nothing where no part reads one.
 */
export function readerWarnings(sheet: LinedSheet, res: TreeSizings): QAWarning[] {
  const found = new Map<
    string,
    { table: string; said: ReaderNote; readers: string[]; location: string }
  >();
  const tree = treeOf(sheet);
  const sizings = ({ parent, member }: Level): TreeSizings | undefined =>
    parent ? sizings(parent)?.blocks?.find((b) => b.name === member?.name) : res;
  for (const lv of tree.levels.values()) {
    const { table, notes } = sizings(lv)?.sizing?.readerNotes ?? { table: '', notes: [] };
    for (const said of notes) {
      const { about } = said;
      const noted = (m: NameMeaning): boolean =>
        m.kind === 'device' && m.at === lv && readsNoted(about, m.name);
      const say = (from: Level, readers: readonly string[]): void => {
        if (!readers.length) return;
        const path = from.path.slice(0, -PATH_SEP.length);
        const key = `${about} ${table}`;
        const entry = found.get(key) ?? { table, said, readers: [], location: path || OWN_DEVICE };
        entry.readers.push(...readers.map((r) => (path ? blockMessage(path, r) : r)));
        found.set(key, entry);
      };
      // The sheets above it that read a name which it provides, then its own sheet.
      const readBy = (at: Level): void => {
        if (at.parent) readBy(at.parent);
        const own = at === lv && lv.line?.states.ft && readsNoted(about, 'ft');
        say(at, [
          ...(own ? ['the fT the device is sized for'] : []),
          ...readersOf(tree, at, noted),
        ]);
      };
      readBy(lv);
    }
  }
  return [...found.values()].map(({ table, said, readers, location }) => ({
    rule: RULE[said.about],
    severity: 'warning',
    message: `${said.note}. What reads it here: ${readers.join(', ')}. ${said.fix}`,
    location,
    symbol: table,
  }));
}
