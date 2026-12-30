// A length that depends on the voltages of the circuit, found together with them.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import type { FileParam, FileSheet } from './file';
import { linesOfFile } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { evaluateSheet } from './eval';
import { table } from './library.fixtures';
import type { SheetResult } from './types';

const tables: Record<string, typeof table> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** A sheet whose length `L1` has to give `line` the value `target`, or has a number of its own. */
const sheet = (circuit: object, line: string, target: number, L1?: number): SheetResult => {
  const length = { name: 'L1', owner: 'choice', unit: 'm', value: L1 ?? 'find' } as FileParam;
  const file = {
    formatVersion: 3,
    title: 't',
    params: [length],
    equations: [{ name: 'got', expr: line }],
    ...(L1 === undefined ? { required: { got: target } } : {}),
    ...circuit,
  } as unknown as FileSheet;
  return evaluateSheet(linesOfFile(file), table, devices, { rangePoint: 'none' });
};
const ohms = (name: string, a: string, b: string, value: number) => ({
  name,
  kind: 'R',
  between: [a, b],
  value,
});
const size = { L: 'L1', region: 'none' };

/** A common-source stage with a resistor at its source. */
const stage = {
  imposed: { vdd: 1.8, in: 0.9 },
  transistors: [{ ...wired('M1', 'n', 'out in s gnd'), ...size, W: 1e-5 }],
  elements: [ohms('RS', 's', 'gnd', 5e3), ohms('RD', 'vdd', 'out', 2e4)],
};
/** Two transistors that each have their gate at the drain of the other one. */
const latch = {
  imposed: { vdd: 1.8 },
  transistors: [
    { ...wired('M1', 'n', 'a b s gnd'), ...size, W: 2e-6 },
    { ...wired('M2', 'n', 'b a s gnd'), ...size, W: 2e-6 },
  ],
  elements: [ohms('RA', 'vdd', 'a', 2e3), ohms('RB', 'vdd', 'b', 2e3), ohms('RS', 's', 'gnd', 5e3)],
};

describe('a length that depends on the voltages of the circuit', () => {
  it('is found with them', () => {
    const r = sheet(stage, 'M1.gm/M1.gds', 30);
    expect(r.verdict?.verdict).toBe('compliant');
    const typed = sheet(stage, 'M1.gm/M1.gds', 30, r.values.L1);
    expect(typed.values.got).toBeCloseTo(30, 6);
    expect(r.values['V(s)']).toBeCloseTo(typed.nodes!.levels.s.level!, 9);
  });

  it('is found where only one of several operating points meets the line', () => {
    // At 0.5 µm, the two drains are 0, 0.27 or -0.27 V apart, and at 2 µm only 0 V is left.
    const r = sheet(latch, 'V(a) - V(b)', 0.15);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.got).toBeCloseTo(0.15, 6);
    expect(r.values.L1).toBeGreaterThan(5e-7);
    expect(r.values.L1).toBeLessThan(7e-7);
  });

  it('is not known where no length that was tried meets the line', () => {
    const r = sheet(stage, 'M1.gm/M1.gds', 1000);
    expect(r.verdict?.verdict).toBe('undetermined');
    const { message } = r.warnings.find((w) => w.rule === 'sheet-solve')!;
    expect(message.replaceAll('\u00a0', ' ')).toMatch(
      /^got 105 \/ 1000 −89 % at L1 = 2 µm\. The tool found no L1 that meets got = 1000\./,
    );
  });
});
