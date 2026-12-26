import { describe, expect, it } from 'vitest';
import { importMostab, tableFileOf } from '@gmid/mostab-core';
import { generateDemoDevice, toMostabCsv } from '../../src/demo/index';
import type { FoundFile, Place } from './places';
import { baseName, csvsOf, openFile, openFiles, TableFile } from './tablefiles';

const TABLE = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.6 },
  vsb: { min: 0, max: 0, step: 1 },
});
const csvAt = (corner: string): string =>
  toMostabCsv({ ...TABLE, id: { device: 'nmos_demo', condition: { corner, temp: 27 } } });
function gmidOf(csv: string): Uint8Array<ArrayBuffer>[] {
  const read = importMostab(new TextEncoder().encode(csv));
  if (!read.ok) throw new Error(read.errors[0].message);
  return tableFileOf(read.dataset.tables[0]) as Uint8Array<ArrayBuffer>[];
}

const FOLDER: Place = { id: 'a', name: 'tables', isFolder: true };
const found = (path: string, content: BlobPart[], place = FOLDER): FoundFile => ({
  file: new File(content, path.split('/').at(-1)!),
  path,
  place,
});
const [tt, ss] = ['tt', 'ss'].map(csvAt);
const open = async (f: FoundFile): Promise<TableFile> => {
  const file = await openFile(f);
  if (!(file instanceof TableFile)) throw new Error(file.errors[0].message);
  return file;
};

describe('opening table files', () => {
  it('gives the header, and leaves the values in the file', async () => {
    const bytes = gmidOf(tt);
    const file = await open(found('tt.gmid', bytes));
    expect(file.table.id).toEqual({ device: 'nmos_demo', condition: { corner: 'tt', temp: 27 } });
    expect(file.values.size).toBe(bytes.slice(1).reduce((n, b) => n + b.length, 0));
  });

  it('tells a table by its content and not by its name', async () => {
    const files = [gmidOf(tt), gmidOf(tt), gmidOf(ss)];
    const keys = await Promise.all(
      files.map(async (f, i) => (await open(found(`${i}.gmid`, f))).key),
    );
    expect(keys[0]).toBe(keys[1]);
    // The same numbers with another corner are another table.
    expect(keys[0]).not.toBe(keys[2]);
  });

  it('names the files that do not open, and opens the others', async () => {
    const whole = await new Blob(gmidOf(tt)).arrayBuffer();
    const files = [
      found('tt.gmid', [whole]),
      found('cut.gmid', [whole.slice(0, whole.byteLength - 9)]),
      found('text.gmid', ['nothing']),
      found('tt.csv', [tt]),
    ];
    const { opened, refused } = await openFiles(files, []);
    expect(opened.map((f) => f.found.path)).toEqual(['tt.gmid']);
    expect(refused.map((f) => [f.found.path, f.errors[0].kind])).toEqual([
      ['cut.gmid', 'cut-off-file'],
      ['text.gmid', 'no-table-file'],
    ]);
  });
});

describe('the CSV files beside table files', () => {
  const paths = (files: readonly FoundFile[]): string[] => files.map((f) => f.path);

  it('leaves out a CSV that a table file was made from, wherever it is', async () => {
    const own = await open(found('new/tt.gmid', gmidOf(tt)));
    const csv = found('old/tt.mostab.csv', [tt]);
    expect(await csvsOf([csv], [own])).toEqual({ alone: [], differ: [] });
    expect(await csvsOf([csv], [], [own.table.csv])).toEqual({ alone: [], differ: [] });
  });

  it('tells a CSV that differs from the table file beside it from one that has none', async () => {
    const own = await open(found('a/tt.gmid', gmidOf(tt)));
    const files = [found('a/tt.mostab.csv', [ss]), found('b/tt.csv', [ss])];
    const { alone, differ } = await csvsOf(files, [own]);
    expect([paths(alone), paths(differ)]).toEqual([['b/tt.csv'], ['a/tt.mostab.csv']]);
  });

  it('compares no names of files that were chosen alone', async () => {
    const place = (id: string): Place => ({ id, name: id, isFolder: false });
    const own = await open(found('tt.gmid', gmidOf(tt), place('x')));
    const { alone, differ } = await csvsOf([found('tt.csv', [ss], place('y'))], [own]);
    expect([paths(alone), paths(differ)]).toEqual([['tt.csv'], []]);
  });

  it('cuts both endings of a CSV off its name', () => {
    expect(['a/tt.mostab.csv', 'tt.gmid', 'x.1.CSV'].map(baseName)).toEqual(['a/tt', 'tt', 'x.1']);
  });
});
