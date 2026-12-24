// The two costs of a calculated design: the gate area and the supply current.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { amplifier } from '../sheet/file/file.fixtures';
import { evaluateSheet, sheetFile } from '../sheet';
import { gateArea, supplyCurrent } from './goal';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});

/** The gate area and the supply current of a sheet file. */
const costs = (file: FileSheet): { area?: number; current?: number } => {
  const lines = sheetFile.readSheet(file).lines!;
  const result = evaluateSheet(lines, table);
  return { area: gateArea(lines, result), current: supplyCurrent(file, lines, result) };
};
const { transistors, imposed } = amplifier() as Required<FileSheet>;
const [M1, M2] = transistors as Record<string, unknown>[];

describe('the costs of a design', () => {
  it('are not known while one of its transistors has no size', () => {
    expect(costs(amplifier()).area).toBeGreaterThan(0);
    const { gm_id: _, ...unsized } = M2;
    const open = costs(amplifier({ transistors: [M1, unsized] }));
    expect(open.area).toBeUndefined();
  });

  it('have the current that the parts take from the supply', () => {
    expect(costs(amplifier()).current! / 2e-5).toBeCloseTo(1, 6);
    // A current source from the supply to the output is a load that the supply feeds too.
    const load = { name: 'I2', kind: 'I', between: ['vdd', 'out'], value: 5e-6 };
    expect(costs(amplifier({ elements: [load] })).current! / 2.5e-5).toBeCloseTo(1, 6);
  });

  it('have it where a voltage source is the supply', () => {
    const { vdd: _, ...rest } = imposed;
    const source = { name: 'V1', kind: 'V', between: ['vdd', 'gnd'], value: 'VDD' };
    const { current } = costs(amplifier({ imposed: rest, elements: [source] }));
    expect(current! / 2e-5).toBeCloseTo(1, 6);
  });

  it('have no supply current without a supply', () => {
    const NMOS = [{ ...M1, d: 'out' }];
    const held = { out: 'V_out', in: 'find' };
    const file = amplifier({ transistors: NMOS, imposed: held, ports: ['in', 'out'] });
    expect(costs(file).current).toBeUndefined();
  });
});
