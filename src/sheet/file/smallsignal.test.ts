// The small-signal circuit of a sheet file: a node with an imposed voltage stands still, one with a
// required voltage is free, and a part that the tool does not know leaves the sheet without a circuit.

import { describe, expect, it } from 'vitest';
import { circuitOfSheet } from '../../smallsignal/sheet';
import { moving, voltageAt } from '../../smallsignal/smallsignal.fixtures';
import { Calculation, valuesAt } from '../calculate';
import { openCircuit } from '../circuit';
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
});
