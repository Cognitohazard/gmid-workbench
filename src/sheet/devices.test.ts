// The device and the table of each transistor of a sheet: one that it names itself, or that of the nearest
// block around it.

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
  entries: [],
  ...over,
});
const sheet = (over: Partial<LinedSheet>): LinedSheet => ({
  title: '',
  formatVersion: 2,
  params: [],
  equations: [],
  checks: [],
  transistors: [],
  blocks: [],
  ...over,
});
/** A sheet with the transistor `in` and the block `bias`, which has the transistors `ref` and `out`. */
const amp = (device?: string, out?: Partial<TransistorLine>): LinedSheet =>
  sheet({
    transistors: [line('in')],
    blocks: [
      {
        name: 'bias',
        at: 1,
        ...(device === undefined ? {} : { device }),
        doc: sheet({ transistors: [line('ref'), line('out', { at: 1, ...out })] }),
      },
    ],
  });

describe('what each transistor of a sheet is on', () => {
  it('is the device that it names, or that of the nearest block around it', () => {
    const on = devicesOf(amp('lvt', { device: 'pmos' }), { table: own }, resolve);
    expect([...on]).toEqual([
      ['givens', { table: own }],
      ['in', { table: own }],
      ['bias', { device: 'lvt', table: tables.lvt }],
      ['bias.ref', { device: 'lvt', table: tables.lvt }],
      ['bias.out', { device: 'pmos', table: tables.pmos }],
    ]);
  });

  it('is the device alone where nothing says which tables are loaded', () => {
    const on = devicesOf(amp('lvt', { device: 'pmos' }));
    expect([...on].map(([path, { device, table }]) => [path, device, table])).toEqual([
      ['givens', undefined, undefined],
      ['in', undefined, undefined],
      ['bias', 'lvt', undefined],
      ['bias.ref', 'lvt', undefined],
      ['bias.out', 'pmos', undefined],
    ]);
  });

  it('has the reason in place of a table, and so has everything inside a block without one', () => {
    const on = devicesOf(amp('hvt', { device: 'pmos' }), { table: own }, resolve);
    const without = { binding: 'hvt', name: 'the device hvt', problem: 'not-at-condition' };
    expect(on.get('in')).toEqual({ table: own });
    expect(on.get('bias')).toEqual({ device: 'hvt', without });
    expect(on.get('bias.ref')).toEqual({ device: 'hvt', without });
    expect(on.get('bias.out')).toEqual({ device: 'pmos', without });
  });

  it('has no table of the other channel type than a transistor states', () => {
    const at = (type: 'n' | 'p') =>
      devicesOf(amp(undefined, { device: 'pmos', polarity: type }), { table: own }, resolve).get(
        'bias.out',
      );
    expect(at('p')).toEqual({ device: 'pmos', table: tables.pmos });
    expect(at('n')?.without?.problem).toBe('other-type');
  });

  it('has no table where several devices have the channel type that a transistor declares', () => {
    const channel = { polarity: 'p', candidates: ['pfet', 'pfet_hvt'], process: 'demo' } as const;
    const on = devicesOf(amp(undefined, { channel }), { table: own }, resolve);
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
