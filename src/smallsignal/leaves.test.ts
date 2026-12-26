// Whether a circuit leaves its operating point: read from the conductances there, and with the error of each one.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { openCircuit, withSearches } from '../sheet/circuit';
import { evaluateSheet } from '../sheet/eval';
import type { FileSheet } from '../sheet/file';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile } from '../sheet/file/file.fixtures';
import { solvedValuesIn, type SheetResult } from '../sheet/types';
import { isAlwaysNegative, leavesPoint, movedBy } from './leaves';
import type { SmallSignalCircuit } from './solve';
import type { Term } from './terms';

const n = ekvTable();
const p = signedMirrorDemo(n);
const byName = Object.assign((name: string) => ({ n, p })[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const sized = (name: string, type: 'n' | 'p', nodes: string, W: number) => ({
  ...wired(name, type, nodes),
  ...{ L: 5e-7, W, region: 'none' as const },
});
const R = (name: string, a: string, b: string, value: number) => ({
  ...{ name, kind: 'R' as const, value },
  between: [a, b] as [string, string],
});

/** Each operating point of a circuit, with whether the circuit leaves it. */
function pointsOf(file: Partial<FileSheet>) {
  const doc = linesOfFile({ formatVersion: 3, title: 'A circuit', ...file });
  const asked = { doc, table: n, resolveDevice: byName };
  const circuit = openCircuit({ ...asked, doc: withSearches(asked) });
  const res = evaluateSheet(doc, n, byName);
  const points = res.operatingPoints?.points ?? [
    { voltages: solvedValuesIn(res), nodes: levelsIn(res) },
  ];
  return points.map(({ voltages, nodes }) => ({
    nodes: nodes!,
    leaves: leavesPoint(circuit, voltages),
  }));
}
const levelsIn = ({ nodes }: SheetResult): Record<string, number> =>
  Object.fromEntries(Object.entries(nodes!.levels).map(([node, { level }]) => [node, level]));

const latch = (ohms: number): Partial<FileSheet> => ({
  imposed: { vdd: 1.2 },
  transistors: [sized('M1', 'n', 'a b gnd gnd', 1e-6), sized('M2', 'n', 'b a gnd gnd', 1e-6)],
  elements: [R('R1', 'vdd', 'a', ohms), R('R2', 'vdd', 'b', ohms)],
});

/** A Schmitt trigger of two transistors with a common source resistor. */
const trigger = (input: number): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, in: input },
  transistors: [sized('M1', 'n', 'd in s gnd', 2e-5), sized('M2', 'n', 'vdd d s gnd', 5e-6)],
  elements: [R('RL', 'vdd', 'd', 2e4), R('RT', 's', 'gnd', 5e3)],
});

describe('an operating point that the circuit leaves', () => {
  it.each([
    ['a latch', latch(5e4), 3],
    ['a latch with small loads', latch(1e3), 1],
    ['a Schmitt trigger at 1.1 V', trigger(1.1), 3],
    ['a Schmitt trigger at 0.6 V', trigger(0.6), 1],
  ] as const)('is one fewer than the others: %s', (_, file, count) => {
    const points = pointsOf(file);
    expect(points).toHaveLength(count);
    expect(points.filter(({ leaves }) => leaves)).toHaveLength((count - 1) / 2);
  });

  it('is the middle one of a Schmitt trigger', () => {
    const points = pointsOf(trigger(1.1)).sort((a, b) => a.nodes.d - b.nodes.d);
    expect(points.map(({ leaves }) => leaves)).toEqual([false, true, false]);
  });

  it('is the balanced one of a latch, where its loop has a gain above 1', () => {
    // Close to a gain of 1, the three points are so near one another that they count as one.
    for (const ohms of [1e3, 5e3, 1e4, 5e4]) {
      const balanced = pointsOf(latch(ohms)).find(({ nodes: { a, b } }) => Math.abs(a - b) < 1e-6)!;
      const half = linesOfFile({
        ...{ formatVersion: 3, title: 'One half' },
        imposed: { d: balanced.nodes.a },
        transistors: [sized('M1', 'n', 'd d gnd gnd', 1e-6)],
        equations: [{ name: 'gain', expr: `M1.gm/(M1.gds + 1/${ohms})`, unit: '1' }],
      });
      expect(balanced.leaves).toBe(evaluateSheet(half, n, byName).values.gain > 1);
    }
  });

  it('is not said of a ring oscillator, whose determinant is above zero', () => {
    const nodes = ['a', 'b', 'c'];
    const points = pointsOf({
      imposed: { vdd: 1.8 },
      transistors: nodes.flatMap((node, i) => {
        const wires = `${node} ${nodes[(i + 2) % 3]}`;
        return [
          sized(`N${node}`, 'n', `${wires} gnd gnd`, 1e-6),
          sized(`P${node}`, 'p', `${wires} vdd vdd`, 1e-6),
        ];
      }),
    });
    expect(points.map(({ leaves }) => leaves)).toEqual([false]);
  });

  /** An OTA with two stages. Each of two more loads takes the gate voltage of the other side, and is `ratio` times as
   *  wide as the diode-connected one. The feedback goes from the output to the inverting input. */
  const ota = (ratio: number, more: Partial<FileSheet>, input = 'in'): Partial<FileSheet> => ({
    imposed: { vdd: 1.8, ref: 0.9, vb: 0.55, cm: 0.9 },
    transistors: [
      sized('M1', 'n', 'x ref tail gnd', 1e-5),
      sized('M2', 'n', `y ${input} tail gnd`, 1e-5),
      sized('MT', 'n', 'tail vb gnd gnd', 1e-5),
      sized('M3', 'p', 'x x vdd vdd', 2.5e-6),
      sized('M4', 'p', 'y y vdd vdd', 2.5e-6),
      sized('M5', 'p', 'x y vdd vdd', 2.5e-6 * ratio),
      sized('M6', 'p', 'y x vdd vdd', 2.5e-6 * ratio),
      sized('M7', 'p', 'out x vdd vdd', 1e-5),
      sized('M8', 'p', 'z y vdd vdd', 1e-5),
      sized('M9', 'n', 'z z gnd gnd', 5e-6),
      sized('M10', 'n', 'out z gnd gnd', 5e-6),
    ],
    elements: [R('RL', 'out', 'cm', 1e5)],
    ...more,
  });
  const loop: Partial<FileSheet> = {
    ports: ['in'],
    required: { 'V(out)': 0.9 },
    feedback: { out: 'in' },
  };
  const leavesOf = (file: Partial<FileSheet>) => pointsOf(file).map(({ leaves }) => leaves);

  it('is not said where a feedback loop outside the sheet can keep the circuit at the point', () => {
    // Without the feedback, the loads make a latch. The feedback is stronger.
    expect(leavesOf(ota(2.5, { imposed: { ...ota(2.5, {}).imposed, in: 0.9 } }))).toContain(true);
    expect(leavesOf(ota(2.5, {}, 'out'))).toEqual([false]);
    expect(leavesOf(ota(2.5, loop))).toEqual([false]);
    // With this load, a wire from the output to the input is too weak. An amplifier can be strong enough.
    const load = { elements: [R('RL', 'out', 'cm', 100)] };
    expect(leavesOf(ota(2.5, load, 'out'))).toContain(true);
    expect(leavesOf(ota(2.5, { ...loop, ...load }))).toEqual([false]);
  });

  it('is said of a circuit that has to reach a voltage, and where no loop holds it', () => {
    const { feedback: _, ...open } = loop;
    expect(leavesOf(ota(2.5, open))).toContain(true);
    expect(leavesOf(ota(0.5, open))).toEqual([false]);
  });
});

describe('the error of each conductance', () => {
  /** A current out of a node that follows the voltage of a node. */
  const term = (outOf: string, plus: string, g: number): Term => ({
    ...{ part: `${outOf}${plus}`, quantity: 'gm', outOf, into: 'gnd', plus, minus: 'gnd', g, c: 0 },
  });
  /** Two nodes, each with a conductance of 1 to ground and one of 2 from the other node. */
  const pair: SmallSignalCircuit = {
    ...{ held: new Set(['gnd']), follows: new Map(), uncharged: [] },
    terms: [term('a', 'a', 1), term('b', 'b', 1), term('a', 'b', 2), term('b', 'a', 2)],
  };

  it.each([
    [0, true],
    [0.49, true],
    [0.51, false],
    [3, false],
  ])('of %s leaves the determinant 1 − 4 negative: %s', (error, isSo) => {
    expect(isAlwaysNegative(pair, [error, error, error, error])).toBe(isSo);
  });

  it('counts alone where only one is off', () => {
    // The determinant is 1 − 2 g, so it changes its sign at g = 0.5.
    expect(isAlwaysNegative(pair, [0, 0, 1.45, 0])).toBe(true);
    expect(isAlwaysNegative(pair, [0, 0, 1.55, 0])).toBe(false);
  });
});

describe('the node that a small current moves the most', () => {
  const resistor = (a: string, b: string, ohms: number): Term => ({
    ...{ part: `${a}${b}`, quantity: 'R', outOf: a, into: b, plus: a, minus: b },
    ...{ g: 1 / ohms, c: 0 },
  });
  const circuit = (terms: readonly Term[]): SmallSignalCircuit => ({
    ...{ held: new Set(['gnd', 'in']), follows: new Map(), uncharged: [] },
    terms,
  });

  it('is the one with the largest resistance to the sources', () => {
    const divided = circuit([
      resistor('in', 'a', 1e7),
      resistor('a', 'b', 1e6),
      resistor('b', 'gnd', 1e3),
    ]);
    const by = 1e-9 / (1 / 1e7 + 1 / 1.001e6);
    // The same current the other way moves it as far.
    for (const way of [['a', 'gnd'] as const, ['gnd', 'a'] as const]) {
      const moved = movedBy(divided, way, 1e-9)!;
      expect(moved.get('a')! / by).toBeCloseTo(1, 9);
      expect(moved.get('b')! / (by / 1001)).toBeCloseTo(1, 9);
    }
  });

  it('is not known where nothing gives a node its voltage', () => {
    expect(movedBy(circuit([resistor('a', 'b', 1e3)]), ['a', 'gnd'], 1e-9)).toBeUndefined();
  });
});
