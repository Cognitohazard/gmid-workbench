// The supply current of a calculated design, and the design that costs the least.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { amplifier } from './file/file.fixtures';
import { evaluateSheet, sheetFile } from '.';
import { preferredOf, supplyCurrent } from './goal';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});

const currentOf = (file: FileSheet): number | undefined => {
  const lines = sheetFile.readSheet(file).lines!;
  return supplyCurrent(lines, evaluateSheet(lines, table));
};
const { transistors, imposed } = amplifier() as Required<FileSheet>;
const [M1] = transistors as Record<string, unknown>[];

describe('the supply current', () => {
  it('is what the parts take from the supply', () => {
    expect(currentOf(amplifier())! / 2e-5).toBeCloseTo(1, 6);
    // A current source from the supply to the output is a load that the supply feeds too.
    const load = { name: 'I2', kind: 'I', between: ['vdd', 'out'], value: 5e-6 };
    expect(currentOf(amplifier({ elements: [load] }))! / 2.5e-5).toBeCloseTo(1, 6);
  });

  it('is known where a voltage source is the supply', () => {
    const { vdd: _, ...rest } = imposed;
    const source = { name: 'V1', kind: 'V', between: ['vdd', 'gnd'], value: 'VDD' };
    const current = currentOf(amplifier({ imposed: rest, elements: [source] }));
    expect(current! / 2e-5).toBeCloseTo(1, 6);
  });

  it('is not known without a supply', () => {
    const NMOS = [{ ...M1, d: 'out' }];
    const held = { out: 'V_out', in: 'find' };
    const file = amplifier({ transistors: NMOS, imposed: held, ports: ['in', 'out'] });
    expect(currentOf(file)).toBeUndefined();
  });
});

describe('the designs that the goal prefers', () => {
  /** The places of the preferred ones among the same circuit with each of `changes`. */
  const preferred = (changes: readonly Parameters<typeof amplifier>[0][], goal?: 'none') => {
    const lines = changes.map((over) => sheetFile.readSheet(amplifier(over)).lines!);
    const results = lines.map((l) => evaluateSheet(l, table));
    return preferredOf({ ...lines[0], ...(goal ? { goal } : {}) }, results);
  };
  const gm_id = (value: number) => ({
    transistors: [{ ...M1, gm_id: value }, ...transistors.slice(1)],
  });
  const NO_SUPPLY = { imposed: { out: 'V_out', in: 'find' }, ports: ['in', 'out'] };

  it('are those with the least supply current times gate area', () => {
    // A transistor in weaker inversion is larger at the same current.
    expect(preferred([gm_id(16), gm_id(10), gm_id(12)])).toEqual([1]);
    expect(preferred([gm_id(16), gm_id(10), gm_id(10.0005)])).toEqual([1, 2]);
  });
  it('are all of them where the sheet has no goal', () => {
    expect(preferred([gm_id(16), gm_id(10)], 'none')).toEqual([0, 1]);
  });
  it('are known without a supply', () => {
    const one = (value: number) => ({
      ...NO_SUPPLY,
      transistors: [{ ...M1, d: 'out', gm_id: value }],
    });
    expect(preferred([one(16), one(10)])).toEqual([1]);
  });
});
