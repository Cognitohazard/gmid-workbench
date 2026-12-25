// The read below the first stored vds, against the equation of the synthetic device.

import { describe, expect, it } from 'vitest';
import { UT } from '../constants';
import { signedMirrorDemo } from '../demo';
import { ekvPoint, generateEkvDevice, type EkvOptions } from '../demo/ekv';
import { makeGrid } from '../grid';
import type { DeviceTable, Grid } from '../types';
import { axisRead, curveAt } from './axis';
import { columnOf, fineGrid, interpolate, stepFromZero } from './index';

const L = 5e-7;
const W = 5e-7;
/** The device with a point of vds at each multiple of `step` [V]. */
const stored = (step: number, more: EkvOptions = {}): DeviceTable =>
  generateEkvDevice({
    lengths: [L],
    vds: { min: 0, max: 0.8, step },
    vsb: { min: 0, max: 0.6, step: 0.3 },
    W,
    ...more,
  });
const table = stored(0.025);

/** The grid with one of its columns changed. */
const withColumn = (grid: Grid, key: string, change: (x: number, at: number) => number): Grid =>
  makeGrid(
    [...grid.axes],
    new Map(grid.quantities).set(key, grid.quantities.get(key)!.map(change)),
  );

describe('a read below the first stored vds', () => {
  it.each([27, -40])('is close to the device at %d °C', (tempC) => {
    const { grid } = stored(0.025, { tempC });
    for (const vsb of [0, 0.3])
      for (let vgs = 0.3; vgs < 1.7; vgs += 0.047)
        for (const vds of [1e-4, 2e-3, 0.00625, 0.0125, 0.02]) {
          const read = interpolate(grid, { l: L, vgs, vds, vsb });
          const device = ekvPoint(L, W, vgs, vds, vsb, { tempC });
          const at = `${vgs} ${vds} ${vsb}`;
          expect(Math.abs(read.id / device.id - 1), at).toBeLessThan(0.025);
          const inversion = read.gm / read.id / (device.gm / device.id);
          expect(Math.abs(inversion - 1), at).toBeLessThan(0.01);
          expect(Math.abs(read.gmb / read.gm / (device.gmb / device.gm) - 1), at).toBeLessThan(
            1e-4,
          );
        }
  });

  it('has a current that rises with vds, for a step of any width', () => {
    for (const step of [0.05, 0.1, 0.2, 0.4]) {
      const { axes, quantities, shape } = fineGrid(stored(step).grid);
      const id = quantities.get('id')!;
      const perVds = shape[2] * shape[3];
      const falls = id.filter((x, at) => at >= perVds && x < id[at - perVds]);
      expect(axes[1].name).toBe('vds');
      expect(falls.length, `${step}`).toBe(0);
    }
  });

  it('is the same for a signed PMOS table as for the device that it mirrors', () => {
    const at = { l: L, vsb: 0.3, vgs: 0.62 };
    const n = interpolate(table.grid, { ...at, vds: 0.004 });
    const p = interpolate(signedMirrorDemo(table).grid, { ...at, vgs: -0.62, vds: -0.004 });
    for (const key of ['id', 'gm', 'gds', 'gmb']) expect(p[key]).toBeCloseTo(n[key], 15);
    expect(stepFromZero(signedMirrorDemo(table).grid)).toBe(0.025);
  });
});

describe('the step from vds = 0', () => {
  it('counts where the stored gds is what the current follows', () => {
    expect(stepFromZero(table.grid)).toBe(0.025);
    expect(stepFromZero(stored(0.2).grid)).toBe(0.2);
    // A gds per meter of width, one that is missing, and a table with no point at 0 V.
    expect(stepFromZero(withColumn(table.grid, 'gds', (g) => g / W))).toBeUndefined();
    const { axes, quantities } = table.grid;
    const without = new Map([...quantities].filter(([key]) => key !== 'gds'));
    expect(stepFromZero(makeGrid([...axes], without))).toBeUndefined();
    const above = stored(0.025, { vds: { min: 0.025, max: 0.8, step: 0.025 } });
    expect(stepFromZero(above.grid)).toBeUndefined();
  });

  it('is absent for a model with a current at vds = 0', () => {
    const id = columnOf(table.grid, 'id')!;
    const [, vds, vsb, vgs] = table.grid.shape;
    const last = (vds - 1) * vsb * vgs;
    const saturated = withColumn(table.grid, 'id', (_, at) => id[(at % (vsb * vgs)) + last]);
    expect(stepFromZero(saturated)).toBeUndefined();
    // Its curves then go through their own values.
    const read = interpolate(saturated, { l: L, vgs: 0.6, vds: 0.01, vsb: 0 });
    expect(read.id).toBeCloseTo(interpolate(saturated, { l: L, vgs: 0.6, vds: 0, vsb: 0 }).id, 15);
  });
});

describe('a curve with a known slope at one end', () => {
  // The current in weak inversion, 1 - exp(-v/UT), at 0, 25, 50 and 75 mV.
  const v = Float64Array.from([0, 0.025, 0.05, 0.075]);
  const id = Array.from(v, (x) => 1 - Math.exp(-x / UT));
  const read = (t: number, slope?: number): number =>
    curveAt(axisRead(v, 0, t), NaN, id[0], id[1], id[2], slope);

  it('follows it', () => {
    const device = 1 - Math.exp(-0.0125 / UT);
    expect(Math.abs(read(0.5, 1 / UT) / device - 1)).toBeLessThan(0.015);
    expect(Math.abs(read(0.5) / device - 1)).toBeGreaterThan(0.03);
  });

  it('stays between the two ends for a slope of any size and sign', () => {
    for (const slope of [0, 1e6, -1e6])
      for (let t = 0; t <= 1; t += 0.05) {
        expect(read(t, slope)).toBeGreaterThanOrEqual(0);
        expect(read(t, slope)).toBeLessThanOrEqual(id[1]);
      }
  });
});
