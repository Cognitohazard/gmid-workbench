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

describe('the devices of a sheet file', () => {
  type FileSheet = sheetFile.FileSheet;
  const file = (title: string, rest: Partial<FileSheet>): FileSheet => ({
    ...{ formatVersion: 3, title },
    ...rest,
  });
  const on = (name: string, device?: string) =>
    ({
      ...{ name, type: 'n', ...(device ? { device } : {}) },
      ...{ d: 'd', g: 'g', s: 'gnd', b: 'gnd', L: 1e-6, W: 1e-6 },
    }) as sheetFile.FileTransistor;

  const mirror = file('mirror', { transistors: [on('ref', 'nch'), on('out')] });
  const bias = file('bias', {
    transistors: [on('M1', 'nch')],
    blocks: [{ name: 'X', ref: 'mirror', devices: { out: 'lvt' } }],
    sheets: [{ name: 'mirror', sheet: mirror }],
  });
  const ota = file('ota', {
    transistors: [on('M1', 'nch'), on('M2')],
    blocks: [
      { name: 'B', ref: 'bias' },
      { name: 'C', ref: 'bias', device: 'hvt', devices: { M1: 'lvt' } },
    ],
    sheets: [{ name: 'bias', sheet: bias }],
  });
  const named = (sheet: FileSheet) =>
    devicesNamed(sheet).map(({ path, kind, device }) => `${kind} ${path.join('.')}: ${device}`);

  it('are listed for each transistor and block, also inside its blocks', () => {
    expect(named(ota)).toEqual([
      'transistor M1: nch',
      'transistor B.M1: nch',
      'transistor B.X.ref: nch',
      'transistor B.X.out: lvt',
      'block C: hvt',
      'transistor C.M1: lvt',
      'transistor C.X.ref: nch',
      'transistor C.X.out: lvt',
    ]);
  });

  it('change where the block states them, and its sheet stays as it was', () => {
    const next = withDevice(withDevice(ota, ['M1'], 'pdk'), ['B', 'M1'], 'pdk');
    expect(next.transistors![0]).toEqual({ ...ota.transistors![0], device: 'pdk' });
    expect(next.blocks![0]).toEqual({ name: 'B', ref: 'bias', devices: { M1: 'pdk' } });
    expect(next.sheets).toEqual(ota.sheets);
    const back = withDevice(withDevice(next, ['M1'], 'nch'), ['B', 'M1'], 'nch');
    expect(JSON.stringify(back)).toBe(JSON.stringify(ota));
  });

  it('change inside a block of a block in the entry of the outer one, and its sheet stays as it was', () => {
    const next = withDevice(ota, ['B', 'X', 'ref'], 'pdk');
    expect(next.blocks![0]).toEqual({ name: 'B', ref: 'bias', devices: { 'X.ref': 'pdk' } });
    expect(next.sheets).toEqual(ota.sheets);
    // Block C has the same sheet, and its tables stay.
    expect(named(next).filter((x) => x.includes('pdk'))).toEqual(['transistor B.X.ref: pdk']);
    expect(JSON.stringify(withDevice(next, ['B', 'X', 'ref'], 'nch'))).toBe(JSON.stringify(ota));
    // The sheet of B names a table for X.out in the entry of X.
    const out = withDevice(ota, ['B', 'X', 'out'], 'pdk');
    expect(named(out)).toContain('transistor B.X.out: pdk');
    expect(JSON.stringify(withDevice(out, ['B', 'X', 'out'], 'lvt'))).toBe(JSON.stringify(ota));
  });

  it('change for a block in a block that names one', () => {
    const [X] = bias.blocks!;
    const onHvt = { ...bias, blocks: [{ ...X, device: 'hvt' }] };
    const sheet = { ...ota, sheets: [{ name: 'bias', sheet: onHvt }] };
    expect(named(sheet)).toContain('block B.X: hvt');
    const next = withDevice(sheet, ['B', 'X'], 'pdk');
    expect(next.blocks![0]).toEqual({ name: 'B', ref: 'bias', devices: { X: 'pdk' } });
    expect(named(next)).toContain('block B.X: pdk');
    expect(named(next)).toContain('block C.X: hvt');
  });

  it('stay where the path leads to nothing', () => {
    expect(withDevice(ota, ['B', 'M9'], 'pdk')).toBe(ota);
  });
});
