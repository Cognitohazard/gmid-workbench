// Which parts of a sheet read a given name: its equations, checks, block overrides, imposed levels,
// element values and solved relations, each as a message names it. A fact about a table, such as an
// assumed temperature, is said once with the parts of the sheet that rest on it.

import { isCapacitanceReader } from '../derive';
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

/**
 * One warning for each table that holds only the channel part of the gate capacitance and that this
 * run reads a capacitance from: the table, what its figures leave out, and every part of the tree
 * that reads one — a gate capacitance itself or a quantity defined through it, such as fT, of the
 * sheet's own device or of a block's. A device sized on such a table with nothing that reads its
 * capacitance owes no warning.
 */
export function channelCapacitanceWarnings(sheet: LinedSheet, res: TreeSizings): QAWarning[] {
  const found = new Map<string, { note: string; readers: string[]; location: string }>();
  const say = (sizing: SizingReport, path: string, readers: readonly string[]): void => {
    if (!sizing.capacitance || !readers.length) return;
    const { table, note } = sizing.capacitance;
    const entry = found.get(table) ?? { note, readers: [], location: path || OWN_DEVICE };
    entry.readers.push(...readers.map((r) => (path ? blockMessage(path, r) : r)));
    found.set(table, entry);
  };
  /** Whether a name read in `at` is a capacitance of its transistor. An equation takes the place of
   *  the device quantity of its name. */
  const ofDevice = (at: LinedSheet | TransistorLine): ((name: string) => boolean) => {
    const shadowed = new Set(placeOf(at).equations.map((e) => e.name));
    return (name) => !shadowed.has(name) && isCapacitanceReader(name);
  };
  const visit = (at: LinedSheet | TransistorLine, ran: TreeSizings, path: string): void => {
    if (ran.sizing?.capacitance)
      say(ran.sizing, path, [
        ...(placeOf(at).line?.states.ft ? ['the fT the device is sized for'] : []),
        ...(isLine(at) ? [] : readersOf(at, ofDevice(at))),
      ]);
    if (isLine(at)) return;
    const members = new Map(membersOf(at).map((m) => [m.name, m]));
    for (const child of ran.blocks ?? []) {
      const member = members.get(child.name);
      const below = member && belowOf(member);
      if (!below) continue;
      if (child.sizing?.capacitance) {
        const provided = ofDevice(below);
        // What this sheet reads through a name that the member provides.
        const readers = readersOf(at, (name) => {
          const [from, key] = splitProvide(name) ?? [];
          return from === child.name && key !== undefined && provided(key);
        });
        say(child.sizing, path, readers);
      }
      visit(below, child, childPath(path, child.name));
    }
  };
  visit(sheet, res, '');
  return [...found].map(([table, { note, readers, location }]) => ({
    rule: 'sheet-channel-capacitance',
    severity: 'warning',
    message:
      `table ${table}: ${note}. What reads it here: ${readers.join(', ')}. ` +
      `Load a table that holds the total gate capacitance.`,
    location,
    symbol: table,
  }));
}
