// Which parts of a sheet read a given name: its equations, checks, block overrides, imposed levels,
// element values and solved relations, each as a message names it. A fact about a table, such as an
// assumed temperature, is said once with the parts of the sheet that rest on it.

import {
  idOf,
  partsOf,
  relationsOf,
  treeOf,
  type Level,
  type NameMeaning,
  type SheetTree,
} from './structure';
import { capacitancesIn } from './capacitance';
import { fallbackMessage, readsNoted, type NotedFigures, type ReaderNote } from '../derive';
import type { QAWarning } from '../types';
import { inNamesOfSheet, isLine, membersOf, solvedRelation, type LinedSheet } from './lines';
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
  for (const b of membersOf(doc)) {
    for (const [k, v] of Object.entries(b.params ?? {}))
      if (hit(v)) out.push(`block "${b.name}" override ${k}`);
    if (!isLine(b) || !inNamesOfSheet(b)) continue;
    for (const [k, said] of Object.entries(b.states))
      if (hit(said?.written)) out.push(`${said?.key ?? k} of transistor "${b.name}"`);
  }
  for (const [w, v] of entriesOf(doc.levels))
    if (hit(v)) out.push(`${doc.fromFile ? 'imposed' : 'levels'} "${w}"`);
  for (const [a, b] of entriesOf(doc.required)) if (hit(a) || hit(b)) out.push(`required "${a}"`);
  for (const e of Array.isArray(doc.elements) ? doc.elements : [])
    if (hit(e?.value)) out.push(`component "${e.name}"`);
  for (const p of doc.params) {
    const rel = solvedRelation(p);
    // What `required` says of a value is its relation too.
    const isSaid = Object.hasOwn(doc.required ?? {}, p.name);
    if (rel && !isSaid && (hit(rel.lhs) || hit(rel.rhs)))
      out.push(`the relation solving "${p.name}"`);
  }
  return out;
}

/** The rule of the warning about each kind of noted figure, and about a lesser form in a node's sum. */
const RULE: Readonly<Record<NotedFigures | 'node-capacitance', string>> = {
  'gate-capacitance': 'sheet-channel-capacitance',
  'flicker-slope': 'sheet-flicker-slope',
  'gm-slope': 'sheet-gm-slope',
  'node-capacitance': 'sheet-node-capacitance',
};

/** A fact about a table, with what reads a figure that rests on it. */
interface Owed {
  readonly rule: string;
  readonly table: string;
  readonly said: Pick<ReaderNote, 'note' | 'fix'>;
  readonly readers: Set<string>;
  readonly location: string;
}

/**
 * What the tables of a run owe to each reader of some figures, each as one warning for one table: its
 * notes (readerNotes), and the lesser forms in the values that the engine calculates by itself. The
 * warning names every part of the tree that reads such a figure, of the sheet's own device or of a
 * block's. A table owes nothing where no part reads one.
 */
export function readerWarnings(sheet: LinedSheet, res: TreeSizings): QAWarning[] {
  const found = new Map<string, Owed>();
  const tree = treeOf(sheet);
  const levels = [...tree.levels.values()];
  const hasSums = levels.some((lv) => capacitancesIn(tree, lv).size > 0);
  const sizings = ({ parent, member }: Level): TreeSizings | undefined =>
    parent ? sizings(parent)?.blocks?.find((b) => b.name === member?.name) : res;
  const say = (
    of: Pick<Owed, 'rule' | 'table' | 'said'>,
    from: Level,
    readers: readonly string[],
  ): void => {
    if (!readers.length) return;
    // What a transistor of a sheet file reads itself names that transistor.
    const isOwn = from.line !== undefined && inNamesOfSheet(from.line);
    const path = (isOwn ? from.parent! : from).path.slice(0, -PATH_SEP.length);
    const key = [of.rule, of.table, of.said.note].join(' ');
    const entry = found.get(key) ?? { ...of, readers: new Set(), location: path || OWN_DEVICE };
    for (const r of readers) entry.readers.add(path ? blockMessage(path, r) : r);
    found.set(key, entry);
  };
  for (const lv of levels) {
    const { table, notes } = sizings(lv)?.sizing?.readerNotes ?? { table: '', notes: [] };
    for (const said of notes) {
      const { about } = said;
      const isNoted = (m: NameMeaning): boolean =>
        m.kind === 'capacitance'
          ? !!relationsOf(tree.graph).get(idOf(m))?.reads.map(partsOf).some(isNotedHere)
          : isNotedHere({ kind: m.kind, path: m.at.path, name: m.name });
      const isNotedHere = (m: { kind: string; path: string; name: string }): boolean =>
        m.kind === 'device' && m.path === lv.path && readsNoted(about, m.name);
      // The sheets above it can read a name which it provides, and any sheet the capacitance of a node.
      const ofLine =
        lv.line && inNamesOfSheet(lv.line) ? `transistor "${lv.line.name}"` : 'the device';
      for (const at of hasSums ? levels : chainTo(lv)) {
        const own = at === lv && lv.line?.states.ft && readsNoted(about, 'ft');
        say({ rule: RULE[about], table, said }, at, [
          ...(own ? [`the fT ${ofLine} is sized for`] : []),
          ...readersOf(tree, at, isNoted),
        ]);
      }
    }
  }
  for (const lv of levels)
    for (const { name, value, parts } of sizings(lv)?.calculated ?? []) {
      if (value === undefined) continue;
      const node = tree.meaning(name, lv.path).name;
      const readers = readersOf(tree, lv, (m) => m.kind === 'capacitance' && m.name === node);
      for (const { table = '', fallbacks = [] } of parts)
        for (const f of fallbacks) {
          const fix = f.missing.length
            ? `Load a table with a ${f.missing.join(' or ')} column.`
            : '';
          const said = { note: `table ${table}: ${fallbackMessage(f)}`, fix };
          say({ rule: RULE['node-capacitance'], table, said }, lv, readers);
        }
    }
  return [...found.values()].map(({ rule, table, said, readers, location }) => ({
    rule,
    severity: 'warning',
    message: `${said.note}. What reads it here: ${[...readers].join(', ')}. ${said.fix}`.trim(),
    location,
    symbol: table,
  }));
}

/** The levels from the top of the tree down to `lv`. */
const chainTo = (lv: Level): Level[] => [...(lv.parent ? chainTo(lv.parent) : []), lv];
