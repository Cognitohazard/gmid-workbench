// Why a file that parses as JSON is not read as a sheet at all: the sentences an import shows.

import { describe, expect, it } from 'vitest';
import { sheetRefusal } from './load';

const LATER =
  'has format version 3. This app reads format version 2 and sheets with no version. Save the ' +
  'sheet in format version 2, or use a version of the app that reads it.';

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
    const later = { formatVersion: 3, params: [] };
    expect(sheetRefusal(later)).toBe(`The sheet ${LATER}`);
    const inner = { params: [], uses: [{ name: 'b', doc: later }] };
    expect(sheetRefusal({ params: [], blocks: [{ name: 'a', doc: inner }] })).toBe(
      `Block a.b ${LATER}`,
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
