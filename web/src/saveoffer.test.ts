import { describe, expect, it } from 'vitest';
import type { TableStart } from '@gmid/mostab-core';
import type { ImportRow } from './importscreen';
import type { Place } from './places';
import { saveOffer } from './saveoffer';

const HANDLE = {} as FileSystemDirectoryHandle;
const FOLDER: Place = { id: 'a', name: 'sky130-tables', isFolder: true, handle: HANDLE };
/** The row of a CSV file of `size` bytes in a place. */
const row = (size: number, place = FOLDER, path = 'tt.csv'): ImportRow => ({
  name: path,
  table: {} as TableStart,
  cells: {},
  declared: [],
  from: { file: { size } as File, path, place, dimensions: [] },
});
const BENCH = { limit: 1e9, room: 1e9, differs: () => false };

describe('the offer to write CSV tables as table files', () => {
  it('is not there while the browser has room for them', () => {
    expect(saveOffer([row(36e6), row(47e6)], BENCH)).toBeUndefined();
    expect(saveOffer([], BENCH)).toBeUndefined();
  });

  it('names the size of the tables and the most that the browser keeps', () => {
    expect(saveOffer([row(4.6e9), row(4.6e9)], BENCH)).toEqual({
      folder: FOLDER,
      why: 'about 1.3\u00a0GB, and this browser keeps at most 1\u00a0GB',
      isLost: true,
    });
  });

  it('names the room that is left where that is the reason', () => {
    expect(saveOffer([row(3e9)], { ...BENCH, room: 0.2e9 })!.why).toBe(
      'about 420\u00a0MB, and this browser has room for 200\u00a0MB',
    );
  });

  it('is there for a CSV that differs from its table file, also where the browser has room', () => {
    const rows = [row(36e6), row(36e6, FOLDER, 'ss.csv')];
    const differs = ({ path }: { path: string }): boolean => path === 'ss.csv';
    expect(saveOffer(rows, { ...BENCH, room: Infinity, differs })).toEqual({
      folder: FOLDER,
      why: 'replaces 1 file',
      isLost: false,
    });
  });

  it('names no folder where the files are in several, or in none that the browser can find', () => {
    const other = { ...FOLDER, id: 'b' };
    const alone: Place = { id: 'c', name: 'tt.csv', isFolder: false, handle: HANDLE };
    const { handle: _, ...dropped } = FOLDER;
    for (const places of [[FOLDER, other], [alone], [dropped]]) {
      const offer = saveOffer(
        places.map((p) => row(9e9, p)),
        BENCH,
      )!;
      expect(offer.isLost).toBe(true);
      expect(offer.folder).toBeUndefined();
    }
  });
});
