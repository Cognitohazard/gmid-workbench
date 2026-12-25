// The results of a sheet file that a sweep, a map and the views of the Sensitivity tab list, each with its
// unit, and how each one moves with a property of a transistor.

import { describe, expect, it } from 'vitest';
import { devicePropertySensitivities, namedResults, sweepSheet } from '../index';
import { evaluateLines } from '../eval';
import { table } from '../library.fixtures';
import { ota, settings, wired } from './circuits.fixtures';
import { amplifier } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

/** A bias block with its own transistor, equations and choice. */
const bias = {
  formatVersion: 3,
  title: 'a diode with its current',
  ports: ['vdd'],
  imposed: { vdd: 1.8 },
  params: [{ name: 'I_ref', owner: 'choice', value: 1e-5, unit: 'A' }],
  transistors: [{ ...wired('M1', 'n', 'x x gnd gnd'), L: 5e-7, gm_id: 12 }],
  elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 'I_ref' }],
  equations: [
    { name: 'half', expr: 'M1.gm/2', unit: 'S' },
    { name: 'inner', expr: 'M1.W' },
  ],
  provides: ['half', 'M1.vgs'],
};
const withBias = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  amplifier({
    blocks: [{ name: 'b1', ref: 'bias', ports: { vdd: 'vdd' } }],
    equations: [
      { name: 'Rout', expr: '1/(M1.gds + M2.gds)', unit: 'ohm' },
      { name: 'across', expr: 'b1.M1.vgs' },
    ],
    checks: [{ id: 'poles', kind: 'advisory', lhs: 'M2.ft', op: '>=', rhs: 1e6 }],
    sheets: [{ name: 'bias', sheet: bias }],
    ...over,
  });

/** The sheet where the tool finds the length of M1 for a gain. */
const foundLength = (): FileSheet => {
  const { params } = amplifier() as { params: { name: string }[] };
  return amplifier({
    params: params.map((p) => (p.name === 'L_in' ? { ...p, value: 'find' } : p)),
    required: { A0: 20 },
  });
};

const linesOf = (file: FileSheet) => readSheet(file).lines!;
const listOf = (file: FileSheet): string[] => {
  const lines = linesOf(file);
  const result = evaluateLines(lines, table, undefined, { settings, rangePoint: 'none' });
  return namedResults(lines, result).map(({ name, unit }) => `${name} [${unit}]`);
};
const five = (name: string): string[] => [
  `${name}__gm_id [1/V]`,
  `${name}__W [m]`,
  `${name}__id [A]`,
  `${name}__vgs [V]`,
  `${name}__vds [V]`,
];

describe('the named results of a sheet file', () => {
  it('are its equations, its nodes, then for each transistor and block what the sheet shows or reads', () => {
    expect(listOf(withBias())).toEqual([
      'Rout [ohm]',
      'across [V]',
      'V(in) [V]',
      'V(vb) [V]',
      ...five('M1'),
      'M1__gds [S]',
      ...five('M2'),
      'M2__gds [S]',
      'M2__ft [Hz]',
      'b1__half [S]',
      'b1__M1__vgs [V]',
    ]);
  });

  it('hold each value that the tool finds, after the equations', () => {
    expect(listOf(foundLength()).slice(0, 3)).toEqual(['A0 [V/V]', 'L_in [m]', 'V(in) [V]']);
  });

  it('are the curves of a sweep, each with its unit', () => {
    const lines = linesOf(withBias());
    const { values } = sweepSheet(lines, 'gm_id_in', table, 3, undefined, undefined, { settings });
    expect(values.map(({ name, unit }) => `${name} [${unit}]`)).toEqual(listOf(withBias()));
    for (const { name, y } of values) expect(y, name).not.toContain(null);
  });
});

describe('the device-property view of a sheet file', () => {
  it('holds the length that the tool found, so the gain moves with gm and gds', () => {
    const view = devicePropertySensitivities(linesOf(foundLength()), table, undefined, {
      settings,
    });
    const moved = (device: string, key: string): number =>
      view.columns
        .find((c) => c.device === device && c.key === key)!
        .results.find((r) => r.name === 'A0')!.relPerPct!;
    expect(moved('M1', 'gm')).toBeCloseTo(1, 9);
    expect(moved('M1', 'gds') + moved('M2', 'gds')).toBeCloseTo(-1, 3);
    expect(view.rows.results).not.toContain('L_in');
    expect(view.refused.map((r) => r.name)).toContain('L_in');
    expect(view.solvedReads).toEqual(['L_in']);
  });

  it('holds the node voltages that the tool searched for, and gives them no row', () => {
    const lines = linesOf(ota());
    const { rows, refused } = devicePropertySensitivities(lines, table, undefined, { settings });
    const found = ['V(out)', 'V(tail)'];
    expect(refused.map((r) => r.name)).toEqual(expect.arrayContaining(found));
    for (const name of found) expect(rows.results).not.toContain(name);
  });
});
