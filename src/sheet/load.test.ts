// Why a file that parses as JSON is not read as a sheet at all: the sentences an import shows.

import { describe, expect, it } from 'vitest';
import { sheetRefusal } from './load';

const later = (version: number, reads: string): string =>
  `has format version ${version}. This app reads format version ${reads} and sheets with no version. ` +
  `Save the sheet in format version ${reads}, or use a version of the app that reads it.`;

describe('sheetRefusal', () => {
  it('refuses a file that holds nothing a sheet holds', () => {
    for (const raw of [[1, 2], 'text', null, {}, { name: 'web', version: '1.0.0' }])
      expect(sheetRefusal(raw)).toBe('The file is not a sheet. Load a sheet file.');
  });

  it('reads a sheet with one of the keys, in either spelling', () => {
    for (const raw of [{ params: [] }, { rows: [] }, { blocks: [{ name: 'a', ref: 'x' }] }])
      expect(sheetRefusal(raw)).toBeUndefined();
  });

  it('names the format it cannot read, of the sheet or of a block at any depth', () => {
    expect(sheetRefusal({ formatVersion: 4, params: [] })).toBe(`The sheet ${later(4, '2 or 3')}`);
    // A sheet file is no block of an earlier sheet.
    const doc = { formatVersion: 3, params: [] };
    expect(sheetRefusal(doc)).toBe(`The sheet ${later(3, '2')}`);
    const inner = { params: [], uses: [{ name: 'b', doc }] };
    expect(sheetRefusal({ params: [], blocks: [{ name: 'a', doc: inner }] })).toBe(
      `Block a.b ${later(3, '2')}`,
    );
  });

  it('names a key written under both of its names, of the sheet or of a block', () => {
    const twice = { rows: [], equations: [] };
    const why = 'has both rows and equations, which are two names of one key. Keep one of them.';
    expect(sheetRefusal(twice)).toBe(`The sheet ${why}`);
    expect(sheetRefusal({ params: [], blocks: [{ name: 'a', doc: twice }] })).toBe(
      `Block a ${why}`,
    );
  });
});
