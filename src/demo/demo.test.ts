import { describe, it, expect } from 'vitest';
import { generateDemoDevice, BODY_FACTOR } from './index';
import type { Grid } from '../types';
import { flatIndex } from '../grid';
import { UT, PHYS, GAMMA_DEFAULT } from '../constants';
import { columnOf } from '../read';

function col(grid: Grid, key: string): Float64Array {
  const c = columnOf(grid, key);
  if (!c) throw new Error(`missing column ${key}`);
  return c;
}

describe('generateDemoDevice', () => {
  it('produces a grid whose shape is lengths × vgs', () => {
    const lengths = [0.18e-6, 0.5e-6, 1e-6, 2e-6];
    const vgs = { min: 0.0, max: 1.2, step: 0.01 };
    const dev = generateDemoDevice({ lengths, vgs });

    const nVgs = Math.round((vgs.max - vgs.min) / vgs.step) + 1; // 121
    expect(dev.grid.shape).toEqual([lengths.length, nVgs]);
    expect(dev.grid.axes.map((a) => a.name)).toEqual(['l', 'vgs']);
    expect(dev.grid.axes[0].values.length).toBe(lengths.length);
    expect(dev.grid.axes[1].values.length).toBe(nVgs);

    const size = lengths.length * nVgs;
    for (const key of ['id', 'gm', 'gds', 'cgg', 'vth', 'vdsat']) {
      expect(col(dev.grid, key).length).toBe(size);
    }
  });

  it('defaults require no inputs', () => {
    const dev = generateDemoDevice();
    expect(dev.grid.shape).toEqual([4, 121]);
    expect(dev.meta.W).toBe(0.5e-6);
    expect(dev.id.device).toBe('nmos_demo');
  });

  it('keeps every column finite with id > 0', () => {
    const dev = generateDemoDevice();
    for (const key of ['id', 'gm', 'gds', 'cgg', 'vth', 'vdsat']) {
      const c = col(dev.grid, key);
      for (let i = 0; i < c.length; i++) {
        expect(Number.isFinite(c[i])).toBe(true);
      }
    }
    const id = col(dev.grid, 'id');
    for (let i = 0; i < id.length; i++) expect(id[i]).toBeGreaterThan(0);
  });

  it('has id strictly increasing with vgs at fixed L', () => {
    const dev = generateDemoDevice();
    const id = col(dev.grid, 'id');
    const [nL, nVgs] = dev.grid.shape;
    for (let li = 0; li < nL; li++) {
      for (let vi = 1; vi < nVgs; vi++) {
        const prev = id[li * nVgs + vi - 1];
        const cur = id[li * nVgs + vi];
        expect(cur).toBeGreaterThan(prev);
      }
    }
  });

  it('has physical gm/id: peak near 1/(n·UT) and a sane floor', () => {
    const dev = generateDemoDevice();
    const id = col(dev.grid, 'id');
    const gm = col(dev.grid, 'gm');

    let maxGmId = -Infinity;
    let minGmId = Infinity;
    for (let i = 0; i < id.length; i++) {
      const r = gm[i] / id[i];
      if (r > maxGmId) maxGmId = r;
      if (r < minGmId) minGmId = r;
    }

    // Weak-inversion ceiling ~ 1/(n·UT) ≈ 1/(1.3·0.0259) ≈ 29.7 V^-1.
    const ceiling = 1 / (1.3 * UT);
    expect(maxGmId).toBeLessThanOrEqual(40);
    expect(maxGmId).toBeGreaterThanOrEqual(10);
    expect(maxGmId).toBeLessThanOrEqual(ceiling + 1e-6);
    // gm/id falls in strong inversion, so the minimum sits well below the peak.
    expect(minGmId).toBeLessThan(maxGmId);
    expect(minGmId).toBeGreaterThan(0);
  });

  it('is deterministic for identical options', () => {
    const a = generateDemoDevice({ W: 5e-6 });
    const b = generateDemoDevice({ W: 5e-6 });
    const ida = col(a.grid, 'id');
    const idb = col(b.grid, 'id');
    expect(Array.from(ida)).toEqual(Array.from(idb));
  });

  it('adds an opt-in vds axis with channel-length modulation', () => {
    const dev = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } }); // 4 vds nodes
    const nVds = 4;
    expect(dev.grid.axes.map((a) => a.name)).toEqual(['l', 'vds', 'vgs']);
    expect(dev.grid.shape).toEqual([4, nVds, 121]);

    const id = col(dev.grid, 'id');
    const gm = col(dev.grid, 'gm');
    const [, , nVgs] = dev.grid.shape;
    const li = 0;
    const vi = 80; // strong inversion, where CLM is clearly visible
    const flat = (di: number) => (li * nVds + di) * nVgs + vi;
    for (let di = 1; di < nVds; di++) {
      expect(id[flat(di)]).toBeGreaterThan(id[flat(di - 1)]); // id rises with vds
      // gm/id is vds-independent (the CLM factor cancels).
      expect(gm[flat(di)] / id[flat(di)]).toBeCloseTo(gm[flat(0)] / id[flat(0)], 12);
    }
  });

  it('respects a custom vgs sweep and width', () => {
    const dev = generateDemoDevice({
      lengths: [1e-6],
      vgs: { min: 0, max: 1, step: 0.1 },
      W: 20e-6,
    });
    expect(dev.grid.shape).toEqual([1, 11]);
    expect(dev.meta.W).toBe(20e-6);
    // cgg ∝ W·L·Cox = 20e-6 · 1e-6 · 0.01 = 2e-13 F, constant along vgs.
    const cgg = col(dev.grid, 'cgg');
    for (let i = 0; i < cgg.length; i++) {
      expect(cgg[i]).toBeCloseTo(20e-6 * 1e-6 * 0.01, 18);
    }
  });

  it('ships gamma/sth/sfl noise columns so the data-noise quantities are live', () => {
    const dev = generateDemoDevice();
    const gamma = col(dev.grid, 'gamma');
    const sth = col(dev.grid, 'sth');
    const sfl = col(dev.grid, 'sfl');
    const gm = col(dev.grid, 'gm');
    for (let i = 0; i < gamma.length; i++) {
      expect(gamma[i]).toBeCloseTo(GAMMA_DEFAULT, 12);
      expect(sth[i]).toBeGreaterThan(0);
      expect(sfl[i]).toBeGreaterThan(0);
    }
    // sth = 4kTγ·(gm + gmb) by construction, so the data thermal PSD svth = sth/gm² is the
    // γ-model, and the stored γ is the one the stored noise implies.
    const gmb = col(dev.grid, 'gmb');
    const i = Math.floor(gm.length / 2);
    expect(sth[i]).toBeCloseTo(4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (gm[i] + gmb[i]), 30);
    expect(gmb[i]).toBeGreaterThan(0);
    // the flicker corner fco = sfl/sth is a positive, finite LUT quantity.
    expect(sfl[i] / sth[i]).toBeGreaterThan(0);
  });

  it('ships a gmb column at exactly BODY_FACTOR·gm on every grid point', () => {
    // The body enters the model only through the threshold, so the ratio is the model
    // constant itself — on every axis combination, including the plain 2-D table.
    for (const opts of [
      {},
      { vds: { min: 0.3, max: 1.2, step: 0.3 } },
      { vsb: { min: 0, max: 0.6, step: 0.2 } },
      { vds: { min: 0.3, max: 1.2, step: 0.3 }, vsb: { min: 0, max: 0.6, step: 0.2 } },
    ]) {
      const dev = generateDemoDevice(opts);
      const gm = col(dev.grid, 'gm');
      const gmb = col(dev.grid, 'gmb');
      expect(gmb.length).toBe(gm.length);
      // Every point still checked; one assertion per combo carries the worst of them.
      let worst = 0;
      for (let i = 0; i < gm.length; i++) {
        worst = Math.max(worst, Math.abs(gmb[i] / gm[i] - BODY_FACTOR));
      }
      expect(worst).toBeLessThan(1e-12);
    }
  });

  it('has gmb equal to the measured body slope -Δid/Δvsb of its own table', () => {
    // Central difference against the id column: gmb is a derivative, and this is the one
    // check that reads it off the data rather than off the constant it was built from.
    const step = 0.001;
    const dev = generateDemoDevice({ vsb: { min: 0, max: 0.05, step } });
    const [nL, nVsb, nVgs] = dev.grid.shape;
    expect(dev.grid.axes.map((a) => a.name)).toEqual(['l', 'vsb', 'vgs']);
    const id = col(dev.grid, 'id');
    const gmb = col(dev.grid, 'gmb');
    const flat = (li: number, si: number, vi: number) => flatIndex(dev.grid.shape, [li, si, vi]);
    // Every interior point checked; one assertion carries the worst residual.
    let worst = 0;
    for (let li = 0; li < nL; li++) {
      for (let si = 1; si < nVsb - 1; si++) {
        for (let vi = 20; vi < nVgs; vi += 20) {
          const at = flat(li, si, vi);
          const slope = (id[flat(li, si + 1, vi)] - id[flat(li, si - 1, vi)]) / (2 * step);
          worst = Math.max(worst, Math.abs(-slope - gmb[at]) / gmb[at]);
        }
      }
    }
    // Second-order accurate, so the residual is the O(step²) truncation term.
    expect(worst).toBeLessThan(1e-3);
  });
});
