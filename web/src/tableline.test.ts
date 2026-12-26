import { describe, expect, it } from 'vitest';
import { linesOf, type FilesNow, type TableLine } from './tableline';

const NOW: FilesNow = {
  folder: 'sky130-tables',
  isGone: false,
  count: 18,
  closed: [],
  missing: [],
  damaged: [],
  replaced: [],
  csvs: [],
};
const textOf = ({ text }: TableLine): string =>
  text
    .map((p) => (typeof p === 'string' ? p : 'counts' in p ? `[${p.counts}]` : p.folder))
    .join('');
/** The text of each line with its button. */
const said = (now: Partial<FilesNow>, canRemember = true): string[] =>
  linesOf({ ...NOW, ...now }, canRemember).map((l) =>
    [textOf(l), ...(l.act ? [l.act.kind, l.act.label] : [])].join(' | '),
  );
const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${i}`);

describe('the lines about the files of the designer', () => {
  it('says nothing while every file is open', () => {
    expect(said({})).toEqual([]);
  });

  it('asks to open a folder, or to drop it where the browser keeps none', () => {
    expect(said({ closed: names(18) })).toEqual([
      '18 tables are in the folder sky130-tables. | open | Open',
    ]);
    expect(said({ closed: names(1) }, false)).toEqual([
      '1 table is in the folder sky130-tables. Drop it on the page to calculate. | files | Choose files',
    ]);
    expect(said({ folder: undefined, closed: names(2) }, false)).toEqual([
      '2 tables are in files that you chose. | files | Choose files',
    ]);
  });

  it('names a folder that moved, and the files that are missing in one', () => {
    expect(said({ isGone: true, missing: names(18) })).toEqual([
      'The folder sky130-tables moved or has another name. | folder | Choose folder',
    ]);
    expect(said({ missing: names(1) })).toEqual([
      '[1 of 18 tables] is not in sky130-tables. | folder | Choose folder',
    ]);
    expect(said({ folder: undefined, count: 3, missing: names(2) })).toEqual([
      '[2 of 3 files] that you chose moved or have other names. | files | Choose files',
    ]);
  });

  it('gives each kind of change its own line and button', () => {
    expect(said({ replaced: names(1), damaged: names(2), csvs: names(6) })).toEqual([
      '[1 file] in sky130-tables now holds another table. | use | Use it',
      '[The files of 2 tables] are damaged. Replace them, or load the CSV files.',
      '[6 CSV files] in sky130-tables differ from their .gmid files. | read | Read them',
    ]);
    expect(said({ damaged: ['nfet_01v8 at tt'] })).toEqual([
      'The file of nfet_01v8 at tt is damaged. Replace it, or load the CSV.',
    ]);
  });

  it('hides only the line about CSV files', () => {
    const lines = linesOf({ ...NOW, closed: names(1), csvs: names(1) }, true);
    expect(lines.map((l) => !!l.canClose)).toEqual([false, true]);
  });
});
