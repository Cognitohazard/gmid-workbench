// What the lines under the header say about the files of the designer, and which button each one has. Pure: the
// component (TableLine.svelte) draws them, and TablePlaces does what a button asks for.

import { plural } from './importscreen';

/** What a button of a line does. */
export type LineAct = 'open' | 'folder' | 'files' | 'use' | 'read';

export interface TableLine {
  /** The text in pieces. The one that counts something opens the list of its names. */
  readonly text: readonly LinePart[];
  readonly names: readonly string[];
  readonly act?: { readonly kind: LineAct; readonly label: string };
  /** The line has a button that hides it. */
  readonly canClose?: true;
}
export type LinePart = string | { readonly counts: string } | { readonly folder: string };

/** What the files of one folder are, or every file that was chosen alone. */
export interface FilesNow {
  /** The name of the folder. */
  readonly folder?: string;
  /** The folder is not where it was. */
  readonly isGone: boolean;
  /** How many tables of the bench are in it. */
  readonly count: number;
  /** The tables whose files are not open, that are not there, and that are damaged. */
  readonly closed: readonly string[];
  readonly missing: readonly string[];
  readonly damaged: readonly string[];
  /** The files that hold another table now, and the CSV files that differ from their table files. */
  readonly replaced: readonly string[];
  readonly csvs: readonly string[];
}

/** The lines about these files, in a browser that `canRemember` a folder or not. */
export function linesOf(now: FilesNow, canRemember: boolean): TableLine[] {
  const { folder, isGone, count, closed, missing, damaged, replaced, csvs } = now;
  const where: LinePart[] = folder === undefined ? ['that you chose'] : ['in ', { folder }];
  const choose: TableLine['act'] =
    folder !== undefined && canRemember
      ? { kind: 'folder', label: 'Choose folder' }
      : { kind: 'files', label: 'Choose files' };
  const lines: TableLine[] = [];
  const add = (names: readonly string[], text: LinePart[], more: Partial<TableLine> = {}): void =>
    void (names.length && lines.push({ text, names, ...more }));

  const isOne = closed.length === 1;
  const tables = plural(closed.length, 'table is', 'tables are');
  add(
    closed,
    folder === undefined
      ? [`${tables} in ${isOne ? 'a file' : 'files'} that you chose.`]
      : [
          `${tables} in the folder `,
          { folder },
          canRemember ? '.' : '. Drop it on the page to calculate.',
        ],
    { act: canRemember ? { kind: 'open', label: 'Open' } : choose },
  );
  if (isGone)
    add(missing, ['The folder ', { folder: folder! }, ' moved or has another name.'], {
      act: choose,
    });
  else
    add(
      missing,
      folder === undefined
        ? [
            { counts: `${missing.length} of ${plural(count, 'file', 'files')}` },
            ` that you chose moved or ${missing.length === 1 ? 'has another name' : 'have other names'}.`,
          ]
        : [
            { counts: `${missing.length} of ${plural(count, 'table', 'tables')}` },
            missing.length === 1 ? ' is not in ' : ' are not in ',
            { folder },
            '.',
          ],
      { act: choose },
    );
  const n = replaced.length;
  add(
    replaced,
    [
      { counts: plural(n, 'file', 'files') },
      ' ',
      ...where,
      n === 1 ? ' now holds another table.' : ' now hold other tables.',
    ],
    { act: { kind: 'use', label: n === 1 ? 'Use it' : 'Use them' } },
  );
  add(damaged, damagedText(damaged));
  const isOneCsv = csvs.length === 1;
  add(
    csvs,
    [
      { counts: plural(csvs.length, 'CSV file', 'CSV files') },
      ' ',
      ...where,
      isOneCsv ? ' differs from its .gmid file.' : ' differ from their .gmid files.',
    ],
    { act: { kind: 'read', label: isOneCsv ? 'Read it' : 'Read them' }, canClose: true },
  );
  return lines;
}

const damagedText = (names: readonly string[]): LinePart[] =>
  names.length === 1
    ? [`The file of ${names[0]} is damaged. Replace it, or load the CSV.`]
    : [
        { counts: `The files of ${plural(names.length, 'table', 'tables')}` },
        ' are damaged. Replace them, or load the CSV files.',
      ];
