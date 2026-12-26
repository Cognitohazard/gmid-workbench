// The device and the table of each transistor of a sheet: one that it names itself, or that of the
// sheet.

import { describe, expect, it } from 'vitest';
import type { DeviceTable } from '../types';
import type { DeviceResolver } from './circuit';
import { devicesOf } from './devices';
import { table } from './library.fixtures';
import type { LinedSheet, TransistorLine } from './lines';

const named = (device: string, type: 'n' | 'p' = 'n'): DeviceTable => ({
  ...table,
  id: { ...table.id, device },
  meta: { ...table.meta, polarity: { device: type, signedInput: false } },
});
const own = named('nfet');
const tables: Record<string, DeviceTable> = { lvt: named('nfet_lvt'), pmos: named('pfet', 'p') };
const resolve: DeviceResolver = Object.assign((binding: string) => tables[binding], {
  nameOf: (binding: string) => `the device ${binding}`,
  whyNot: () => 'not-at-condition' as const,
});

const line = (name: string, over: Partial<TransistorLine> = {}): TransistorLine => ({
  name,
  at: 0,
  states: {},
  ...over,
});
const sheet = (over: Partial<LinedSheet>): LinedSheet => ({
  title: '',
  params: [],
  equations: [],
  checks: [],
  transistors: [],
  blocks: [],
  ...over,
});
/** A sheet with the transistor `in` and the block `bias`, which has the transistors `ref` and `out`. */
const amp = (ref: Partial<TransistorLine> = {}, out: Partial<TransistorLine> = {}): LinedSheet =>
  sheet({
    transistors: [line('in')],
    blocks: [
      {
        name: 'bias',
        at: 1,
        doc: sheet({ transistors: [line('ref', ref), line('out', { at: 1, ...out })] }),
      },
    ],
  });
/** The device of each part of a sheet, with the device that its table names. A table is too long to print. */
const devicesIn = (...args: Parameters<typeof devicesOf>): unknown[] =>
  [...devicesOf(...args)].map(([path, { device, table }]) => [path, device, table?.id.device]);

describe('what each transistor of a sheet is on', () => {
  it('is the device that it names, or that of the sheet', () => {
    const doc = amp({ device: 'lvt' }, { device: 'pmos' });
    expect(devicesIn(doc, { table: own }, resolve)).toEqual([
      ['givens', undefined, 'nfet'],
      ['in', undefined, 'nfet'],
      ['bias', undefined, 'nfet'],
      ['bias.ref', 'lvt', 'nfet_lvt'],
      ['bias.out', 'pmos', 'pfet'],
    ]);
  });

  it('is the device alone where nothing says which tables are loaded', () => {
    expect(devicesIn(amp({ device: 'lvt' }, { device: 'pmos' }))).toEqual([
      ['givens', undefined, undefined],
      ['in', undefined, undefined],
      ['bias', undefined, undefined],
      ['bias.ref', 'lvt', undefined],
      ['bias.out', 'pmos', undefined],
    ]);
  });

  it('has the reason in place of a table that is not there', () => {
    const on = devicesOf(amp({ device: 'hvt' }), { table: own }, resolve);
    const without = { binding: 'hvt', name: 'the device hvt', problem: 'not-at-condition' };
    expect(on.get('bias.ref')).toEqual({ device: 'hvt', without });
    expect(on.get('bias.out')?.table).toBe(own);
  });

  it('has no table of the other channel type than a transistor states', () => {
    const at = (polarity: 'n' | 'p') =>
      devicesOf(amp({}, { device: 'pmos', polarity }), { table: own }, resolve).get('bias.out');
    expect(at('p')?.table).toBe(tables.pmos);
    expect(at('n')?.table).toBeUndefined();
    expect(at('n')?.without?.problem).toBe('other-type');
  });

  it('has no table where several devices have the channel type that a transistor declares', () => {
    const channel = { polarity: 'p', candidates: ['pfet', 'pfet_hvt'], process: 'demo' } as const;
    const on = devicesOf(amp({}, { channel }), { table: own }, resolve);
    expect(on.get('bias.out')).toEqual({
      without: {
        binding: '',
        name: 'p-channel device of this process',
        problem: 'unchosen',
        candidates: ['pfet', 'pfet_hvt'],
      },
    });
  });
});
