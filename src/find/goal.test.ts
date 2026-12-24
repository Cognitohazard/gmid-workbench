// The supply current of a calculated design.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { amplifier } from '../sheet/file/file.fixtures';
import { evaluateSheet, sheetFile } from '../sheet';
import { supplyCurrent } from './goal';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});

const currentOf = (file: FileSheet): number | undefined => {
  const lines = sheetFile.readSheet(file).lines!;
  return supplyCurrent(file, lines, evaluateSheet(lines, table));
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
