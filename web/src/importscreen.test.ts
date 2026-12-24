import { sheetFile, type SheetDoc } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { partsBoundTo } from './importscreen';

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
