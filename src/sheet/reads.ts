// Which parts of a sheet read a given name: its equations, checks, block overrides, imposed levels,
// element values and solved relations, each as a message names it. A fact about a table, such as an
// assumed temperature, is said once with the parts of the sheet that rest on it.

import { readsNoted, type NotedFigures, type ReaderNote } from '../derive';
import type { QAWarning } from '../types';
import { belowOf, isLine, membersOf, placeOf, type LinedSheet, type TransistorLine } from './lines';
import {
  OWN_DEVICE,
  blockMessage,
  childPath,
  namesOf,
  splitProvide,
  type SizingReport,
  type TreeSizings,
} from './types';
import { solvedRelation } from './validate';

/** The entries of a value that is a plain object; none where it is anything else. */
const entriesOf = (v: unknown): [string, unknown][] =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.entries(v) : [];

/** Every part of one sheet's own math that reads a name `reads` accepts, in document order. */
export function readersOf(doc: LinedSheet, reads: (name: string) => boolean): string[] {
  const hit = (expr: unknown): boolean => namesOf(expr).some(reads);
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
  /** Adds what `readers` finds for each note of the table a device was sized on. */
  const say = (
    sizing: SizingReport | undefined,
    path: string,
    readers: (about: NotedFigures) => readonly string[],
  ): void => {
    if (!sizing?.readerNotes) return;
    const { table, notes } = sizing.readerNotes;
    for (const said of notes) {
      const names = readers(said.about);
      if (!names.length) continue;
      const key = `${said.about} ${table}`;
      const entry = found.get(key) ?? { table, said, readers: [], location: path || OWN_DEVICE };
      entry.readers.push(...names.map((r) => (path ? blockMessage(path, r) : r)));
      found.set(key, entry);
    }
  };
  const visit = (at: LinedSheet | TransistorLine, ran: TreeSizings, path: string): void => {
    say(ran.sizing, path, (about) => [
      ...(placeOf(at).line?.states.ft && readsNoted(about, 'ft')
        ? ['the fT the device is sized for']
        : []),
      ...(isLine(at) ? [] : readersOf(at, (name) => ofDevice(at, about, name))),
    ]);
    if (isLine(at)) return;
    const members = new Map(membersOf(at).map((m) => [m.name, m]));
    for (const child of ran.blocks ?? []) {
      const member = members.get(child.name);
      const below = member && belowOf(member);
      if (!below) continue;
      // What this sheet reads through a name that the member provides.
      say(child.sizing, path, (about) =>
        readersOf(at, (name) => {
          const [from, key] = splitProvide(name) ?? [];
          return from === child.name && key !== undefined && ofDevice(below, about, key);
        }),
      );
      visit(below, child, childPath(path, child.name));
    }
  };
  visit(sheet, res, '');
  return [...found.values()].map(({ table, said, readers, location }) => ({
    rule: RULE[said.about],
    severity: 'warning',
    message: `${said.note}. What reads it here: ${readers.join(', ')}. ${said.fix}`,
    location,
    symbol: table,
  }));
}

/** Whether a name read in `at` is a noted figure of its transistor. An equation takes the place of
 *  the device quantity of its name. */
const ofDevice = (at: LinedSheet | TransistorLine, about: NotedFigures, name: string): boolean =>
  readsNoted(about, name) && !placeOf(at).equations.some((e) => e.name === name);
