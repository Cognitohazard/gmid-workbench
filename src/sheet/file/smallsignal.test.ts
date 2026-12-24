// The small-signal circuit of a sheet file: a node with an imposed voltage stands still, one with a
// required voltage is free, and a part that the tool does not know leaves the sheet without a circuit.

import { describe, expect, it } from 'vitest';
import { circuitOfSheet } from '../../smallsignal/sheet';
import { moving, voltageAt } from '../../smallsignal/smallsignal.fixtures';
import { Calculation, valuesAt } from '../calculate';
import { openCircuit } from '../circuit';
import { evaluateLines } from '../eval';
import { relErr, table } from '../library.fixtures';
import { amplifier } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

const passOf = (file: FileSheet) =>
  new Calculation(
    openCircuit({ doc: readSheet(file).lines!, table, resolveDevice: undefined }),
  ).run({});

describe('the small-signal circuit of a sheet file', () => {
  it('has the gain that the sheet writes, at an output with a required voltage', () => {
    const pass = passOf(amplifier({ imposed: { vdd: 'VDD' }, required: { 'V(out)': 'V_out' } }));
    const circuit = circuitOfSheet(pass);
    if ('kind' in circuit) throw new Error(circuit.kind);
    // Only gates are on `in` and `vb`, so an ideal bias holds each.
    expect([...circuit.held].sort()).toEqual(['gnd', 'in', 'vb', 'vdd']);
    const [gain] = voltageAt(circuit, 0, moving({ in: 1 }), 'out');
    expect(relErr(gain, -valuesAt(pass, '').A0)).toBeLessThan(1e-12);
  });

  it('holds an output with an imposed voltage', () => {
    // The load is a current source, so the circuit alone could reach the voltage too. The file says
    // that a source holds it.
    const circuit = circuitOfSheet(passOf(amplifier()));
    expect(circuit).toMatchObject({ held: new Set(['gnd', 'vdd', 'out', 'in', 'vb']) });
  });

  it('names a part that no table and no law describes', () => {
    const diode = { name: 'D1', kind: 'unsupported', nodes: { a: 'out', k: 'gnd' } };
    const circuit = circuitOfSheet(passOf(amplifier({ elements: [diode] })));
    expect(circuit).toEqual({ kind: 'not-supported', part: 'D1' });
  });

  it('names a part whose entry has a mistake', () => {
    const load = { name: 'RL', kind: 'R', between: ['out', 'gnd'], value: '' };
    const circuit = circuitOfSheet(passOf(amplifier({ elements: [load] })));
    expect(circuit).toEqual({ kind: 'no-result', part: 'RL' });
  });

  it('has each placement of a block at its own operating point', () => {
    const stage: FileSheet = {
      formatVersion: 3,
      title: 'stage',
      ports: ['vdd', 'in', 'out'],
      params: [{ name: 'RL', owner: 'choice', value: 2e4, unit: 'ohm' }],
      transistors: [
        { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 1e-6, W: 1e-5 },
      ],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 'RL' }],
    };
    const file: FileSheet = {
      formatVersion: 3,
      title: 'two stages',
      ports: ['vdd', 'in'],
      imposed: { vdd: 1.5, in: 0.6 },
      blocks: [
        { name: 'a', ref: 'stage', ports: { vdd: 'vdd', in: 'in', out: 'o1' } },
        { name: 'b', placed: 'a', ports: { vdd: 'vdd', in: 'o1', out: 'o2' } },
      ],
      sheets: [{ name: 'stage', sheet: stage }],
    };
    const doc = readSheet(file).lines!;
    const { blocks = [], values } = evaluateLines(doc, table);
    const imposed = { 'V(o1)': values['V(o1)'], 'V(o2)': values['V(o2)'] };
    const circuit = circuitOfSheet(
      new Calculation(openCircuit({ doc, table, resolveDevice: undefined }), { imposed }).run({}),
    );
    if ('kind' in circuit) throw new Error(circuit.kind);
    const gains = blocks.map((b) => {
      const { gm, gds } = b.blocks![0].provides;
      return -gm / (gds + 1 / 2e4);
    });
    expect(gains[1] / gains[0]).not.toBeCloseTo(1, 1);
    const [gain] = voltageAt(circuit, 0, moving({ in: 1 }), 'o2');
    expect(relErr(gain, gains[0] * gains[1])).toBeLessThan(1e-9);
  });
});
