// Which values have their field in a row of the Design tab, what the author of the sheet wrote about them, and
// the ranges of those that the designer chooses.

import { choicesIn, sheetFile } from '@gmid/mostab-core';
import { Fields, idOf, nodeRowId, valueOf, type FieldView } from './filefields';
import type { CountedFile, FileRows } from './filerows';
import { isFinger } from './fingerrows';
import { mathPlain, qLabel } from './labels';

const { at, statedAt } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;

/** What the author of the sheet wrote about a row, or about a value that has its field in the row. */
export interface AuthorNote {
  /** The name of that field, where the row can have several. */
  readonly ofHtml?: string;
  /** The text of the author, which can have formulas in it (mathText). */
  readonly text: string;
}

/** The range of a choice that is typed. An end that is empty sets no limit there. */
export interface TypedRange {
  /** The id of the row that has the field of the value. */
  readonly row: string;
  readonly param: string;
  /** The name of the value, where the row can have several. */
  readonly ofHtml?: string;
  readonly min: FieldView;
  readonly max: FieldView;
}

/** The notes of a row as plain text, for a tooltip. */
export const notesText = (notes: readonly AuthorNote[] | undefined): string | undefined =>
  notes?.map(({ text }) => mathPlain(text)).join('\n');

/** A row, and the entry of the sheet that it is or that has its field in it. */
interface InRow {
  readonly row: string;
  /** The path of a field, for a number that has no name in the sheet. */
  readonly entry: Path;
  /** What stands in the field of a value. */
  readonly stated?: sheetFile.Stated;
  readonly view?: FieldView;
  /** The name of the value in a row that has several fields. */
  readonly ofHtml?: string;
}

/** The entry of each row, and the values that have their field in it. A value whose field stands in
 *  another row is there. */
export function valuesInRows(
  { pair, file }: Pick<CountedFile, 'pair' | 'file'>,
  fields: Fields,
  rows: Pick<
    FileRows,
    | 'finger'
    | 'groups'
    | 'outside'
    | 'nodes'
    | 'components'
    | 'blocks'
    | 'requirements'
    | 'equations'
    | 'values'
  >,
): InRow[] {
  const found: InRow[] = [];
  const write = (row: string, entry: Path): void => void found.push({ row, entry });
  const equations = new Set(rows.equations.map(({ id }) => id));
  const written = new Set<string>();
  const writeValue = (id: string, view: FieldView | undefined, ofHtml?: string): void => {
    if (!view) return;
    const place = view.path[0] === 'params' ? view.path : valueOf(file, view.path);
    const entry = place ? place.slice(0, 2) : view.path;
    const isElsewhere =
      entry[0] === 'equations'
        ? equations.has(idOf(entry))
        : fields.at(place ?? entry)?.id !== view.id;
    if (isElsewhere || written.has(idOf(entry))) return;
    written.add(idOf(entry));
    found.push({ row: id, entry, view, stated: statedAt(pair, view.path), ofHtml });
  };
  if (rows.finger) writeValue(rows.finger.id, rows.finger);
  for (const { path, length, finger, width, setBy } of rows.groups.flatMap((group) => group.rows)) {
    const id = idOf(path);
    write(id, path);
    if (typeof length !== 'string') writeValue(id, length, qLabel('L'));
    writeValue(id, finger?.field, 'finger width');
    writeValue(id, width?.factor, qLabel('W'));
    for (const { quantity, field } of setBy) writeValue(id, field, qLabel(quantity));
  }
  for (const { path, fields: views } of rows.blocks) {
    write(idOf(path), path);
    for (const view of views) writeValue(idOf(path), view, qLabel(String(view.path[3])));
  }
  for (const { path, field } of [...rows.outside, ...rows.components]) {
    const part = path.slice(0, 2);
    write(idOf(part), part);
    writeValue(idOf(part), field);
  }
  for (const { path, field } of rows.requirements) {
    write(idOf(path), path);
    writeValue(idOf(path), field);
  }
  for (const { name, field } of rows.nodes) writeValue(nodeRowId(name), field);
  for (const { equation } of rows.equations)
    if (equation) write(idOf(equation.path), equation.path);
  for (const view of rows.values) writeValue(idOf(view.path.slice(0, 2)), view);
  return found;
}

/** What the author wrote about each row and about its values. */
export function authorNotesOf(
  file: FileSheet,
  inRows: readonly InRow[],
): Map<string, AuthorNote[]> {
  const notes = new Map<string, AuthorNote[]>();
  for (const { row, entry, stated, ofHtml } of inRows)
    for (const key of ['note', 'justification']) {
      const own = key === 'note' && !stated?.param ? stated?.held.note : undefined;
      const text = at(file, [...entry, key]) ?? own;
      if (typeof text === 'string' && text.trim())
        notes.set(row, [...(notes.get(row) ?? []), { ofHtml, text }]);
    }
  return notes;
}

/** The range of each choice that has a typed number in one of the rows. */
export function typedRangesOf(
  { pair, lines }: Pick<CountedFile, 'pair' | 'lines'>,
  inRows: readonly InRow[],
): TypedRange[] {
  const choices = new Set(choicesIn(lines).map(({ name }) => name));
  // These fields aren't in the row, so they are not among those that show a place of the sheet.
  const fields = new Fields(pair);
  return inRows.flatMap(({ row, entry, view, stated, ofHtml }) => {
    if (!view || !stated || view.state !== 'typed') return [];
    const { value, name } = stated;
    if (!choices.has(name) || typeof value !== 'number') return [];
    // A finger width is one of the loaded ones, so it has no range.
    if (isFinger(entry)) return [];
    const end = (key: 'min' | 'max', word: string): FieldView =>
      fields.add([...entry, 'range', key], `${word} ${view.labelHtml}`);
    return [{ row, param: name, ofHtml, min: end('min', 'Lowest'), max: end('max', 'Highest') }];
  });
}
