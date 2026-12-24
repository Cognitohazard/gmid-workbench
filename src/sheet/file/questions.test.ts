// What the calculation answers about the lines that a sheet file gives: a transistor on a table of its
// own, a drain voltage that is stated once more than the circuit needs, the ends of a sweep, and a node
// whose voltage the tool finds.

import { describe, expect, it } from 'vitest';
import { conditionKeyOf } from '../../condition';
import { groupDevices, runConditions } from '../../corners';
import { generateEkvDevice } from '../../demo/ekv';
import { compareNetlist, readSpice, spiceCircuit } from '../../netlist';
import { namedBindings, runSheet, sizedNetlist, spiceText, sweepSheet } from '../index';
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

describe('a node whose voltage the tool finds', () => {
  // The gate of M2 is no port here.
  const ports = ['vdd', 'in', 'out'];
  const imposed = { ...amplifier().imposed, in: 'find', vb: 'find' };
  const lines = linesOf(amplifier({ ports, imposed }));
  const netOf = (loaded: readonly string[]) => {
    const deviceOf = Object.assign((n: string) => (n === 'pmos' ? pmos : undefined), {
      byPolarity: () => loaded,
    });
    return sizedNetlist(lines, runSheet(lines, nmos, deviceOf));
  };

  it('is held at the calculated voltage in the netlist', () => {
    const net = netOf(['pmos']);
    const { vgs } = net.devices[1].point;
    const [vb] = net.levels.filter((l) => l.wire === 'vb');
    expect(vb.value).toBeCloseTo(1.8 - Math.abs(vgs!), 9);
    expect(net.wires.vb.imposed).toBe(true);
    expect(spiceText(net)).toMatch(/^Vvb +vb +0 +1\.17047$/m);
  });

  it('is named in a comment of the netlist while it has no voltage', () => {
    const text = spiceText(netOf([]));
    expect(text).toContain(
      '* vb is a node whose voltage the tool finds, with no voltage to hold it at\n',
    );
    expect(text).not.toMatch(/^Vvb/m);
  });

  it('is a port in the comparison with a netlist', () => {
    const file = readSpice(`
      .subckt amp vdd in bias out
      M1 out in 0 0 nmos W=1.8u L=0.5u
      M2 out bias vdd vdd pmos W=0.9u L=0.5u
      .ends`);
    const circuit = spiceCircuit(file, 'amp', (m) => ({ polarity: m === 'pmos' ? 'p' : 'n' }))!;
    const { ports } = compareNetlist(lines, netOf(['pmos']), circuit);
    expect(ports.find((p) => p.port === 'vb')).toMatchObject({ node: 'bias', by: 'circuit' });
  });
});
