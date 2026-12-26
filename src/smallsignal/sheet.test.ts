// The small-signal circuit of a calculated sheet: which nodes stand still, what each transistor brings,
// and that it agrees with the equations of the library's amplifiers.

import { describe, expect, it } from 'vitest';
import { Calculation, valuesAt, type Pass } from '../sheet/calculate';
import { openCircuit } from '../sheet/circuit';
import { sizedDesign } from '../sheet/sized';
import { evaluateSheet } from '../sheet/eval';
import { readSheet, type FileElement, type FileSheet } from '../sheet/file';
import { linesOfFile, oneTransistor } from '../sheet/file/file.fixtures';
import { BODY_FACTOR, gdsOf, loadLibrary, relErr, sheet, table } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { solvedValuesIn, withParams } from '../sheet/types';
import type { DeviceTable } from '../types';
import {
  ALL_SHARES,
  TO_GATE,
  answer,
  apart,
  fromCurrents,
  imbalanceOf,
  into,
  moving,
  sharesOf,
  voltageAt,
  voltagesAt,
  withShares,
} from './smallsignal.fixtures';
import { circuitOfSheet, type NoCircuit, type SheetCircuit } from './sheet';
import { solveAt } from './solve';

const charged = withShares(TO_GATE);
const allCharged = withShares(ALL_SHARES);

/** The calculation of a sheet at the values that its searches find. */
function passOf(doc: LinedSheet, on: DeviceTable = table): Pass {
  const imposed = solvedValuesIn(evaluateSheet(doc, on));
  return new Calculation(openCircuit({ doc, table: on, resolveDevice: undefined }), {
    imposed,
  }).run({});
}
/** The calculation of a library sheet, once for each table. */
const passes = new Map<DeviceTable, Map<string, Pass>>();
function libraryPass(file: string, on: DeviceTable = table): Pass {
  const byFile = passes.get(on) ?? new Map<string, Pass>();
  passes.set(on, byFile);
  const pass = byFile.get(file) ?? passOf(sheet(file), on);
  byFile.set(file, pass);
  return pass;
}
const circuitIn = (doc: LinedSheet, on?: DeviceTable): SheetCircuit | NoCircuit =>
  circuitOfSheet(passOf(doc, on));
const given = (circuit: SheetCircuit | NoCircuit): SheetCircuit => {
  if ('kind' in circuit) throw new Error(`no circuit: ${JSON.stringify(circuit)}`);
  return circuit;
};
const circuitOf = (file: FileSheet, on?: DeviceTable): SheetCircuit =>
  given(circuitIn(linesOfFile(file), on));
const libraryCircuit = (file: string, on?: DeviceTable): SheetCircuit =>
  given(circuitOfSheet(libraryPass(file, on)));

const DIFFERENTIAL = { vinp: 0.5, vinn: -0.5 };
const AMPLIFIERS = [
  'otas/five-transistor-ota.json',
  'otas/current-mirror-ota.json',
  'otas/telescopic-cascode-ota.json',
  'otas/folded-cascode-ota.json',
  'multistage/two-stage-miller-ota.json',
];

describe('the amplifiers of the library', () => {
  it.each(AMPLIFIERS)('give one gain from both ends, and every current balances: %s', (file) => {
    for (const on of [charged, allCharged]) {
      const circuit = libraryCircuit(file, on);
      expect(circuit.uncharged).toEqual([]);
      for (const f of [0, 1e6, 1e9]) {
        const v = voltagesAt(circuit, f, moving(DIFFERENTIAL));
        const back = fromCurrents(circuit, f, DIFFERENTIAL, { out: 1 });
        expect(apart(back, v.get('out')!)).toBeLessThan(1e-9);
        expect(imbalanceOf(circuit, v, f)).toBeLessThan(1e-9);
      }
    }
  });

  it.each(AMPLIFIERS)('share out the gain and the output resistance at DC: %s', (file) => {
    const circuit = libraryCircuit(file);
    expect(Math.abs(sharesOf(circuit, 0, moving(DIFFERENTIAL), 'out')[0])).toBeLessThan(1e-8);
    expect(sharesOf(circuit, 0, into('out'), 'out')[0]).toBeCloseTo(-1, 8);
  });

  it.each(AMPLIFIERS)('have the output resistance that the sheet writes: %s', (file) => {
    const pass = libraryPass(file);
    const [resistance] = voltageAt(given(circuitOfSheet(pass)), 0, into('out'), 'out');
    // Each sheet leaves out what the tail and the mirror node add.
    expect(relErr(resistance, valuesAt(pass, '').Rout)).toBeLessThan(0.02);
  });

  it('keep the output free although the sheet states its voltage, and the inputs still', () => {
    const { held } = libraryCircuit(AMPLIFIERS[0]);
    // Nothing states the voltage of vinn. Only a gate is on it, so an ideal bias holds it.
    expect([...held].sort()).toEqual(['gnd', 'vdd', 'vinn', 'vinp']);
  });

  it('move the two outputs of matched halves equally when both inputs move', () => {
    // With every width fixed, the table is read the same way for both halves. At the design point, one half
    // is sized from its gm/ID and the other is read at that width, and their gm differ by about 0.02 %.
    const amplifier = sheet('multistage/fd-telescopic-ota.json');
    const { doc } = sizedDesign(amplifier, evaluateSheet(amplifier, allCharged));
    const circuit = given(circuitIn(doc, allCharged));
    for (const f of [0, 1e8]) {
      const both = voltagesAt(circuit, f, moving({ vinp: 1, vinn: 1 }));
      expect(apart(both.get('outp')!, both.get('outn')!)).toBeLessThan(1e-9);
      const between = voltagesAt(circuit, f, moving(DIFFERENTIAL));
      const [p, n] = [between.get('outp')!, between.get('outn')!];
      expect(apart(p, [-n[0], -n[1]])).toBeLessThan(1e-9);
    }
  });

  it('give a circuit for every sheet, and a solution wherever a direct current sets the gates', () => {
    const open: string[] = [];
    for (const { file } of loadLibrary()) {
      const circuit = circuitOfSheet(libraryPass(file));
      if ('kind' in circuit) open.push(`${file} ${circuit.kind}`);
      else {
        const solved = solveAt(circuit, 0);
        if ('kind' in solved) open.push([file, ...Object.values(solved)].join(' '));
      }
    }
    // The gate of this switched-capacitor stage is between capacitors alone.
    expect(open).toEqual(['applications/sc-settling-to-ota-spec.json no-path x in']);
  });
});

const M1 = {
  ...{ name: 'M1', type: 'n' as const, d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
  ...{ L: 1e-6, id: 'I', gm_id: 12 },
};
const RL = (value: number | string, from = 'vdd'): FileElement => ({
  ...{ name: 'RL', kind: 'R' },
  ...{ between: [from, 'out'], value },
});
/** A common-source stage with a resistor from its output to the supply. */
const stage = (more: Partial<FileSheet> = {}): FileSheet => ({
  formatVersion: 3,
  title: 'stage',
  params: [
    { name: 'I', owner: 'choice', value: 2e-5, unit: 'A' },
    { name: 'V_out', owner: 'choice', value: 0.8, unit: 'V' },
  ],
  ports: ['in', 'out', 'vdd'],
  imposed: { vdd: 1.8 },
  transistors: [M1],
  elements: [RL('(1.8 - V_out)/I')],
  ...more,
});

describe('the circuit of a sheet', () => {
  it('has the values of the transistor at its size, and of the resistor', () => {
    const circuit = circuitOf(stage());
    const gds = gdsOf(2e-5, 1e-6, 0.8);
    const [gain] = voltageAt(circuit, 0, moving({ in: 1 }), 'out');
    expect(relErr(gain, (-12 * 2e-5) / (gds + 2e-5 / 1))).toBeLessThan(1e-3);
    expect([...new Set(circuit.terms.map((t) => t.part))]).toEqual(['M1', 'RL']);
  });

  it('holds a stated node that no current leaves on the sheet', () => {
    // The load is somewhere else, so the sheet states what holds the drain.
    const open = stage({ imposed: { vdd: 1.8, out: 'V_out' }, elements: [] });
    expect(circuitOf(open).held.has('out')).toBe(true);
    expect(circuitOf(stage()).held.has('out')).toBe(false);
    // A feedback loop around the sheet drives the gate, so it holds the drain through the transistor.
    expect(
      circuitOf({
        ...open,
        imposed: { vdd: 1.8 },
        required: { 'V(out)': 'V_out' },
        feedback: { out: 'in' },
      }).held.has('out'),
    ).toBe(false);
  });

  it('holds what a voltage source ties to a held node', () => {
    const tied = stage({
      ports: ['in', 'out', 'vdd', 'top'],
      elements: [{ name: 'VS', kind: 'V', between: ['vdd', 'top'], value: 0 }, RL(5e4, 'top')],
    });
    const circuit = circuitOf(tied);
    expect(circuit.follows.get('top')).toBe('vdd');
    expect(circuit.held.has('top')).toBe(true);
    const [ripple] = voltageAt(circuit, 0, moving({ vdd: 1 }), 'out');
    expect(relErr(ripple, 1 / (1 + 5e4 * gdsOf(2e-5, 1e-6, 0.8)))).toBeLessThan(1e-3);
  });

  it('gives each transistor of a matched pair its own nodes', () => {
    const circuit = libraryCircuit('multistage/fd-telescopic-ota.json');
    const gm = circuit.terms.filter((t) => t.quantity === 'gm' && /^in(_b)?$/.test(t.part));
    expect(gm.map(({ part, outOf, plus }) => [part, outOf, plus])).toEqual([
      ['in', 'an', 'vinp'],
      ['in_b', 'ap', 'vinn'],
    ]);
    // The second one is read at the width of the first, which was sized from its gm/ID.
    expect(relErr(gm[1].g, gm[0].g)).toBeLessThan(1e-3);
  });

  it('reads a transistor of a block inside a block', () => {
    const { imposed: _, ...inner } = stage();
    const middle: FileSheet = {
      formatVersion: 3,
      title: 'middle',
      ports: ['a', 'y', 'top'],
      blocks: [{ name: 'cs', ref: 'stage', ports: { in: 'a', out: 'y', vdd: 'top' } }],
      sheets: [{ name: 'stage', sheet: inner }],
    };
    const circuit = circuitOf({
      formatVersion: 3,
      title: 'outer',
      ports: ['vi', 'vo', 'vdd'],
      imposed: { vdd: 1.8 },
      blocks: [{ name: 'amp', ref: 'middle', ports: { a: 'vi', y: 'vo', top: 'vdd' } }],
      sheets: [{ name: 'middle', sheet: middle }],
    });
    expect([...new Set(circuit.terms.map((t) => t.part))]).toEqual(['amp.cs.M1', 'amp.cs.RL']);
    const [nested] = voltageAt(circuit, 0, moving({ vi: 1 }), 'vo');
    const [flat] = voltageAt(circuitOf(stage()), 0, moving({ in: 1 }), 'out');
    expect(nested).toBeCloseTo(flat, 10);
  });

  it('follows the fixed sizes to another operating point', () => {
    const doc = linesOfFile(stage());
    const designed = evaluateSheet(doc, table);
    const { doc: held } = sizedDesign(doc, designed);
    const gainAt = (I: number): number => {
      const circuit = circuitOfSheet(passOf(withParams(held, { I })));
      return voltageAt(given(circuit), 0, moving({ in: 1 }), 'out')[0];
    };
    // At the design point it is the design. With half the current in the same width, gm falls by less
    // than a half and the resistor doubles, so the gain rises.
    const [design] = voltageAt(circuitOf(stage()), 0, moving({ in: 1 }), 'out');
    expect(relErr(gainAt(2e-5), design)).toBeLessThan(5e-3);
    expect(gainAt(1e-5) / design).toBeGreaterThan(1.05);
  });

  it('says which capacitances another one stands for', () => {
    expect([...circuitOf(stage(), charged).assumed]).toEqual([
      ['M1', ['cdg', 'csg', 'cds', 'csd']],
    ]);
    expect(circuitOf(stage(), allCharged).assumed.size).toBe(0);
  });

  it('solves direct current on a table with no capacitances, and names the first above it', () => {
    const circuit = circuitOf(stage(), withShares({}));
    answer(solveAt(circuit, 0));
    expect(solveAt(circuit, 1e6)).toEqual({ kind: 'no-value', part: 'M1', quantity: 'cdd' });
  });

  it('takes the body effect from gmb', () => {
    const follower = stage({
      imposed: { vdd: 1.4 },
      required: { 'V(out)': 0.4 },
      transistors: [{ ...M1, d: 'vdd', s: 'out' }],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 'I' }],
    });
    const [gain] = voltageAt(circuitOf(follower), 0, moving({ in: 1 }), 'out');
    const gm = 12 * 2e-5;
    const paper = gm / (gm * (1 + BODY_FACTOR) + gdsOf(2e-5, 1e-6, 1));
    expect(relErr(gain, paper)).toBeLessThan(1e-3);
  });
});

describe('a sheet without a small-signal circuit', () => {
  const cases: [string, FileSheet, NoCircuit][] = [
    [
      'states no wiring',
      oneTransistor({ L: 1e-6, id: 2e-5, gm_id: 12, vds: 0.8 }),
      { kind: 'no-wiring' },
    ],
    [
      'has a transistor without nodes',
      stage({ transistors: [M1, { name: 'M2', type: 'n', L: 1e-6, id: 'I', gm_id: 12, vds: 1 }] }),
      { kind: 'no-nodes', part: 'M2' },
    ],
    [
      'uses a block that is not there',
      stage({ blocks: [{ name: 'next', ref: 'none' }] }),
      { kind: 'no-result', part: 'next' },
    ],
    [
      'has a drain voltage beyond the table',
      stage({ imposed: { vdd: 10, out: 9 }, elements: [] }),
      { kind: 'no-result', part: 'M1' },
    ],
    [
      'has a calculated resistance of zero ohms',
      stage({ imposed: { vdd: 1.8, out: 'V_out' }, elements: [RL('0*M1.gm')] }),
      { kind: 'no-value', part: 'RL', quantity: 'R' },
    ],
  ];
  it.each(cases)('names the part when it %s', (_, file, why) => {
    // The reader says what is wrong with some of them, and what it reads still has no circuit.
    expect(circuitIn(readSheet(file).lines!)).toEqual(why);
  });

  it('says that a sheet file without nodes states no wiring', () => {
    const M1 = { name: 'M1', type: 'n', L: 1e-6, id: 2e-5, gm_id: 12, vds: 0.8 };
    const { lines } = readSheet({ formatVersion: 3, title: 'one', transistors: [M1] });
    expect(circuitOfSheet(passOf(lines!))).toEqual({ kind: 'no-wiring' });
  });
});
