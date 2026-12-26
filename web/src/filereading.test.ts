import {
  DEFAULT_DIMENSIONS,
  columnOf,
  conditionOf,
  inMemory,
  tableIn,
  type ConditionDimension,
} from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { readFile, type FileOrder, type FileReply } from './filereading';

const FILE = `# device: nch
# corner: tt
# temp: 27
l,vgs,vds,vsb,id,gm
1e-6,0.3,0.6,0,1e-7,2e-6
1e-6,0.6,0.6,0,1e-6,1e-5
1e-6,0.9,0.6,0,1e-5,5e-5
`;

/** What the reader answers for the text of a file, by default with nothing set on the import screen. */
function answers(text: string, more: Partial<FileOrder> = {}): FileReply[] {
  const said: FileReply[] = [];
  const order: FileOrder = {
    source: new TextEncoder().encode(text).buffer as ArrayBuffer,
    name: 'nch.csv',
    startedWith: DEFAULT_DIMENSIONS,
    dimensions: DEFAULT_DIMENSIONS,
    set: { cells: {}, declared: [] },
    ...more,
  };
  readFile(order, (m) => said.push(m));
  return said;
}
/** The last answer, which holds the table or says why there is none. */
const endOf = (text: string, more?: Partial<FileOrder>): FileReply => answers(text, more).at(-1)!;
function tableOf(text: string, more?: Partial<FileOrder>) {
  const end = endOf(text, more);
  if (!('read' in end)) throw new Error(JSON.stringify(end));
  return end.read;
}

describe('readFile', () => {
  it('gives the table with its values, its findings and its header', () => {
    const { values, entry } = tableOf(FILE);
    const { grid } = tableIn(entry.table, inMemory(values));
    expect([...columnOf(grid, 'gm')!]).toEqual([2e-6, 1e-5, 5e-5]);
    expect(conditionOf(entry.table.id)).toEqual({ corner: 'tt', temp: 27 });
    expect(entry.warnings.map((w) => w.rule)).toContain('vgs-step');
  });

  it('says which share is done, from 0 up to 1', () => {
    const shares = answers(FILE).flatMap((m) => ('share' in m ? m.share : []));
    expect(shares[0]).toBe(0);
    expect(shares.at(-1)).toBe(1);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
  });

  it('lets a comment below the data count, and what the designer typed count more', () => {
    const late = `${FILE}# corner: ss\n# temp: 85\n`;
    expect(conditionOf(tableOf(late).entry.table.id)).toEqual({ corner: 'ss', temp: 85 });
    const set = { cells: { device: 'nch', corner: 'ff', temp: '27' }, declared: ['corner'] };
    expect(conditionOf(tableOf(late, { set }).entry.table.id)).toEqual({ corner: 'ff', temp: 85 });
  });

  it('checks the table at the condition that the designer set', () => {
    const vdd: ConditionDimension = { name: 'vdd', kind: 'number' };
    const dimensions = [...DEFAULT_DIMENSIONS, vdd];
    const rules = (set: FileOrder['set']): string[] =>
      tableOf(FILE, { dimensions, set }).entry.warnings.map((w) => w.rule);
    expect(rules({ cells: { vdd: '' }, declared: [] })).toContain('condition-left-out');
    const typed = { cells: { vdd: '1.8' }, declared: ['vdd'] };
    expect(rules(typed)).not.toContain('condition-left-out');
  });

  it('takes a dimension out that the import screen took out', () => {
    const dimensions = DEFAULT_DIMENSIONS.filter((d) => d.name !== 'corner');
    expect(conditionOf(tableOf(FILE, { dimensions }).entry.table.id)).toEqual({ temp: 27 });
  });

  it('says why a file gives no table', () => {
    expect(endOf(FILE.replace('1e-5,5e-5', '1e-5'))).toEqual({
      refused: 'Line 7 has 5 cells, and the header has 6 columns. Correct that line.',
    });
    const set = { cells: { device: ' ' }, declared: ['device'] };
    expect(endOf(FILE, { set })).toEqual({ refused: 'a table needs a device name' });
  });
});
