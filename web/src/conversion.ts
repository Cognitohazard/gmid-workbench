// What the conversion of a sheet from an earlier format changed, in the words of the screen: the line
// above the tabs, where the designer has something to look at, and the list behind `What changed`.

import { andList, formatDisplay, sheetFile } from '@gmid/mostab-core';
import { rangeText } from './eng';
import { inWords } from './fileitems';
import { type FileRows } from './filerows';
import { escapeHtml, qLabel, voltageHtml } from './labels';
import type { SheetReport } from './opensheet';

type FileSheet = sheetFile.FileSheet;
type Entry = Pick<sheetFile.Removed, 'sheet' | 'what'>;

/** One thing that changed. */
export interface ChangeRow {
  readonly nameHtml: string;
  /** The field or the row that the name leads to. Absent for something that the sheet doesn't show. */
  readonly to?: string;
  /** What the earlier sheet said, in grey after the name. */
  readonly was?: string;
  /** The two values, where the circuit gives another one than the earlier sheet. */
  readonly values?: readonly [earlier: string, converted: string];
}

/** A sentence with the things that it is about. One that says everything has no rows. */
export interface ChangeGroup {
  readonly sentence: string;
  readonly rows: readonly ChangeRow[];
  /** Whether the rows wait for a click, because no value differs. */
  readonly isClosed: boolean;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The ends of the operating range that the sheet had and that this format can't have. */
function endsSentence(toSet: readonly sheetFile.ToSet[]): string | undefined {
  const ends = toSet.filter(({ why }) => why === 'not checked').map(({ what }) => what);
  if (!ends.length) return undefined;
  const each = ends.length === 1 ? 'that end' : 'each of these ends';
  return `The sheet is no longer checked at ${andList(ends)}, because ${each} moved several values together.`;
}

/**
 * The line above the tabs, or undefined where nothing is missing and no value differs. An end of the
 * operating range that is gone comes first, because the design can pass without its check.
 */
export function conversionLine({ toSet, moved = [] }: SheetReport): string | undefined {
  const missing = toSet.filter(({ why }) => why === 'no form').length;
  const are = missing === 1 ? 'is' : 'are';
  const sentences = [
    endsSentence(toSet),
    missing
      ? `${count(missing, 'statement')} of the earlier sheet ${are} missing here${
          moved.length ? `, and ${count(moved.length, 'value differs', 'values differ')}` : ''
        }.`
      : moved.length &&
        `${count(moved.length, 'value differs', 'values differ')} from the earlier sheet.`,
  ].filter((s): s is string => !!s);
  return sentences.length ? sentences.join(' ') : undefined;
}

/** The groups of the list, in the order in which they matter to the designer. */
export function conversionGroups(
  file: FileSheet,
  rows: Pick<FileRows, 'rowOf' | 'reader'>,
  { removed, toSet, renamed, moved = [] }: SheetReport,
): ChangeGroup[] {
  /** The blocks that an entry is in, with a dot between them. */
  const blockOf = ({ sheet }: Pick<Entry, 'sheet'>): string | undefined =>
    sheet === undefined ? undefined : sheetFile.blocksOf(file, sheet)[0]?.join('.');

  /** The path to a block that an entry of the report names. */
  const insideOf = (entry: Pick<Entry, 'sheet'>, block: string): string =>
    [blockOf(entry), block].filter((b) => b !== undefined).join('.');
  const inBlock = (entry: Pick<Entry, 'sheet'>): string => {
    const block = blockOf(entry);
    return block === undefined ? '' : ` in block ${block}`;
  };

  /** The name of an entry, with the place that it leads to. */
  function named(entry: Entry): ChangeRow {
    const { what } = entry;
    const [, part, quantity] = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(what) ?? [];
    const node = sheetFile.nodeOfVoltage(what);
    const block = blockOf(entry);
    const nameHtml =
      part !== undefined
        ? inWords({ quantityHtml: qLabel(quantity), nameHtml: escapeHtml(part), to: '' })
        : node !== undefined
          ? voltageHtml(node)
          : /^\w+$/.test(what)
            ? qLabel(what)
            : escapeHtml(what);
    if (block !== undefined)
      return { nameHtml: `${nameHtml} in block ${escapeHtml(block)}`, to: rows.rowOf(block) };
    return { nameHtml, to: rows.rowOf(what) };
  }
  const unitOf = ({ what }: Entry): string | undefined => rows.reader.unitOf(what);
  const shown = (v: number, unit: string | undefined): string =>
    formatDisplay(v, unit, undefined, true, true);

  const group = (sentence: string, of: readonly ChangeRow[], isClosed = false): ChangeGroup[] =>
    of.length ? [{ sentence, rows: of, isClosed }] : [];
  const alone = (sentence: string): ChangeGroup => ({ sentence, rows: [], isClosed: false });

  /** What the earlier sheet stated for an entry. */
  const said = (entry: Entry & { readonly is?: string | number }): string | undefined =>
    typeof entry.is === 'number' ? shown(entry.is, unitOf(entry)) : entry.is;

  const ends = endsSentence(toSet);
  const noForm = toSet.filter(({ why }) => why === 'no form');
  const isMoved = ({ sheet, what }: Entry): boolean =>
    moved.some((m) => m.sheet === sheet && m.what === what);
  const byCircuit = removed.filter(
    (r) => ['nodes', 'current', 'circuit', 'table'].includes(r.why) && !isMoved(r),
  );
  const leftOut = removed.filter(({ why }) => why === 'limit' || why === 'unread');
  const otherSheets = removed.filter(({ why }) => why === 'other sheet');
  return [
    ...(ends ? [alone(ends)] : []),
    ...group(
      'These statements have no place in the new format.',
      noForm.map((entry) => ({
        ...named(entry),
        ...(entry.is === undefined ? {} : { was: `= ${said(entry)}` }),
      })),
    ),
    ...toSet
      .filter(({ why }) => why === 'damaged')
      .map(({ what }) => alone(`The tool could not read ${lostText(what)}.`)),
    ...group(
      'The circuit gives another value than the earlier sheet.',
      moved.map((m) => {
        const unit = unitOf(m);
        return { ...named(m), values: [shown(m.earlier, unit), shown(m.converted, unit)] };
      }),
    ),
    ...renamed.map(({ sheet, kind, from, to }) =>
      alone(`${NOUNS[kind]} ${from}${inBlock({ sheet })} is now ${to}.`),
    ),
    ...otherSheets.map((entry) => {
      const block = entry.what.replace(/\.ref$/, '');
      const own = entry.sheet === undefined ? sheetFile.entryOf(file, 'part', block) : undefined;
      const ref = own && sheetFile.at(file, [...own, 'ref']);
      return alone(
        `Block ${insideOf(entry, block)} has its own version of ${lastPart(String(entry.is))}${
          typeof ref === 'string' ? `, and that version is now ${lastPart(ref)}` : ''
        }.`,
      );
    }),
    ...group(
      `The circuit now gives ${count(byCircuit.length, 'value')} that the earlier sheet stated.`,
      byCircuit.map((entry) => ({
        ...named(entry),
        was: said(entry) ?? endsText(entry.range, unitOf(entry)),
      })),
      true,
    ),
    ...group(
      `${count(leftOut.length, 'entry', 'entries')} ${leftOut.length === 1 ? 'is' : 'are'} left out, because no result needs ${leftOut.length === 1 ? 'it' : 'them'}.`,
      leftOut.map((entry) => ({ ...named(entry), was: said(entry) })),
      true,
    ),
  ];
}

const NOUNS = { value: 'Value', part: 'Part', node: 'Node' } as const;

/** The name of a library sheet without its directory. */
const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** A damaged description or note in words. */
function lostText(what: string): string {
  const [, name, key] = /^(?:(.*)\.)?(\w+)$/.exec(what) ?? [];
  const word = key === 'displayUnit' ? 'display unit' : key;
  return name === undefined ? `the ${word}` : `the ${word} of ${name}`;
}

function endsText(
  { min, max }: { readonly min?: number; readonly max?: number } = {},
  unit?: string,
): string | undefined {
  return min === undefined || max === undefined ? undefined : rangeText(min, max, { unit });
}
