// Writes tables to files: as table files into a folder of the designer, or as downloads where the browser can't
// write into a folder. A CSV is always a download, which never replaces a file.

import { csvOf, tableFileHead, type AnyTable } from '@gmid/mostab-core';
import type { TableEntry } from './devstore';
import { download } from './export';
import { fileIn, writeFile, type FoundFile, type Place } from './places';
import type { Values } from './filereading';
import { baseName, openFile, TableFile } from './tablefiles';
import { plainHeader, readValues, storedValues } from './tablevalues.svelte';

/** A table that is written: its header, its values, and the path of its file without the ending. */
export interface Output {
  readonly table: AnyTable;
  readonly values: Values;
  readonly name: string;
}

/** What is written of a table on the bench. Its values stay where they are. */
export const outputOf = async (d: TableEntry): Promise<Output> => ({
  table: d.table,
  values: await storedValues(d.table),
  name: nameOf(d),
});

/** The name of a file of a table without its ending: the name of the file that it came from, else its device and
 *  its condition. */
function nameOf({ fileName, table }: TableEntry): string {
  if (fileName) return baseName(fileName);
  const { device, condition = {} } = table.id;
  const parts = Object.entries(condition).map(([name, value]) =>
    name === 'temp' ? `${value}C` : value,
  );
  return [device, ...parts].join('__').replace(/[^\w.+-]+/g, '_');
}

const tableFile = ({ table, values }: Output): Blob =>
  new Blob([tableFileHead(plainHeader(table)), values]);

/** Writes a table file into a folder, and gives the new file. It replaces a file that holds another table only
 *  where `isOver` allows it. */
export async function saveInto(out: Output, folder: Place, isOver = false): Promise<TableFile> {
  const opened = async (found: FoundFile): Promise<TableFile> => {
    const file = await openFile(found);
    if (!(file instanceof TableFile)) throw new Error(file.errors[0].message);
    return file;
  };
  const content = tableFile(out);
  const { key } = await opened({ file: new File([content], ''), path: '', place: folder });
  for (let n = 1; ; n++) {
    const path = `${out.name}${n > 1 ? `-${n}` : ''}.gmid`;
    const there = await fileIn(folder, path);
    if (!there || isOver) return opened(await writeFile(folder, path, content));
    const same = await opened(there).catch(() => undefined);
    if (same?.key === key) return same;
  }
}

/** Gives a table file as a download, which has no folder in its name. */
export const downloadTable = (out: Output): void =>
  downloadBlob(`${out.name.replace(/^.*\//, '')}.gmid`, tableFile(out));

/** Gives the CSV of `d` as a download. */
export async function downloadCsv(d: TableEntry): Promise<void> {
  const table = await readValues(d.table);
  // The browser can move the pieces of a large file out of the memory.
  const pieces: Blob[] = [];
  let [text, size] = [[] as string[], 0];
  const cut = (): void => {
    pieces.push(new Blob(text));
    [text, size] = [[], 0];
  };
  for (const rows of csvOf(table)) {
    text.push(rows);
    size += rows.length;
    if (size < PIECE) continue;
    cut();
    // The page answers between two pieces.
    await new Promise((resolve) => setTimeout(resolve));
  }
  cut();
  downloadBlob(`${nameOf(d)}.csv`, new Blob(pieces, { type: 'text/csv' }));
}
const PIECE = 2 ** 22;

function downloadBlob(name: string, content: Blob): void {
  const url = URL.createObjectURL(content);
  download(name, url);
  // The browser reads the content after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
