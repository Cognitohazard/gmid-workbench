// Sensitivity takes its numbers from calculations beside the design that is already solved. Each number has to be
// the one of two whole runs of the sheet, with the choice 1 % larger and 1 % smaller.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { besideOf } from './beside';
import { evaluateSheet, solveSheet } from './eval';
import type { FileSheet } from './file';
import { settings, wired } from './file/circuits.fixtures';
import { linesOfFile, searching, sought } from './file/file.fixtures';
import { sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { sheetSensitivities, type SensitivityOptions } from './sensitivity';
import {
  RANGE_END_SEP,
  solvedValuesIn,
  treeCheckResults,
  withParams,
  type SheetResult,
  type SheetSensitivity,
} from './types';

const byNameOf = (n: DeviceTable) => {
  const devices: Record<string, DeviceTable> = { n, p: signedMirrorDemo(n) };
  return Object.assign((name: string) => devices[name], {
    byPolarity: (polarity: 'n' | 'p') => [polarity],
  });
};
const onDemo = [table, byNameOf(table)] as const;
const ekv = ekvTable();
const onEkv = [ekv, byNameOf(ekv)] as const;
type Devices = typeof onDemo;

/** What a run gives: its results by name, and the left side of each requirement. */
const readIn = (res: SheetResult): Map<string, number> =>
  new Map([
    ...Object.entries(res.values),
    ...[...treeCheckResults(res)].map(([id, c]) => [`left side of ${id}`, c.lhsValue] as const),
  ]);

/** The relative slopes of these against a choice, from whole runs that end close to their roots. */
function byRuns(doc: LinedSheet, devices: Devices, param: string, rangePoint?: string) {
  const { value } = doc.params.find(({ name }) => name === param)!;
  const at = (x: number, near?: Readonly<Record<string, number>>): SheetResult =>
    evaluateSheet(withParams(doc, { [param]: x }), ...devices, { settings, near, rangePoint });
  const shown = at(value);
  const near = solvedValuesIn(shown);
  const [own, up, down] = [shown, at(1.01 * value, near), at(0.99 * value, near)].map(readIn);
  return new Map(
    [...own].map(([name, x]) => [name, (up.get(name)! - down.get(name)!) / (0.02 * x)]),
  );
}

/** The numbers of one choice by the same names. */
const numbersOf = ({ results, checks }: SheetSensitivity): [string, number][] => [
  ...results.flatMap((r) =>
    r.relPerPct === undefined ? [] : [[r.name, r.relPerPct] as [string, number]],
  ),
  ...checks.flatMap((c) =>
    c.relPerPct === undefined ? [] : [[`left side of ${c.id}`, c.relPerPct] as [string, number]],
  ),
];

/** Whether the steps from the design reach the design with a choice 1 % larger. */
function isBeside(doc: LinedSheet, param: string, devices: Partial<Devices> = []): boolean {
  const [n, resolve] = devices;
  const beside = besideOf(solveSheet(doc, n, resolve, {}).solution!)!;
  const { value } = doc.params.find(({ name }) => name === param)!;
  return beside({ [param]: 1.01 * value }) !== undefined;
}

/** Compares each number of each choice with whole runs, and gives the numbers. */
function compared(doc: LinedSheet, devices: Devices, options: SensitivityOptions = {}) {
  const end = options.check?.split(RANGE_END_SEP)[0];
  const all = sheetSensitivities(doc, ...devices, options);
  for (const choice of all) {
    expect(choice.error).toBeUndefined();
    const whole = byRuns(doc, devices, choice.param, end);
    const numbers = numbersOf(choice);
    expect(numbers.length).toBeGreaterThan(0);
    for (const [name, x] of numbers)
      expect(Math.abs(x - whole.get(name)!), `${name} against ${choice.param}`).toBeLessThan(2e-4);
  }
  return new Map(all.map((choice) => [choice.param, new Map(numbersOf(choice))]));
}

const R = (name: string, a: string, b: string, value: number | string) => ({
  ...{ name, kind: 'R' as const, value },
  between: [a, b] as [string, string],
});
const choice = (name: string, value: number) => ({ name, owner: 'choice' as const, value });
const fileOf = (of: Partial<FileSheet>): LinedSheet =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...of });

describe('the numbers of Sensitivity', () => {
  it.each([
    ['mirrors-bias/wide-swing-cascode-mirror', ['I_cb', 'L_c']],
    ['otas/five-transistor-ota', ['gm_id_ld', 'I_tail']],
    ['multistage/fd-telescopic-ota', ['V_out', 'gm_id_cbp']],
  ])('are those of two whole runs: %s', (path, params) => {
    const doc = sheet(`${path}.json`);
    for (const param of params) expect(isBeside(doc, param, onDemo)).toBe(true);
    compared(doc, onDemo, { params });
  });

  it('are those of two whole runs at an end of the operating range too', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const check = `CM_dc=lo${RANGE_END_SEP}gain-spec`;
    const all = compared(doc, onDemo, { params: ['gm_id_ld', 'I_tail'], check });
    for (const [, numbers] of all) expect(numbers.has(`left side of ${check}`)).toBe(true);
  });

  it('do not depend on the choices that were asked for before', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const params = ['gm_id_ld', 'I_tail', 'L_ld'];
    const [one, other] = [params, [...params].reverse()].map((of) =>
      sheetSensitivities(doc, ...onDemo, { params: of }),
    );
    expect(other.reverse()).toEqual(one);
  });

  it('are those of the operating point that the sheet shows, where its circuit has three', () => {
    const latch = (more: Partial<FileSheet>): LinedSheet =>
      fileOf({
        params: [choice('Ra', 5e4)],
        imposed: { vdd: 1.2 },
        transistors: ['a b', 'b a'].map((nodes, i) => ({
          ...{ ...wired(`M${i + 1}`, 'n', `${nodes} gnd gnd`), L: 5e-7, W: 1e-6 },
          region: 'none' as const,
        })),
        elements: [R('R1', 'vdd', 'a', 'Ra'), R('R2', 'vdd', 'b', 5e4)],
        ...more,
      });
    const slopeAt = (lhs: string, settles: boolean): number => {
      const doc = latch({ checks: [{ id: 'c', kind: 'critical', lhs, op: '>=', rhs: 1.1 }] });
      expect(evaluateSheet(doc, ...onEkv).operatingPoints!.points).toHaveLength(3);
      expect(isBeside(doc, 'Ra', onEkv)).toBe(settles);
      return compared(doc, onEkv).get('Ra')!.get('V(a)')!;
    };
    // The current of R1 passes M1 where V(a) is low. Where it is high, only the leakage of M1 passes R1. V(a) is then
    // 1 µV below the supply, and the steps end before the two currents agree.
    expect(slopeAt('V(b)', true)).toBeLessThan(-0.5);
    expect(Math.abs(slopeAt('V(a)', false))).toBeLessThan(0.01);
  });

  it('are those of the circuit as the run read it: a gm/ID that the width and the current give', () => {
    const doc = fileOf({
      params: [{ ...sought('g', 2, 30, '1/V') }, choice('W1', 4e-6), choice('I1', 2e-5)],
      imposed: { vdd: 1.8, in: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'out in gnd gnd'), W: 'W1', L: 5e-7, id: 'I1', gm_id: 'g' },
      ],
      elements: [R('RL', 'vdd', 'out', 3e4)],
      equations: [{ name: 'A0', expr: 'M1.gm/(M1.gds + 1/RL)' }],
    });
    for (const param of ['W1', 'I1']) expect(isBeside(doc, param, onEkv)).toBe(true);
    const all = compared(doc, onEkv);
    // More current for one width is less gm/ID, and more width is more.
    expect(all.get('I1')!.get('g')).toBeLessThan(-0.1);
    expect(all.get('W1')!.get('g')).toBeGreaterThan(0.1);
  });

  it('are those of the circuit as the run read it: a switch that is off', () => {
    const doc = fileOf({
      params: [choice('Rb', 5e4)],
      ports: ['ck'],
      imposed: { vdd: 1.2, ck: 0 },
      transistors: [
        { ...wired('MS', 'n', 'b ck c gnd'), L: 5e-7, W: 1e-6, region: 'triode' },
        { ...wired('M1', 'n', 'd b gnd gnd'), L: 5e-7, W: 1e-6, region: 'none' },
      ],
      elements: [
        ...[R('R1', 'vdd', 'b', 5e4), R('R2', 'b', 'gnd', 'Rb')],
        ...[R('R3', 'c', 'gnd', 1e3), R('R4', 'vdd', 'd', 1e4)],
      ],
    });
    expect(isBeside(doc, 'Rb', onEkv)).toBe(true);
    // No current reaches R3, also at the two ends of the step.
    const [{ results }] = sheetSensitivities(doc, ...onEkv);
    expect(results.find(({ name }) => name === 'V(c)')).toMatchObject({
      ...{ base: 0, deltaPlus: 0, deltaMinus: 0 },
    });
    expect(compared(doc, onEkv).get('Rb')!.get('V(b)')).toBeCloseTo(0.5, 4);
  });

  it('are those of two whole runs for a switch that conducts both ways', () => {
    const at = (V_in: number): LinedSheet =>
      fileOf({
        params: [choice('V_in', V_in), choice('RL', 1e4)],
        imposed: { in: 'V_in', ref: 0.6, ck: 1.8 },
        transistors: [
          {
            ...{ ...wired('MS', 'n', 'in ck m gnd'), L: 5e-7, W: 1e-6 },
            ...{ region: 'triode', bidirectional: true },
          },
        ],
        elements: [R('R1', 'm', 'ref', 'RL')],
      });
    // The current flows as drawn, against the drawing, and at 0.601 V it turns round within the step of the input.
    for (const [V_in, settles] of [
      [0.62, true],
      [0.58, true],
      [0.601, false],
    ] as const) {
      expect(isBeside(at(V_in), 'V_in', onEkv)).toBe(settles);
      const current = compared(at(V_in), onEkv).get('V_in')!.get('MS__id')!;
      // It follows the voltage across the switch and the resistor, which is V_in - 0.6 V.
      expect(current / (V_in / (V_in - 0.6))).toBeCloseTo(1, 1);
    }
  });

  it('come from a whole run where the steps from the design do not settle', () => {
    // The relation of x is flat at x = 1 and the design lies close to it. 1 % more k takes x from 1.17 to 1.25, and
    // the slope of the relation is then more than twice as large as at the design.
    const doc = linesOfFile(
      searching(
        [{ ...choice('k', 1) }, sought('x', 0, 10)],
        { y: 'k - 0.995' },
        { equations: [{ name: 'y', expr: '(x - 1)^3' }] },
      ),
    );
    const root = (k: number): number => 1 + Math.cbrt(k - 0.995);
    expect(isBeside(doc, 'k')).toBe(false);
    const [{ results, error }] = sheetSensitivities(doc);
    expect(error).toBeUndefined();
    const x = results.find(({ name }) => name === 'x')!;
    expect(x.deltaPlus).toBeCloseTo(root(1.01) - root(1), 4);
    expect(x.deltaMinus).toBeCloseTo(root(0.99) - root(1), 4);
  });
});
