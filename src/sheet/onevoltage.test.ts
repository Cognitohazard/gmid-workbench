// One node voltage that a relation gives: an input that has to give a quantity of a transistor, and a node whose
// currents have to balance. Each circuit is calculated from a typed voltage first, so the voltage to find is known.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { lineText, textOf } from './describe';
import { runSheet } from './index';
import type { FileParam, FileSheet, FileTransistor } from './file';
import { wired } from './file/circuits.fixtures';
import { sought, linesOfFile } from './file/file.fixtures';
import { linesWithLibrary, table as libraryTable, wholeFile } from './library.fixtures';
import type { SheetResult } from './types';

const L = 5e-7;
const n = generateEkvDevice({
  lengths: [L],
  vgs: { min: 0, max: 1.8, step: 0.02 },
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 1.8, step: 0.2 },
});
const p = signedMirrorDemo(n);
const run = (file: Partial<FileSheet>, table: DeviceTable = n): SheetResult => {
  const byName = Object.assign((name: string) => ({ n: table, p })[name], {
    byPolarity: (polarity: string) => [polarity],
  });
  return runSheet(linesOfFile({ formatVersion: 3, title: 't', ...file }), table, byName);
};
const said = (r: SheetResult): string =>
  (r.items ?? [])
    .flatMap((i) => (i.status === 'failed' ? textOf(i.cause, i).body.map(lineText) : []))
    .join(' ')
    .replaceAll('\u00a0', ' ');
const placed = (
  name: string,
  type: 'n' | 'p',
  nodes: string,
  of: Partial<FileTransistor>,
): FileTransistor => ({ ...wired(name, type, nodes), L, region: 'none', ...of });
const part = (kind: 'R' | 'I' | 'V', a: string, b: string, value: number) => ({
  ...{ name: `${kind}_${a}`, kind, value },
  between: [a, b] as [string, string],
});

describe('a node that a voltage source holds above the supply', () => {
  // The PMOS keeps node a below the supply, and the source puts the drain of the NMOS 0.4 V above it.
  const lifted = (
    g: number | string,
    m1: Partial<FileTransistor>,
    W: unknown,
  ): Partial<FileSheet> =>
    ({
      imposed: { vdd: 1.2, g, b: 0.5 },
      transistors: [
        placed('M1', 'n', 'out g gnd gnd', m1),
        placed('M2', 'p', 'a b vdd vdd', { W } as Partial<FileTransistor>),
      ],
      elements: [part('V', 'out', 'a', 0.4)],
    }) as Partial<FileSheet>;
  it('is found from the gm and the gds of a transistor', () => {
    const { values } = run(lifted(0.62, { W: 2e-6 }, 8e-6));
    expect(values['V(out)']).toBeGreaterThan(1.5);
    const { M1__gm: gm, M1__gds: gds } = values;
    const found = run(lifted('find', { gm, gds }, 8e-6));
    expect(found.verdict?.verdict).toBe('compliant');
    expect(found.values['V(out)']).toBeCloseTo(values['V(out)'], 6);
    expect(found.values['V(g)']).toBeCloseTo(0.62, 6);
    expect(found.values.M1__W).toBeCloseTo(2e-6, 11);
  });
});

describe('a node into which a current source feeds a transistor', () => {
  const fed = (value: number, table: DeviceTable): SheetResult =>
    run(
      {
        imposed: { vdd: 1.8, in: 0.6 },
        transistors: [placed('M1', 'n', 'out in gnd gnd', { W: 2e-6 })],
        elements: [part('I', 'vdd', 'out', value)],
      },
      table,
    );
  /** This table has 28 µA at a V_DS of 0 V for the V_GS of M1. */
  const demo = generateDemoDevice({
    lengths: [L],
    vds: { min: 0, max: 1.8, step: 0.1 },
    vsb: { min: 0, max: 0.9, step: 0.3 },
  });
  it('is not proved to have no voltage by a current that the table holds at a V_DS of 0 V', () => {
    for (const value of [1e-6, 2e-5]) {
      const r = fed(value, demo);
      expect(r.verdict?.verdict).toBe('undetermined');
      expect(said(r)).toContain(
        'Transistor M1 is read below the first stored drain-source voltage',
      );
    }
  });
  it('is found where the table has less than that current there', () => {
    const jumping = withColumns(n, { id: columnOf(n.grid, 'id')!.map((id) => id + 1e-8) });
    const r = fed(2e-5, jumping);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values['V(out)']).toBeCloseTo(0.0721, 3);
  });
  it('has no voltage where the transistor can not carry the current at any V_DS', () => {
    for (const table of [demo, n])
      expect(fed(1e-4, table).verdict?.verdict).toBe('no-operating-point');
  });
});

describe('a node that only a transistor below its table connects to ground', () => {
  it('is at the supply, because the transistor is an open circuit', () => {
    // Its V_GS is -0.5 V, and its table starts at 0 V. So it has a current between zero and the one at 0 V.
    const table = generateDemoDevice({
      lengths: [L],
      vds: { min: 0, max: 1.8, step: 0.1 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const { verdict, values } = run(
      {
        imposed: { vdd: 1.8, s: 0.5 },
        transistors: [placed('M1', 'n', 'out gnd s gnd', { W: 1e-6 })],
        elements: [part('R', 'vdd', 'out', 1e5)],
      },
      table,
    );
    expect(verdict?.verdict).toBe('compliant');
    expect(values['V(out)']).toBe(1.8);
  });
});

describe('a gate below ground', () => {
  it('is found from its square, which gives both signs', () => {
    const at = (min: number, max: number): SheetResult =>
      run({
        params: [sought('V_b', min, max, 'V')],
        imposed: { vdd: 1.2, in: 'V_b' },
        transistors: [placed('M1', 'p', 'out in vdd vdd', { W: 1e-5 })],
        elements: [part('R', 'out', 'gnd', 1e3)],
        required: { 'V_b*V_b': 0.04 },
      } as Partial<FileSheet>);
    const below = at(-0.3, 0.1);
    expect(below.verdict?.verdict).toBe('compliant');
    expect(below.values.V_b).toBeCloseTo(-0.2, 6);
    expect(at(0.1, 0.4).values.V_b).toBeCloseTo(0.2, 6);
  });
});

describe('the tail node of an OTA', () => {
  it.each(['otas/five-transistor-ota', 'multistage/two-stage-miller-ota'])(
    'is found where the reference of the tail current has no operating point: %s',
    (path) => {
      const at = (gm_id_tail?: number): SheetResult => {
        const file = wholeFile(path);
        const params = file.params!.map((q) =>
          q.name === 'gm_id_tail' && gm_id_tail ? { ...q, value: gm_id_tail } : q,
        ) as FileParam[];
        return runSheet(linesWithLibrary({ ...file, params }), libraryTable);
      };
      const known = at();
      const r = at(50);
      expect(r.values.in__vgs).toBeCloseTo(known.values.in__vgs, 6);
      expect(said(r)).toMatch(/gm\/ID of bias\.ref 50 \/ .*, the end of its table/);
      expect(said(r)).not.toContain('V(tail)');
    },
  );
});
