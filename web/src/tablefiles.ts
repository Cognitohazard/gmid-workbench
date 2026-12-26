// Opens the table files of the designer: the header of each is read, and its values stay in the file.
//
// No Svelte: every function takes what it needs.

import {
  CSV_END,
  csvMarkOf,
  openTableFile,
  tableFileStart,
  type AnyTable,
  type ConditionDimension,
  type CsvMark,
  type FileRefusal,
  type ImportHints,
  type TableHeader,
} from '@gmid/mostab-core';
import type { FoundFile, Place } from './places';

/** Whether a file is a table file by its name. Every other file of a table is a CSV. */
export const isTableFile = (name: string): boolean => /\.gmid$/i.test(name);

/** How much of a file is read at first. The header of an ordinary table is shorter. */
const START = 2 ** 16;

const bytesOf = async (part: Blob): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await part.arrayBuffer());

/** A table file that is open. It is a class, because the import screen holds it in its state, and Svelte would
 *  wrap a plain object there. The browser can't store such a wrapper. */
export class TableFile {
  readonly ok = true;
  /** What tells its table from every other one (keyOf). */
  readonly key: string;

  /** `table` has the identity that the file gives it, and `values` are the part of the file with its values. */
  constructor(
    readonly found: FoundFile,
    readonly table: TableHeader,
    readonly values: Blob,
  ) {
    this.key = keyOf(table);
  }

  /** The same file with another record of its place. */
  at(place: Place): TableFile {
    return new TableFile({ ...this.found, place }, this.table, this.values);
  }
}

/** A table file that does not open, and why. */
export interface RefusedFile extends FileRefusal {
  readonly found: FoundFile;
}

/** Opens a table file. Throws where the browser can't read the file. */
export async function openFile(
  found: FoundFile,
  hints?: Omit<ImportHints, 'filename'>,
): Promise<TableFile | RefusedFile> {
  const { file } = found;
  let head = await bytesOf(file.slice(0, START));
  const start = tableFileStart(head);
  if (!start.ok) return { ...start, found };
  if (start.size > head.length) head = await bytesOf(file.slice(0, start.size));
  const opened = openTableFile(head.subarray(0, start.size), file.size, {
    ...hints,
    filename: file.name,
  });
  if (!opened.ok) return { ...opened, found };
  return new TableFile(found, opened.table, file.slice(opened.at));
}

/** Opens every table file among `files`. */
export async function openFiles(
  files: readonly FoundFile[],
  dimensions: readonly ConditionDimension[],
): Promise<{ readonly opened: TableFile[]; readonly refused: RefusedFile[] }> {
  const all = await Promise.all(
    files
      .filter((f) => isTableFile(f.path))
      .map((found) =>
        openFile(found, { dimensions }).catch((e: unknown) => refusedFor(found, e as Error)),
      ),
  );
  return { opened: all.filter((f) => f.ok), refused: all.filter((f) => !f.ok) };
}

const refusedFor = (found: FoundFile, { message }: Error): RefusedFile => ({
  ok: false,
  found,
  errors: [{ kind: 'unreadable-file', message }],
});

/** What tells a table from every other one: its values, and the lines that stood above them in its file. Another
 *  version of the app gives the same, and so does another condition on the bench. */
export const keyOf = ({ facts, lines }: AnyTable): string =>
  [facts!.valuesHash, ...(lines ?? [])].join('\n');

/** What tells a CSV file from another version of itself, from its first and its last bytes. */
export async function markOf(file: File): Promise<CsvMark> {
  const at = Math.max(0, file.size - CSV_END);
  const [first, last] = await Promise.all([file.slice(0, CSV_END), file.slice(at)].map(bytesOf));
  const subarray = (from: number, to: number): Uint8Array =>
    from < at ? first.subarray(from, to) : last.subarray(from - at, to - at);
  return csvMarkOf({ length: file.size, subarray });
}

const isSameCsv = (a: CsvMark | undefined, b: CsvMark | undefined): boolean =>
  !!a && !!b && a.size === b.size && a.ends === b.ends;

/** The path of the file of a table without its ending. The command for device tables names its files so too. */
export const baseName = (path: string): string => path.replace(/(\.mostab)?\.[^./]+$/i, '');
/** Whether the table file of a CSV has the path `gmid`, by the name that the command gives it. */
const isBeside = (csv: string, gmid: string): boolean =>
  `${baseName(csv)}.gmid`.toLowerCase() === gmid.toLowerCase();

/** The CSV files among `files` that no table file was made from. `known` are the CSV files of the tables on the
 *  bench. In a folder, a CSV can also differ from the table file beside it, for example after a new sweep. */
export async function csvsOf(
  files: readonly FoundFile[],
  opened: readonly TableFile[],
  known: readonly (CsvMark | undefined)[] = [],
): Promise<{ readonly alone: FoundFile[]; readonly differ: FoundFile[] }> {
  const csvs = files.filter((f) => /\.csv$/i.test(f.path));
  const marks = await Promise.all(csvs.map((f) => markOf(f.file).catch(() => undefined)));
  const [alone, differ]: FoundFile[][] = [[], []];
  for (const [i, f] of csvs.entries()) {
    const isRead = [...opened.map((o) => o.table.csv), ...known].some((m) =>
      isSameCsv(m, marks[i]),
    );
    if (isRead) continue;
    const hasOwn =
      f.place.isFolder &&
      opened.some((o) => o.found.place === f.place && isBeside(f.path, o.found.path));
    (hasOwn ? differ : alone).push(f);
  }
  return { alone, differ };
}
