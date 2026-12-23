// The notes that a table owes only where something reads the figures they are about.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, withColumns } from '../demo';
import type { DeviceTable } from '../types';
import { expressionReadsNoted, readerNotes, readsNoted, tableFallbacks } from './index';

const demo = generateDemoDevice();
const { EF: _ef, ...meta } = demo.meta;
const noSlope: DeviceTable = { ...demo, meta };
const channel: DeviceTable = { ...demo, meta: { ...demo.meta, gateCapacitance: 'channel' } };

describe('readerNotes', () => {
  it('gives one note for each thing the table lacks, with its name and the fix', () => {
    expect(readerNotes(demo)).toEqual([]);
    expect(readerNotes(channel, 'table nch')).toEqual([
      {
        about: 'gate-capacitance',
        note: 'table nch has no overlap capacitance, so cgg, cgs and cgd read low and fT reads high',
        fix: 'Load a table that holds the total gate capacitance.',
      },
    ]);
    expect(readerNotes(noSlope)).toEqual([
      {
        about: 'flicker-slope',
        note:
          'the table gives no slope of the flicker noise, so the noise corner and the noise ' +
          'over a band assume a slope of 1',
        fix: 'Add a "# EF:" line with the slope to the table.',
      },
    ]);
  });

  it('gives no note about a slope that a column holds, and none is a fallback of every sizing', () => {
    expect(readerNotes(withColumns(noSlope, { ef: 0.9 }))).toEqual([]);
    expect(tableFallbacks(noSlope)).toEqual(tableFallbacks(demo));
  });
});

describe('the figures of a note', () => {
  it('are the columns and every quantity defined through one', () => {
    for (const k of ['cgg', 'cgs', 'cgd', 'ft', 'gm_cgd'])
      expect([k, readsNoted('gate-capacitance', k)]).toEqual([k, true]);
    for (const k of ['cdd', 'cjd', 'gm_id', 'fco', 'x'])
      expect([k, readsNoted('gate-capacitance', k)]).toEqual([k, false]);
    for (const k of ['ef', 'fco']) expect([k, readsNoted('flicker-slope', k)]).toEqual([k, true]);
    for (const k of ['sfl', 'svfl', 'ft', 'EF'])
      expect([k, readsNoted('flicker-slope', k)]).toEqual([k, false]);
  });

  it('are found in an expression, and one that does not parse reads none', () => {
    expect(expressionReadsNoted('gate-capacitance', 'gm/(2*pi*(cgg + 1e-15))')).toBe(true);
    expect(expressionReadsNoted('gate-capacitance', 'gm/gds')).toBe(false);
    expect(expressionReadsNoted('flicker-slope', 'log10(fco)')).toBe(true);
    expect(expressionReadsNoted('flicker-slope', 'fco/(')).toBe(false);
  });
});
