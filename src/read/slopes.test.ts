// The slopes of gm along vgs, against the equation of the synthetic device.

import { describe, expect, it } from 'vitest';
import { UT } from '../constants';
import { deriveColumn, readerNotes } from '../derive';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { makeGrid, numbersOf } from '../grid';
import { lookup } from '../lookup';
import { familyCurvesXY } from '../series';
import type { DeviceTable } from '../types';
import { diodeGrid, interpolate, quantitiesOf, slopeEndAt } from './index';

const L = 5e-7;
const demo = generateDemoDevice();
const { vth } = interpolate(demo.grid, { l: L, vgs: 0.6 });

/** The slopes of gm of the synthetic device, for each siemens of gm. Its current goes as the square of
 *  s = ln(1 + e^x) with x = (vgs - vth)/(2·n·U_T), so gm goes as s times the slope of s. */
function onPaper(vgs: number): { dgm: number; d2gm: number } {
  const a = 1 / (2 * 1.3 * UT);
  const s = Math.log1p(Math.exp((vgs - vth) * a));
  const f = 1 / (1 + Math.exp((vth - vgs) * a));
  return { dgm: a * (f / s + 1 - f), d2gm: a * a * (1 - f) * ((3 * f) / s + 1 - 2 * f) };
}

/** The table with the gate voltages that `keep` accepts. */
function thinned(table: DeviceTable, keep: (vgs: number) => boolean): DeviceTable {
  const { axes, quantities } = table.grid;
  const vgs = axes[axes.length - 1].values;
  const held = (_: number, i: number): boolean => keep(vgs[i % vgs.length]);
  const thin = axes.map((a, d) => (d < axes.length - 1 ? a : { ...a, values: vgs.filter(held) }));
  const columns = [...quantities].map(([key, col]) => [key, numbersOf(col).filter(held)] as const);
  return { ...table, grid: makeGrid(thin, new Map(columns)) };
}
/** The table with a gate voltage at each multiple of `step` [mV]. */
const every = (step: number, table = demo): DeviceTable =>
  thinned(table, (vgs) => Math.round(vgs * 1e3) % step === 0);

/** The largest difference from the equation between two gate voltages, of each slope for each siemens
 *  of gm, as a share of the first slope and of its square. */
function gap(table: DeviceTable, from: number, to: number): { dgm: number; d2gm: number } {
  const most = { dgm: 0, d2gm: 0 };
  for (let vgs = from; vgs <= to; vgs += 0.0037) {
    const { gm, dgm, d2gm } = interpolate(table.grid, { l: L, vgs });
    const paper = onPaper(vgs);
    most.dgm = Math.max(most.dgm, Math.abs(dgm / gm / paper.dgm - 1));
    most.d2gm = Math.max(most.d2gm, Math.abs(d2gm / gm - paper.d2gm) / paper.dgm ** 2);
  }
  return most;
}

describe('the slopes of gm', () => {
  it('agree with the equation of the device, at and between the stored points', () => {
    expect(quantitiesOf(demo.grid)).toEqual([
      ...demo.grid.quantities.keys(),
      ...demo.grid.axes.map((a) => a.name),
      'dgm',
      'd2gm',
    ]);
    const most = gap(demo, 0.1, 1.15);
    expect(most.dgm).toBeLessThan(0.003);
    expect(most.d2gm).toBeLessThan(0.012);
  });

  it('agree with it where the steps of vgs are not equal', () => {
    // Steps of 20 and 30 mV in turn, so each point has its two neighbours at two distances.
    const most = gap(
      thinned(demo, (vgs) => [0, 20].includes(Math.round(vgs * 1e3) % 50)),
      0.1,
      1.15,
    );
    expect(most.dgm).toBeLessThan(0.005);
    expect(most.d2gm).toBeLessThan(0.055);
  });

  it('are the same for a signed PMOS table as for the device that it mirrors', () => {
    const signed = signedMirrorDemo(demo);
    for (const vgs of [0.2, 0.333, 0.6, 0.9])
      for (const key of ['dgm', 'd2gm']) {
        const n = interpolate(demo.grid, { l: L, vgs })[key];
        expect(interpolate(signed.grid, { l: L, vgs: -vgs })[key] / n).toBeCloseTo(1, 9);
      }
  });

  it('are at a fixed vds on the diode diagonal too', () => {
    const { grid } = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.1 } });
    const diode = diodeGrid(grid).grid;
    for (const vgs of [0.4, 0.7]) {
      const across = interpolate(grid, { l: L, vds: vgs, vgs });
      for (const key of ['dgm', 'd2gm'])
        expect(interpolate(diode, { l: L, vgs })[key] / across[key]).toBeCloseTo(1, 6);
    }
  });

  it('are the stored columns where a table holds them', () => {
    const { grid } = withColumns(demo, { dgm: 3 });
    const { dgm, d2gm } = interpolate(grid, { l: L, vgs: 0.6 });
    expect(dgm).toBe(3);
    expect(d2gm).toBe(interpolate(demo.grid, { l: L, vgs: 0.6 }).d2gm);
  });

  it('can be read in an expression over a table', () => {
    const at = demo.grid.axes[1].values.indexOf(0.6);
    const hd2 = deriveColumn(demo.grid, '0.01/4*dgm/gm')[demo.grid.shape[1] + at];
    const { gm, dgm } = lookup(demo, { l: L, vgs: 0.6 }).values;
    expect(hd2 / ((0.0025 * dgm) / gm)).toBeCloseTo(1, 12);
  });
});

describe('a point too close to an end of the vgs sweep', () => {
  it('has no slope of gm, and the end is named', () => {
    for (const [vgs, end] of [
      [0.005, { end: 'low', at: 0 }],
      [1.2, { end: 'high', at: 1.2 }],
    ] as const) {
      const { gm, dgm, d2gm } = interpolate(demo.grid, { l: L, vgs });
      expect([dgm, d2gm]).toEqual([NaN, NaN]);
      expect(gm).toBeGreaterThan(0);
      expect(slopeEndAt(demo.grid, vgs)).toEqual(end);
    }
    expect(interpolate(demo.grid, { l: L, vgs: 0.02 }).dgm).toBeGreaterThan(0);
    expect(slopeEndAt(demo.grid, 0.02)).toBeUndefined();
    expect(slopeEndAt(withColumns(demo, { dgm: 1, d2gm: 1 }).grid, 0.005)).toBeUndefined();
  });

  it('ends the curve of a chart without a warning, and any other missing point still gives one', () => {
    const warning = (y: string, sweep = 'vgs', fixed = {}): string =>
      familyCurvesXY(demo, sweep, y, sweep, null, fixed).warning;
    expect([warning('dgm'), warning('d2gm/gm')]).toEqual(['', '']);
    // Two of the 60 points below 0.6 V are at the end of the sweep, as two of the points above it are.
    expect(warning('dgm*sqrt(vgs - 0.6)')).toMatch(/^58 of 117 points are not drawn: /);
    // Along the length, a gate voltage at the end leaves the whole curve out.
    expect(warning('dgm', 'l', { vgs: 1.2 })).toMatch(/^(\d+) of \1 points are not drawn: /);
  });
});

describe('a wide step of vgs', () => {
  it('gives a note above 50 mV that names the step, and none at 50 mV', () => {
    const notes = (step: number): string[] => readerNotes(every(step)).map((n) => n.note);
    expect(notes(50)).toEqual([]);
    expect(notes(100)).toEqual([
      'the table has a V_GS step of 100\u00a0mV, so dgm and d2gm are not exact',
    ]);
    expect(readerNotes(withColumns(every(100), { dgm: 1, d2gm: 1 }))).toEqual([]);
    const most = gap(every(50), 0.1, 1.1);
    expect(most.dgm).toBeLessThan(0.016);
    expect(most.d2gm).toBeLessThan(0.08);
    // At 100 mV the second slope is far off.
    expect(gap(every(100), 0.1, 1.1).d2gm).toBeGreaterThan(0.3);
  });
});
