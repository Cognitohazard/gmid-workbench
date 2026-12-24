import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../../demo';
import type { DeviceTable } from '../../types';
import { lineText, verdictText } from '../describe';
import { evaluateLines } from '../eval';
import type { SheetResult } from '../types';
import { readSheet } from './read';

// The numbers of a sheet file on the synthetic device, for blocks and transistors that stand in the
// circuit more than once, blocks that use another device, and parts that are not supported.

const nmos = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vgs: { min: 0, max: 1.8, step: 0.02 },
});
const TABLES: Record<string, DeviceTable> = { nch: nmos, pch: signedMirrorDemo(nmos) };

const calculated = (data: object): SheetResult => {
  const { lines, findings } = readSheet({ formatVersion: 3, title: 't', ports: [], ...data });
  expect(findings).toEqual([]);
  return evaluateLines(lines!, undefined, (name) => TABLES[name]);
};
const verdictOf = (r: SheetResult): string[] => verdictText(r.verdict!).map(lineText);

const NMOS = { type: 'n', s: 'gnd', b: 'gnd' };

describe('the device of a transistor', () => {
  it('is of the channel type that the transistor states', () => {
    const stage = {
      formatVersion: 3,
      title: 'stage',
      ports: ['i', 'o'],
      transistors: [{ name: 'M1', ...NMOS, device: 'nch', d: 'o', g: 'i', L: 1e-6, W: 1e-5 }],
    };
    const r = calculated({
      ports: ['in', 'out'],
      imposed: { in: 0.6, out: 0.9 },
      transistors: [{ name: 'M2', ...NMOS, device: 'pch', d: 'out', g: 'in', L: 1e-6, W: 1e-5 }],
      blocks: [{ name: 'a', ref: 'stage', devices: { M1: 'pch' }, ports: { i: 'in', o: 'out' } }],
      sheets: [{ name: 'stage', sheet: stage }],
    });
    expect(verdictOf(r)).toEqual([
      'The verdict is undetermined, because the table of pch is of the other channel type, and ' +
        'blocks a.M1 and M2 are sized on it. Give them a device of their own channel type.',
    ]);
  });
});
