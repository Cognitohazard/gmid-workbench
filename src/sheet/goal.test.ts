// The supply current of a calculated design, and the design that costs the least.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { amplifier, linesOfFile } from './file/file.fixtures';
import { evaluateSheet, sheetFile } from '.';
import { solveSheet } from './eval';
import { costOf, measuresOf, preferredOf, supplyCurrent } from './goal';
import { evalBound } from './scalar';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});

/** The supply current of a design, from its result. The form that a search reads has to give the same number. */
const currentOf = (file: FileSheet): number | undefined => {
  const lines = linesOfFile(file);
  const { res, solution } = solveSheet(lines, table, undefined, {});
  const current = supplyCurrent(lines, res);
  const { supply } = measuresOf(lines);
  const { pass } = solution!.report;
  const read = supply && evalBound(supply, pass.of.numbersIn(pass));
  expect((read ?? -1) / (current ?? -1)).toBeCloseTo(1, 9);
  return current;
};
const { params, transistors, imposed } = amplifier() as Required<FileSheet>;
const [M1, M2] = transistors as Record<string, unknown>[];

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

  it('counts the branches behind a voltage source or a resistor of 0 Ω', () => {
    const load = { name: 'I2', kind: 'I', between: ['vdd', 'out'], value: 5e-6 };
    const behind = [M1, { ...M2, s: 'x', b: 'x' }];
    const meter = { name: 'V1', kind: 'V', between: ['vdd', 'x'], value: 0 };
    const beside = amplifier({ transistors: behind, elements: [meter, load] });
    expect(currentOf(beside)! / 2.5e-5).toBeCloseTo(1, 6);
    // Nothing but the source is on the supply here.
    const alone = amplifier({ transistors: behind, elements: [meter] });
    expect(currentOf(alone)! / 2e-5).toBeCloseTo(1, 6);

    const wire = { name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 'R_wire' };
    const withWire = [...params, { name: 'R_wire', owner: 'choice', value: 0, unit: 'Ω' }];
    const wired = amplifier({ params: withWire, transistors: behind, elements: [wire, load] });
    expect(currentOf(wired)! / 2.5e-5).toBeCloseTo(1, 6);
  });

  it('counts a branch between two sources in series', () => {
    const { vdd: _, ...rest } = imposed;
    const elements = [
      { name: 'V1', kind: 'V', between: ['vdd', 'half'], value: 0.9 },
      { name: 'V2', kind: 'V', between: ['half', 'gnd'], value: 0.9 },
      { name: 'R1', kind: 'R', between: ['half', 'gnd'], value: 9e4 },
    ];
    expect(currentOf(amplifier({ imposed: rest, elements }))! / 3e-5).toBeCloseTo(1, 6);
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
    // The current can pass a voltage source on its way to ground.
    const lines = linesOfFile(
      amplifier({
        ...NO_SUPPLY,
        transistors: [{ ...M1, s: 'x', b: 'x' }],
        elements: [{ name: 'V1', kind: 'V', between: ['x', 'gnd'], value: 0 }],
      }),
    );
    expect(costOf(lines, evaluateSheet(lines, table)).current! / 2e-5).toBeCloseTo(1, 6);
  });
});
