import { describe, expect, it } from 'vitest';
import { sheetFile } from '@gmid/mostab-core';
import { devicesNamed, withDevice } from './parts';

describe('the tables of a design', () => {
  const on = (name: string) => ({
    ...{ name, type: 'n' as const, L: 'L' },
    ...{ d: 'd', g: 'g', s: 'gnd', b: 'gnd', W: '2*L' },
  });
  const file = (title: string, rest: Partial<sheetFile.FileSheet>): sheetFile.FileSheet => ({
    ...{ formatVersion: 3, title },
    ...rest,
  });
  const mirror = file('mirror', { transistors: [on('ref'), on('out')] });
  const { sheet, design } = sheetFile.emptyPair(
    file('ota', {
      transistors: [on('M1'), on('M2')],
      blocks: [{ name: 'B', ref: 'mirror' }],
      sheets: [{ name: 'mirror', sheet: mirror }],
    }),
  );
  const ota = { sheet, design: { ...design, tables: { M1: 'nch', 'B.ref': 'lvt' } } };
  const named = (pair: sheetFile.Pair) =>
    devicesNamed(pair).map(({ path, device }) => `${path.join('.')}: ${device}`);

  it('are listed for each transistor, also in a block', () => {
    expect(named(ota)).toEqual(['M1: nch', 'B.ref: lvt']);
  });

  it('change in the design, and the sheet stays as it was', () => {
    const next = withDevice(withDevice(ota, ['M1'], 'pdk'), ['B', 'ref'], 'pdk');
    expect(named(next)).toEqual(['M1: pdk', 'B.ref: pdk']);
    expect(next.sheet).toBe(sheet);
    expect(withDevice(withDevice(next, ['M1'], 'nch'), ['B', 'ref'], 'lvt')).toEqual(ota);
  });

  it('stay where the path leads to nothing', () => {
    expect(withDevice(ota, ['X', 'M9'], 'pdk')).toBe(ota);
  });
});
