// What the calculation answers about the lines that a sheet file gives: a transistor on a table of its
// own, a drain voltage that is stated once more than the circuit needs, and the ends of a sweep.

import { describe, expect, it } from 'vitest';
import { conditionKeyOf } from '../../condition';
import { groupDevices, runConditions } from '../../corners';
import { generateEkvDevice } from '../../demo/ekv';
import { namedBindings, runSheet, sweepSheet } from '../index';
import type { DeviceTable } from '../../types';
import { amplifier } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

const nmos = generateEkvDevice();
const pmos: DeviceTable = { ...nmos, id: { ...nmos.id, device: 'pmos' } };
/** An NMOS with a threshold that is 0.15 V lower. */
const lowVt = generateEkvDevice({ vtShift: -0.15 });
const key = conditionKeyOf(nmos.id);

const linesOf = (file: FileSheet) => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  if (!lines) throw new Error('the sheet has no lines');
  return lines;
};
/** The amplifier with some keys of one transistor changed. */
const withTransistor = (name: string, keys: object): FileSheet => {
  const file = amplifier();
  return {
    ...file,
    transistors: file.transistors?.map((t) => (t.name === name ? { ...t, ...keys } : t)),
  } as FileSheet;
};
/** The run of a sheet where these tables are loaded. The sheet's own table is the NMOS. */
const runWith = (file: FileSheet, tables: Readonly<Record<string, DeviceTable>>) => {
  const devices = new Map(Object.entries(tables).map(([n, t]) => [n, groupDevices([t])[0]]));
  const deviceOf = Object.assign((name: string) => devices.get(name), {
    byPolarity: (p: 'n' | 'p') => (p === 'p' ? ['pmos'] : []),
  });
  const [run] = runConditions(linesOf(file), groupDevices([nmos])[0], [key], deviceOf);
  return run;
};

describe('a transistor that names its table', () => {
  const file = withTransistor('M1', { device: 'nmos_lvt' });

  it('is listed with the tables that the sheet needs', () => {
    expect(namedBindings(linesOf(file)).bindings).toEqual([{ path: 'M1', binding: 'nmos_lvt' }]);
    expect(namedBindings(linesOf(amplifier())).bindings).toEqual([]);
  });

  it('is sized on that table', () => {
    const own = runWith(file, { pmos, nmos_lvt: lowVt });
    const other = runWith(amplifier(), { pmos, nmos_lvt: lowVt });
    expect(own.result?.verdict?.verdict).toBe('feasible');
    expect(own.result?.values.M1__vgs).toBeLessThan((other.result?.values.M1__vgs ?? 0) - 0.1);
  });

  it('is not calculated where that table is not loaded, and the run says so', () => {
    const run = runWith(file, { pmos });
    expect(run.state).toBe('not-evaluated');
    expect(run.result?.warnings.map((w) => w.message)).toContainEqual(
      expect.stringContaining('no table of nmos_lvt is loaded. Load a table of nmos_lvt.'),
    );
  });
});

describe('a voltage that a sheet file states once too often', () => {
  it('is not compared around a loop', () => {
    const byName = { byPolarity: () => ['pmos'] };
    const resolve = Object.assign((n: string) => (n === 'pmos' ? pmos : undefined), byName);
    const file = withTransistor('M2', { vds: 'VDD - V_out - 0.2' });
    const res = runSheet(linesOf(file), nmos, resolve);
    expect(res.nodes?.state).toBe('checked-clean');
    expect(res.nodes?.closureError).toBe(0);
    expect(res.structure ?? []).toEqual([]);
  });
});

describe('a choice with a range', () => {
  it('is swept across that range', () => {
    const resolve = (n: string) => (n === 'p' ? pmos : undefined);
    const sheet = linesOf(withTransistor('M2', { device: 'p' }));
    const sweep = sweepSheet(sheet, 'gm_id_in', nmos, 3, resolve);
    expect(sweep.x).toEqual([6, 12, 18]);
    expect(sweep.verdicts).toEqual(['non-compliant', 'compliant', 'compliant']);
  });
});
