import { describe, expect, it } from 'vitest';
import { sheetFile, type SheetBlock, type SheetDoc, type SheetResult } from '@gmid/mostab-core';
import {
  devicesNamed,
  partAt,
  partsIn,
  reportAt,
  withDevice,
  withPart,
  type PartPath,
} from './parts';

const sheet = (title: string, blocks?: SheetBlock[]): SheetDoc => ({
  title,
  params: [],
  equations: [],
  checks: [],
  ...(blocks && { blocks }),
});

/** An amplifier with a bias block, whose sheet has two transistors, and a load from the library. */
const amp = sheet('amplifier', [
  { name: 'in', device: 'nfet' },
  {
    name: 'bias',
    device: 'lvt',
    doc: sheet('bias', [{ name: 'ref' }, { name: 'out', device: 'hvt' }]),
  },
  { name: 'load', ref: 'loads/mirror' },
]);

describe('a transistor or a block of a sheet', () => {
  it('is found by its names from the top sheet down', () => {
    expect(partAt(amp, ['bias', 'out'])).toBe(amp.blocks![1].doc!.blocks![1]);
    const missing: PartPath[] = [[], ['out'], ['in', 'ref'], ['load', 'ref']];
    for (const path of missing) expect(partAt(amp, path)).toBeUndefined();
    expect(partsIn(amp)).toEqual(['in', 'bias', 'load']);
  });

  it('has its result under the same names, whatever the order is', () => {
    const report = { name: 'ref' };
    const result = { blocks: [{ name: 'bias', blocks: [report] }, { name: 'in' }] };
    expect(reportAt(result as unknown as SheetResult, ['bias', 'ref'])).toBe(report);
    expect(reportAt(result as unknown as SheetResult, ['load'])).toBeUndefined();
    expect(reportAt(undefined, ['in'])).toBeUndefined();
  });

  it('changes alone, and every other one stays the same object', () => {
    const next = withPart(amp, ['bias', 'ref'], (part) => ({ ...part, ref: 'x' }));
    expect(partAt(next, ['bias', 'ref'])).toEqual({ name: 'ref', ref: 'x' });
    expect(partAt(next, ['bias', 'out'])).toBe(partAt(amp, ['bias', 'out']));
    expect(partAt(next, ['in'])).toBe(partAt(amp, ['in']));
    expect(partAt(amp, ['bias', 'ref'])).toEqual({ name: 'ref' });
    expect(withPart(amp, ['load', 'ref'], () => ({ name: 'x' }))).toBe(amp);
  });

  it('is not found in a stored sheet whose blocks are no list', () => {
    const odd = { ...amp, blocks: { in: {} } } as unknown as SheetDoc;
    expect(partAt(odd, ['in'])).toBeUndefined();
    expect(partsIn(odd)).toEqual([]);
    expect(devicesNamed(odd)).toEqual([]);
  });
});

describe('the device of a transistor or a block', () => {
  it('is set by name, and goes back to the one around it', () => {
    const next = withDevice(amp, ['bias', 'ref'], 'nfet');
    expect(partAt(next, ['bias', 'ref'])?.device).toBe('nfet');
    expect(partAt(withDevice(next, ['bias', 'ref'], ''), ['bias', 'ref'])).toEqual({ name: 'ref' });
  });

  it('keeps its place in the file when it changes', () => {
    const next = withDevice(amp, ['bias'], 'nfet');
    expect(Object.keys(partAt(next, ['bias'])!)).toEqual(['name', 'device', 'doc']);
    expect(JSON.stringify(withDevice(next, ['bias'], 'lvt'))).toBe(JSON.stringify(amp));
  });

  it('is listed with its path where the sheet names one, outside the sheets of the library', () => {
    const [, , load] = amp.blocks!;
    const own = [{ name: 'inside', device: 'nfet' }];
    const withCopy = { ...amp, blocks: [...amp.blocks!, { ...load, doc: sheet('copy', own) }] };
    expect(devicesNamed(withCopy)).toEqual([
      { path: ['in'], kind: 'block', device: 'nfet' },
      { path: ['bias'], kind: 'block', device: 'lvt' },
      { path: ['bias', 'out'], kind: 'block', device: 'hvt' },
    ]);
  });
});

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
    devicesNamed(pair).map(({ path, kind, device }) => `${kind} ${path.join('.')}: ${device}`);

  it('are listed for each transistor, also in a block', () => {
    expect(named(ota)).toEqual(['transistor M1: nch', 'transistor B.ref: lvt']);
  });

  it('change in the design, and the sheet stays as it was', () => {
    const next = withDevice(withDevice(ota, ['M1'], 'pdk'), ['B', 'ref'], 'pdk');
    expect(named(next)).toEqual(['transistor M1: pdk', 'transistor B.ref: pdk']);
    expect(next.sheet).toBe(sheet);
    expect(withDevice(withDevice(next, ['M1'], 'nch'), ['B', 'ref'], 'lvt')).toEqual(ota);
  });

  it('stay where the path leads to nothing', () => {
    expect(withDevice(ota, ['X', 'M9'], 'pdk')).toBe(ota);
  });
});
