import { describe, expect, it } from 'vitest';
import {
  countText,
  itemText,
  keptBytes,
  rowName,
  sizeText,
  tableGroups,
  type TableItem,
} from './tablelist';

const item = (key: string, more: Partial<TableItem> = {}): TableItem => ({
  key,
  condition: 'tt',
  bytes: 4.6e6,
  stored: true,
  ...more,
});
const nmos = [
  item('n.tt', { place: 'a' }),
  item('n.ss', { place: 'a' }),
  item('n.ff', { place: 'file' }),
];
const pmos = [item('p.tt'), item('p.ss', { stored: false })];
const DEVICES = [
  { uid: 'n', name: 'nfet_01v8', tables: nmos },
  { uid: 'p', name: 'pfet_01v8', tables: pmos },
];

describe('the list of the device tables', () => {
  it('has a group for each folder, one for single files and one for the browser', () => {
    const groups = tableGroups(DEVICES, [
      { id: 'a', name: 'sky130-tables' },
      { id: 'b', name: 'empty' },
    ]);
    const keys = groups.map((g) => [
      g.kind,
      g.folder,
      g.devices.map((d) => [d.uid, d.tables.map((t) => t.key)]),
    ]);
    expect(keys).toEqual([
      ['folder', 'sky130-tables', [['n', ['n.tt', 'n.ss']]]],
      ['files', undefined, [['n', ['n.ff']]]],
      ['browser', undefined, [['p', ['p.tt', 'p.ss']]]],
    ]);
  });

  it('counts only what the browser keeps', () => {
    expect(keptBytes(pmos)).toBe(4.6e6);
    expect(countText(pmos, 'browser')).toBe('2 tables · 4.6\u00a0MB · 1 this session only');
    expect(countText([pmos[1]], 'browser')).toBe('1 table · this session only');
    expect(countText(nmos, 'folder')).toBe('3 tables');
  });

  it('says of a table outside a folder that it is not kept', () => {
    expect(itemText(pmos[1], 'browser')).toBe('this session only');
    expect(itemText(pmos[1], 'folder')).toBe('4.6\u00a0MB');
  });

  it('names the files of two tables at one condition', () => {
    const [a, b, ss] = [
      item('a', { fileName: 'old.csv' }),
      item('b', { fileName: 'new.csv' }),
      item('ss', { condition: 'ss', fileName: 'ss.csv' }),
    ];
    expect([a, b, ss].map((t) => rowName(t, [a, b, ss]))).toEqual([
      'tt · old.csv',
      'tt · new.csv',
      'ss',
    ]);
  });

  it('gives a size with two digits', () => {
    expect([970_123, 1e9, 36_620_108, 0].map(sizeText)).toEqual([
      '970\u00a0kB',
      '1\u00a0GB',
      '37\u00a0MB',
      '0\u00a0B',
    ]);
  });
});
