import {
  DEFAULT_DIMENSIONS,
  importStart,
  sheetFile,
  type ConditionDimension,
  type SheetDoc,
  type TableStart,
} from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { deviceFit, partsBoundTo, rowFingers, rowOf, withDimensions } from './importscreen';

/** What the start of a file with these comments says of its table. */
function startOf(...comments: string[]): TableStart {
  const lines = ['device: nch', ...comments].map((c) => `# ${c}\n`).join('');
  const start = importStart(`${lines}vgs,id,gm\n0.3,1e-7,2e-6\n`);
  if (!start.ok) throw new Error(JSON.stringify(start.errors));
  return start.table;
}

describe('a table whose values are not read yet', () => {
  it('joins a device of the same process and polarity, and stands apart from another', () => {
    const bench = [startOf('pdk: a', 'polarity: n')];
    expect(deviceFit(startOf('corner: ss'), 'nch', bench)).toBe('joins');
    expect(deviceFit(startOf('pdk: b'), 'nch', bench)).toBe('apart');
    expect(deviceFit(startOf(), 'other', bench)).toBe('new');
    expect(deviceFit(startOf(), ' ', bench)).toBe('new');
  });

  it('shows its finger width where its device has several', () => {
    const rows = (...widths: string[]) =>
      widths.map((w) => rowOf(w, startOf(`finger_width: ${w}`), DEFAULT_DIMENSIONS));
    expect(rowFingers(rows('1e-6', '1e-6'), [])).toBeUndefined();
    expect(rowFingers(rows('1e-6', '2e-6'), [])).toHaveLength(2);
    expect(rowFingers(rows('1e-6'), [startOf('finger_width: 2e-6')])).toHaveLength(1);
  });

  it('takes the dimensions that the import screen has when it joins', () => {
    const vdd: ConditionDimension = { name: 'vdd', kind: 'number' };
    const [corner, temp] = ['corner', 'temp'].map((n) =>
      DEFAULT_DIMENSIONS.find((d) => d.name === n)!,
    );
    const row = rowOf('a.csv', startOf('vdd: 1.8'), [corner, temp]);
    const [joined] = withDimensions([row], [corner, temp], [corner, vdd]);
    expect(joined.cells).toEqual({ device: 'nch', corner: 'tt', vdd: '1.8' });
    expect(joined.declared).toEqual(['vdd']);
  });
});

describe('the parts of a sheet that are bound to a device', () => {
  const line = (name: string, device?: string) => ({
    ...{ name, type: 'n' as const, d: name, g: 'g', s: 'gnd', b: 'gnd', L: 1e-6, W: 1e-6 },
    ...(device ? { device } : {}),
  });

  const isNch = (binding: string): boolean => binding === 'nch';

  it('are the transistors of a sheet file, those in its blocks included', () => {
    const { lines } = sheetFile.readSheet({
      formatVersion: 3,
      title: 'two stages',
      ports: ['g'],
      imposed: { g: 0.6 },
      transistors: [line('M1', 'nch'), line('M2'), line('M3', 'other')],
      blocks: [{ name: 'X1', ref: 'stage', ports: { g: 'g' } }],
      sheets: [
        {
          name: 'stage',
          sheet: {
            formatVersion: 3,
            title: 'stage',
            ports: ['g'],
            imposed: { g: 0.6 },
            transistors: [line('M1', 'nch')],
          },
        },
      ],
    });
    expect(partsBoundTo(lines, isNch)).toEqual([
      { kind: 'transistor', path: 'M1' },
      { kind: 'transistor', path: 'X1.M1' },
    ]);
  });

  it('are the blocks of a sheet of the earlier format, at any depth', () => {
    const inner = { formatVersion: 2, title: 'inner', params: [], equations: [], checks: [] };
    const doc = {
      ...inner,
      blocks: [
        { name: 'cs', device: 'nch', doc: { ...inner, blocks: [{ name: 'a', device: 'nch' }] } },
      ],
    } as unknown as SheetDoc;
    expect(partsBoundTo(doc, isNch)).toEqual([
      { kind: 'block', path: 'cs' },
      { kind: 'block', path: 'cs.a' },
    ]);
    expect(partsBoundTo(undefined, isNch)).toEqual([]);
  });
});
