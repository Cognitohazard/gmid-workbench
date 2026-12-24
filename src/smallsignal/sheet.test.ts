// The small-signal circuit of a calculated sheet: which nodes stand still, what each transistor brings,
// and that it agrees with the equations of the library's amplifiers.

import { describe, expect, it } from 'vitest';
import { Calculation, valuesAt, type Pass } from '../sheet/calculate';
import { openCircuit } from '../sheet/circuit';
import { cornerCheckDoc } from '../sheet/coverage';
import { evaluateLines } from '../sheet/eval';
import {
  BODY_FACTOR,
  REFS,
  gdsOf,
  loadLibrary,
  relErr,
  sheet,
  table,
} from '../sheet/library.fixtures';
import { linesOf, type LinedSheet } from '../sheet/lines';
import { resolvedSheet } from '../sheet/resolve';
import { solvedValuesIn, withParams, type SheetDoc } from '../sheet/types';
import type { DeviceTable } from '../types';
import {
  answer,
  apart,
  fromCurrents,
  imbalanceOf,
  into,
  moving,
  sharesOf,
  voltageAt,
  voltagesAt,
} from './smallsignal.fixtures';
import { circuitOfSheet, type NoCircuit, type SheetCircuit } from './sheet';
import { solveAt } from './solve';

/** The demo device with columns for its other capacitances, as shares of its gate capacitance. */
const withShares = (shares: Readonly<Record<string, number>>): DeviceTable => {
  const { grid } = table;
  const cgg = grid.quantities.get('cgg')!;
  const more = Object.entries(shares).map(([k, x]) => [k, cgg.map((c) => c * x)] as const);
  return { ...table, grid: { ...grid, quantities: new Map([...grid.quantities, ...more]) } };
};
/** The capacitances as a simulator exports them for a transistor in saturation: two terminals have the
 *  negative of the capacitance between them. */
const TO_GATE = { cdd: 0.2, css: 0.8, cgd: -0.05, cgs: -0.85 };
const charged = withShares(TO_GATE);
const allCharged = withShares({ ...TO_GATE, cdg: -0.35, csg: -0.5, cds: 0.4, csd: 0.001 });

const linesIn = (doc: SheetDoc): LinedSheet => linesOf(resolvedSheet(doc, REFS).doc);

/** The calculation of a sheet at the values that its searches find. */
function passOf(doc: LinedSheet, on: DeviceTable = table): Pass {
  const imposed = solvedValuesIn(doc, evaluateLines(doc, on));
  return new Calculation(openCircuit({ doc, table: on, resolveDevice: undefined }), {
    imposed,
  }).run({});
}
/** The calculation of a library sheet, once for each table. */
const passes = new Map<DeviceTable, Map<string, Pass>>();
function libraryPass(file: string, on: DeviceTable = table): Pass {
  const byFile = passes.get(on) ?? new Map<string, Pass>();
  passes.set(on, byFile);
  const pass = byFile.get(file) ?? passOf(linesIn(sheet(file)), on);
  byFile.set(file, pass);
  return pass;
}
const circuitIn = (doc: SheetDoc, on?: DeviceTable): SheetCircuit | NoCircuit =>
  circuitOfSheet(passOf(linesIn(doc), on));
const given = (circuit: SheetCircuit | NoCircuit): SheetCircuit => {
  if ('kind' in circuit) throw new Error(`no circuit: ${JSON.stringify(circuit)}`);
  return circuit;
};
const circuitOf = (doc: SheetDoc, on?: DeviceTable): SheetCircuit => given(circuitIn(doc, on));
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
    const circuit = libraryCircuit('multistage/fd-telescopic-ota.json', allCharged);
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

/** A common-source stage with a resistor from its output to the supply. */
const stage = (more: Partial<SheetDoc> = {}): SheetDoc =>
  ({
    formatVersion: 2,
    title: 'stage',
    polarity: 'n',
    params: [
      { name: 'I', role: 'choice', class: 'independent', value: 2e-5, unit: 'A' },
      { name: 'V_out', role: 'choice', class: 'independent', value: 0.8, unit: 'V' },
    ],
    ports: ['in', 'out', 'vdd'],
    levels: { vdd: '1.8', out: 'V_out' },
    givens: { L: '1e-6', id: 'I', gm_id: '12', vds: 'V_out' },
    nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: '(1.8 - V_out)/I' }],
    equations: [],
    checks: [],
    ...more,
  }) as unknown as SheetDoc;

describe('the circuit of a sheet', () => {
  it('has the values of the transistor at its size, and of the resistor', () => {
    const circuit = circuitOf(stage());
    const gds = gdsOf(2e-5, 1e-6, 0.8);
    const [gain] = voltageAt(circuit, 0, moving({ in: 1 }), 'out');
    expect(relErr(gain, (-12 * 2e-5) / (gds + 2e-5 / 1))).toBeLessThan(1e-3);
    expect([...new Set(circuit.terms.map((t) => t.part))]).toEqual(['givens', 'RL']);
  });

  it('holds a stated node that no current leaves on the sheet', () => {
    // The load is somewhere else, so the sheet states what holds the drain.
    const open = stage({ elements: [] });
    expect(circuitOf(open).held.has('out')).toBe(true);
    expect(circuitOf(stage()).held.has('out')).toBe(false);
    // A feedback loop around the sheet drives the gate, so it holds the drain through the transistor.
    expect(circuitOf({ ...open, feedback: { out: 'in' } }).held.has('out')).toBe(false);
  });

  it('holds what a voltage source ties to a held node', () => {
    const tied = stage({
      ports: ['in', 'out', 'vdd', 'top'],
      elements: [
        { name: 'VS', kind: 'V', between: ['vdd', 'top'], value: 0 },
        { name: 'RL', kind: 'R', between: ['top', 'out'], value: 5e4 },
      ],
    } as unknown as Partial<SheetDoc>);
    const circuit = circuitOf(tied);
    expect(circuit.follows.get('top')).toBe('vdd');
    expect(circuit.held.has('top')).toBe(true);
    const [ripple] = voltageAt(circuit, 0, moving({ vdd: 1 }), 'out');
    expect(relErr(ripple, 1 / (1 + 5e4 * gdsOf(2e-5, 1e-6, 0.8)))).toBeLessThan(1e-3);
  });

  it('names each placement of a transistor that has two, on its own nodes', () => {
    const circuit = libraryCircuit('multistage/fd-telescopic-ota.json');
    const gm = circuit.terms.filter((t) => t.quantity === 'gm' && t.part.startsWith('in['));
    expect(gm.map(({ part, outOf, plus }) => [part, outOf, plus])).toEqual([
      ['in[0]', 'an', 'vinp'],
      ['in[1]', 'ap', 'vinn'],
    ]);
    expect(gm[0].g).toBe(gm[1].g);
  });

  it('reads a transistor of a block inside a block', () => {
    const inner = stage();
    const middle = {
      ...stage({ givens: undefined, nodes: undefined, elements: [], levels: undefined }),
      params: [],
      ports: ['a', 'y', 'top'],
      blocks: [{ name: 'cs', doc: inner, ports: { in: 'a', out: 'y', vdd: 'top' } }],
    };
    const outer = {
      ...middle,
      ports: ['vi', 'vo', 'vdd'],
      levels: { vdd: '1.8' },
      blocks: [{ name: 'amp', doc: middle, ports: { a: 'vi', y: 'vo', top: 'vdd' } }],
    };
    const circuit = circuitOf(outer as unknown as SheetDoc);
    expect([...new Set(circuit.terms.map((t) => t.part))]).toEqual(['amp.cs', 'amp.cs.RL']);
    const [nested] = voltageAt(circuit, 0, moving({ vi: 1 }), 'vo');
    const [flat] = voltageAt(circuitOf(inner), 0, moving({ in: 1 }), 'out');
    expect(nested).toBeCloseTo(flat, 10);
  });

  it('follows the fixed sizes to another operating point', () => {
    const doc = linesIn(stage());
    const designed = evaluateLines(doc, table);
    const { doc: held } = cornerCheckDoc(doc, designed);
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
      ['givens', ['cdg', 'csg', 'cds', 'csd']],
    ]);
    expect(circuitOf(stage(), allCharged).assumed.size).toBe(0);
  });

  it('solves direct current on a table with no capacitances, and names the first above it', () => {
    const circuit = circuitOf(stage());
    answer(solveAt(circuit, 0));
    expect(solveAt(circuit, 1e6)).toEqual({ kind: 'no-value', part: 'givens', quantity: 'cdd' });
  });

  it('takes the body effect from gmb', () => {
    const follower = stage({
      levels: { vdd: '1.8' },
      givens: { L: '1e-6', id: 'I', gm_id: '12', vds: '1', vsb: '0.4' },
      nodes: { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 'I' }],
    } as unknown as Partial<SheetDoc>);
    const [gain] = voltageAt(circuitOf(follower), 0, moving({ in: 1 }), 'out');
    const gm = 12 * 2e-5;
    const paper = gm / (gm * (1 + BODY_FACTOR) + gdsOf(2e-5, 1e-6, 1));
    expect(relErr(gain, paper)).toBeLessThan(1e-3);
  });
});

describe('a sheet without a small-signal circuit', () => {
  const five = resolvedSheet(sheet(AMPLIFIERS[0]), REFS).doc;
  const { nodes: _, levels: __, elements: ___, ...unwired } = stage();
  const cases: [string, SheetDoc, NoCircuit][] = [
    ['states no wiring', unwired, { kind: 'no-wiring' }],
    [
      'has a transistor without nodes',
      {
        ...five,
        blocks: five.blocks!.map((b) => (b.name === 'in' ? { ...b, nodes: undefined } : b)),
      },
      { kind: 'no-nodes', part: 'in' },
    ],
    [
      'uses a block that is not there',
      { ...five, blocks: [...five.blocks!, { name: 'next', ref: 'none/none' }] },
      { kind: 'no-result', part: 'next' },
    ],
    [
      'has a drain voltage beyond the table',
      withParams(stage(), { V_out: 9 }),
      { kind: 'no-result', part: 'givens' },
    ],
    [
      'has a resistor of zero ohms',
      stage({ elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: '0*V_out' }] }),
      { kind: 'no-value', part: 'RL', quantity: 'R' },
    ],
  ];
  it.each(cases)('names the part when it %s', (_, doc, why) => {
    expect(circuitIn(doc)).toEqual(why);
  });
});
