// What a table's gate capacitance columns hold, and which figures are read through them.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns, withoutColumns } from '../demo';
import { importMostab } from '../import';
import { tableContentHash } from '../content';
import type { DeviceTable } from '../types';
import { compileExpr, evalColumn } from './index';
import {
  capacitanceNote,
  gateCapacitance,
  isCapacitanceReader,
  readsCapacitance,
  withGateCapacitance,
} from './capacitance';

const plain = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
const W = plain.meta.W as number;
/** The demo device with a cgd of `perWidth` [F/m] at every point. */
const withCgd = (perWidth: number, of: DeviceTable = plain): DeviceTable =>
  withColumns(of, { cgd: perWidth * W });
/** A cgd that is `on` per width in triode with the channel on, and `edge` where it is off or
 *  pinched off at the drain, as a device's own is. */
const devised = (on: number, edge: number): DeviceTable => {
  const { axes, shape } = plain.grid;
  const [vgs, vds] = ['vgs', 'vds'].map((n) => axes.findIndex((a) => a.name === n));
  const cgd = new Float64Array(shape.reduce((n, k) => n * k, 1));
  const step = (d: number) => shape.slice(d + 1).reduce((n, k) => n * k, 1);
  for (let i = 0; i < cgd.length; i++) {
    const at = (d: number) => axes[d].values[Math.floor(i / step(d)) % shape[d]];
    cgd[i] = W * (edge + (at(vgs) > 0.5 && at(vds) < 0.2 ? on : 0));
  }
  return withColumns(plain, { cgd });
};

describe('gateCapacitance', () => {
  it('tells the channel part from the total by the overlap left where the channel is off', () => {
    expect(gateCapacitance(devised(1e-9, 3e-10))).toEqual({ holds: 'total' });
    expect(gateCapacitance(devised(1e-9, 1e-14))).toEqual({ holds: 'channel' });
    // A column that is exactly 0 off the channel is the channel part too.
    expect(gateCapacitance(devised(1e-9, 0))).toEqual({ holds: 'channel' });
  });

  it('reads a signed p-channel table at its own end of the drain sweep', () => {
    const p = signedMirrorDemo(plain);
    expect(gateCapacitance(withCgd(3e-10, p))).toEqual({ holds: 'total' });
    expect(gateCapacitance(withCgd(1e-14, p))).toEqual({ holds: 'channel' });
    expect(gateCapacitance(signedMirrorDemo(devised(1e-9, 1e-14)))).toEqual({ holds: 'channel' });
    expect(gateCapacitance(signedMirrorDemo(devised(1e-9, 3e-10)))).toEqual({ holds: 'total' });
    // A p-channel table stored as magnitudes sweeps the drain upward like an n-channel one.
    const magnitudes = (t: DeviceTable): DeviceTable => ({
      ...t,
      meta: { ...t.meta, polarity: { device: 'p', signedInput: false } },
    });
    expect(gateCapacitance(magnitudes(devised(1e-9, 1e-14)))).toEqual({ holds: 'channel' });
    expect(gateCapacitance(magnitudes(devised(1e-9, 3e-10)))).toEqual({ holds: 'total' });
  });

  it('says what a table lacks to answer, and nothing for one with no gate capacitance', () => {
    expect(gateCapacitance(plain)).toMatchObject({ holds: 'unknown', column: 'cgd' });
    const { W: _w, ...noWidth } = plain.meta;
    expect(gateCapacitance({ ...withCgd(3e-10), meta: noWidth })).toMatchObject({
      holds: 'unknown',
      column: 'w',
    });
    expect(gateCapacitance(withCgd(3e-10, generateDemoDevice()))).toMatchObject({
      holds: 'unknown',
      column: 'vds',
    });
    expect(gateCapacitance(withoutColumns(plain, ['cgg']))).toBeUndefined();
    // A cgd of 0 everywhere is no data, which QA says as such.
    expect(gateCapacitance(withCgd(0))).toBeUndefined();
  });

  it('is recorded in the metadata without changing which table it is', () => {
    const channel = withCgd(1e-14);
    const marked = withGateCapacitance(channel);
    expect(marked.meta.gateCapacitance).toBe('channel');
    expect(tableContentHash(marked)).toBe(tableContentHash(channel));
    expect(capacitanceNote(marked.meta)).toMatch(/^the table has no overlap capacitance/);
    // A table that holds the total is returned as it is, and a record that no longer holds goes.
    const total = withCgd(3e-10);
    expect(withGateCapacitance(total)).toBe(total);
    expect(withGateCapacitance({ ...total, meta: marked.meta }).meta).toEqual(total.meta);
    expect(capacitanceNote(total.meta)).toBeUndefined();
  });
});

describe('the figures read through a gate capacitance', () => {
  it('are the three columns and every quantity defined through one', () => {
    for (const k of ['cgg', 'cgs', 'cgd', 'ft'])
      expect([k, isCapacitanceReader(k)]).toEqual([k, true]);
    for (const k of ['cdd', 'cjd', 'gm_id', 'fco', 'x'])
      expect([k, isCapacitanceReader(k)]).toEqual([k, false]);
    expect(readsCapacitance('gm/(2*pi*(cgg + 1e-15))')).toBe(true);
    expect(readsCapacitance('gm/gds')).toBe(false);
    expect(readsCapacitance('gm/(')).toBe(false);
  });
});

describe('the ratios with cgd', () => {
  it('are positive whichever sign the export gives cgd', () => {
    const at = (t: DeviceTable, src: string) => evalColumn(t.grid, compileExpr(src))[40];
    for (const sign of [1, -1]) {
      const t = withCgd(sign * 3e-10);
      expect(at(t, 'cgd')).toBeCloseTo(sign * 3e-10 * W, 25);
      expect(at(t, 'cgd_cgg')).toBeCloseTo((3e-10 * W) / at(t, 'cgg'), 12);
      expect(at(t, 'gm_cgd') / (at(t, 'gm') / (3e-10 * W))).toBeCloseTo(1, 12);
    }
  });
});

describe('importing a table', () => {
  const csv = (cgdOff: string): string =>
    [
      '# device: nch',
      '# corner: tt',
      '# temp: 27',
      '# W: 1e-6',
      'l,vds,vgs,id,gm,cgg,cgd',
      ...['0', '1'].flatMap((vds) =>
        ['0', '0.5', '1'].map((vgs) => {
          const on = Number(vgs);
          const cgd = vds === '1' && vgs === '0' ? cgdOff : '4e-16';
          return `1e-6,${vds},${vgs},${1e-9 + on * 1e-5},${1e-8 + on * 1e-4},1.2e-15,${cgd}`;
        }),
      ),
    ].join('\n');
  const read = (cgdOff: string) => {
    const r = importMostab(csv(cgdOff));
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.dataset;
  };

  it('warns once where the gate capacitance is the channel part, and marks the table', () => {
    const d = read('1e-20');
    expect(d.tables[0].meta.gateCapacitance).toBe('channel');
    const said = d.warnings.filter((w) => w.rule === 'channel-capacitance');
    expect(said.map((w) => [w.severity, w.location])).toEqual([['warning', 'cgg']]);
  });

  it('says nothing of a table that holds the total', () => {
    const d = read('3e-16');
    expect(d.tables[0].meta.gateCapacitance).toBeUndefined();
    expect(d.warnings.filter((w) => w.rule === 'channel-capacitance')).toEqual([]);
  });
});
