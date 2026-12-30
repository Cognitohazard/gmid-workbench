import { describe, it, expect } from 'vitest';
import { LookupRangeError } from '../types';
import {
  sizeDevice,
  sizeableLengths,
  widthCopies,
  mismatch,
  thermalNoise,
  integratedNoise,
} from './index';
import { gmIdRange, lookup } from '../lookup';
import { foldedDemo, leakyDemo } from '../lookup/fold.fixtures';
import { fixTable } from '../series';
import { makeGrid } from '../grid';
import { sliceGrid } from '../read';
import type { DeviceTable } from '../types';
import {
  generateDemoDevice,
  scaleQuantities,
  signedMirrorDemo,
  withColumns,
  withoutColumns,
  BODY_FACTOR,
} from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { PHYS, GAMMA_DEFAULT } from '../constants';
import { compileExpr, evalColumn, fallbackMessage, widthInvariant, widthPower } from '../derive';
import { validate } from '../qa';
import { ExprError } from '../types';
import { demoCsvWith, importOne, ueffAt, withUeff } from '../import/passthrough.fixtures';
import { columnOf } from '../read';

/** Some quantities of a transistor: ratios, those that grow with the width, and those that fall with it. */
const SCALED = ['gm_id', 'ft', 'gm_gds', 'vstar', 'gm', 'gds', 'cgg', 'ro', 'svth', 'vnth'];

/** A known operating point: forward-lookup the demo at (L, vgs) to get a self-consistent (gm, id, gm/id). */
function knownPoint(table: DeviceTable, L: number, vgs: number) {
  const out = lookup(table, { l: L, vgs }).values;
  return { gm: out.gm, id: out.id, gm_id: out.gm_id, vgs };
}

describe('sizeDevice (bind-any-2)', () => {
  it('binds gm+id at a known point: derives gm_id and a positive W', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1]; // 0.5 µm
    const pt = knownPoint(table, L, 0.6);

    const res = sizeDevice({ table, L, gm: pt.gm, id: pt.id });

    expect(res.gm_id).toBeCloseTo(pt.gm / pt.id, 12);
    expect(res.gm).toBeCloseTo(pt.gm, 12);
    expect(res.id).toBeCloseTo(pt.id, 12);
    expect(res.W).toBeGreaterThan(0);
    expect(Number.isFinite(res.W)).toBe(true);
    // Sizing at the characterization current reproduces the characterization width.
    expect(res.W).toBeCloseTo(table.meta.W as number, 9);
    // The recovered vgs round-trips back to the chosen operating point.
    expect(res.vgs).toBeCloseTo(pt.vgs, 4);
  });

  it('binds gm_id+id: derives gm = gm_id * id', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const pt = knownPoint(table, L, 0.6);

    const res = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });

    expect(res.gm).toBeCloseTo(pt.gm_id * pt.id, 12);
    expect(res.gm).toBeCloseTo(pt.gm, 9);
    expect(res.gm_id).toBeCloseTo(pt.gm_id, 12);
    expect(res.id).toBeCloseTo(pt.id, 12);
    expect(res.W).toBeGreaterThan(0);
  });

  it('binds gm+gm_id: derives id = gm / gm_id', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const pt = knownPoint(table, L, 0.6);

    const res = sizeDevice({ table, L, gm: pt.gm, gm_id: pt.gm_id });

    expect(res.id).toBeCloseTo(pt.gm / pt.gm_id, 12);
    expect(res.id).toBeCloseTo(pt.id, 9);
    expect(res.W).toBeGreaterThan(0);
  });

  it('scales W linearly with the target id (twice the current => twice the width)', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const pt = knownPoint(table, L, 0.6);

    const base = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });
    const doubled = sizeDevice({ table, L, gm_id: pt.gm_id, id: 2 * pt.id });
    expect(doubled.W).toBeCloseTo(2 * base.W, 9);
  });

  it('over-constrained input (all three) throws', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const pt = knownPoint(table, L, 0.6);
    expect(() => sizeDevice({ table, L, gm: pt.gm, gm_id: pt.gm_id, id: pt.id })).toThrow(
      /EXACTLY two/,
    );
  });

  it('under-constrained input (only one) throws', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    expect(() => sizeDevice({ table, L, id: 1e-6 })).toThrow(/EXACTLY two/);
  });

  it('under-constrained input (none) throws', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    expect(() => sizeDevice({ table, L })).toThrow(/EXACTLY two/);
  });

  it('feasible flag is true for a mid-range gm/id', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];

    const res = sizeDevice({ table, L, gm_id: 15, id: 1e-6 });
    expect(res.gm_id).toBe(15);
    expect(res.ceiling).toBeGreaterThan(15);
    expect(res.feasible).toBe(true);
  });

  it('ceiling equals the max gm/id over the L-slice and gates feasibility', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];

    // ceiling ~ 1/(n·UT) ≈ 29.7 for the demo; pick id so gm_id is solvable in range.
    const res = sizeDevice({ table, L, gm_id: 15, id: 1e-6 });
    expect(res.ceiling).toBeGreaterThan(25);
    expect(res.ceiling).toBeLessThan(31);
    // A gm/id above the ceiling is out of the slice range, so it is refused.
    expect(() => sizeDevice({ table, L, gm_id: res.ceiling + 5, id: 1e-6 })).toThrow(
      /out of range/,
    );
  });

  it('is feasible at the ceiling itself, where the rounding of a gate voltage of 0 V takes it past it', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    for (let i = 0; i < 30; i++)
      expect(sizeDevice({ table, L, vgs: (i * Number.EPSILON) / 4, W: 1e-6 }).feasible).toBe(true);
  });

  it('guards an id==0 (infinite-ratio) sample so the gm/ID ceiling stays finite', () => {
    // A slice carrying one id==0 sample: gm/id there is ∞. Before the guard the ceiling
    // scan took max = Infinity, so feasibility (gm_id <= ceiling) was vacuously true.
    const l = new Float64Array([1e-7]);
    const vgs = new Float64Array([0.2, 0.4, 0.6, 0.8]);
    const gm = new Float64Array([1e-5, 2e-5, 2.4e-5, 2.7e-5]);
    const id = new Float64Array([0, 1e-6, 2e-6, 3e-6]); // node 0: id==0 ⇒ gm/id = ∞
    const table: DeviceTable = {
      id: { device: 'n', corner: 'tt', temp: 27 },
      grid: makeGrid(
        [
          { name: 'l', values: l },
          { name: 'vgs', values: vgs },
        ],
        new Map([
          ['gm', gm],
          ['id', id],
        ]),
      ),
      meta: { W: 1e-6 },
    };

    const res = sizeDevice({ table, L: 1e-7, gm_id: 15, id: 1e-6 });
    expect(Number.isFinite(res.ceiling)).toBe(true); // not Infinity
    expect(res.ceiling).toBeCloseTo(20, 9); // max(20, 12, 9) over the FINITE samples
    expect(res.feasible).toBe(true); // 15 <= 20

    // A gm/ID above the finite ceiling is out of the bracketable range (the ∞ node no
    // longer widens it), so it is rejected — not silently sized as "feasible".
    expect(() => sizeDevice({ table, L: 1e-7, gm_id: 25, id: 1e-6 })).toThrow(/out of range/);
  });

  it('warns (not silently) when the requested L falls off the table L hull', () => {
    const table = generateDemoDevice();
    const offL = 5e-6; // above the demo's max L (2 µm); locate() clamps to the nearest node
    const res = sizeDevice({ table, L: offL, gm_id: 15, id: 1e-6 });
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings).toContain(
      'L = 5\u00a0µm is outside the table, which holds lengths from 180\u00a0nm to 2\u00a0µm. ' +
        'The device is sized at L = 2\u00a0µm.',
    );

    // An in-range L (an exact node) raises no such warning.
    const inL = table.grid.axes[0].values[1];
    const ok = sizeDevice({ table, L: inL, gm_id: 15, id: 1e-5 });
    expect(ok.warnings).toEqual([]);
  });

  it('warns when the width is below the smallest width of the table, and only then', () => {
    const demo = generateDemoDevice({ W: 0.3e-6 });
    const said = (W: number, minWidth?: number): string[] =>
      sizeDevice({
        table: { ...demo, meta: { ...demo.meta, minWidth } },
        L: 0.5e-6,
        gm_id: 15,
        W,
      }).warnings;
    expect(said(0.31e-6, 0.42e-6)).toEqual([
      'W of 310\u00a0nm is below the smallest width of the table, 420\u00a0nm.',
    ]);
    expect(said(0.42e-6, 0.42e-6)).toEqual([]);
    expect(said(0.31e-6)).toEqual([]);
    // A width of 1.55 times the width of the table is one device, and not two that are too narrow.
    expect(said(1.55e-6, 0.8e-6)).toEqual([]);
  });

  it('warns when the width is less than one finger of the table', () => {
    const demo = generateDemoDevice({ W: 8e-6 });
    const table = { ...demo, meta: { ...demo.meta, extra: { finger_width: 4e-6 } } };
    const said = (W: number): string[] => sizeDevice({ table, L: 0.5e-6, gm_id: 15, W }).warnings;
    expect(said(3e-6)).toEqual([
      'W of 3\u00a0µm is less than one finger of the table, 4\u00a0µm, so the table describes a ' +
        'wider transistor.',
    ]);
    expect(said(4e-6)).toEqual([]);
  });

  it('splits a width into copies near the table width, and never below the smallest width', () => {
    // [W, W0, smallest, copies], in micrometres.
    for (const [W, W0, smallest, copies] of [
      [7.3, 1, undefined, 7],
      [7.3, 1, 0.42, 7],
      [0.31, 0.42, 0.42, 1],
      [0.7, 0.42, undefined, 2],
      [0.7, 0.42, 0.42, 1],
      [1.2, 0.42, 0.42, 2],
      [1.26, 0.42, 0.42, 3],
      [2, 0.42, 0.42, 4],
    ] as const)
      expect(
        widthCopies([W * 1e-6], W0 * 1e-6, smallest && smallest * 1e-6),
        `W = ${W}, W0 = ${W0}, smallest = ${smallest}`,
      ).toEqual([copies]);
  });

  it('rounds the width of one transistor over the table width', () => {
    for (let W = 0.05; W < 60; W += 0.05)
      expect(widthCopies([W], 1), `W = ${W}`).toEqual([Math.max(1, Math.round(W))]);
  });

  it.each([
    // Alone, 8.76 is 9 copies, and its copies are then narrower than those of 4.38.
    ['a ratio of 2', [4.38, 8.76], 1, undefined, [4, 8]],
    ['a ratio of 8 on a wide table', [5.59, 44.72], 10, 0.22, [1, 8]],
    ['a bias, a tail and an output of three times the width', [2.5, 2.5, 7.5], 1, 0.42, [3, 3, 9]],
    ['the narrowest one in another place', [7.5, 2.5, 2.5], 1, 0.42, [9, 3, 3]],
    // 2 and 7 copies differ by 3 %, and 1 and 4 copies by 11 %.
    ['a ratio that is not whole', [1.35, 4.85], 1, 0.42, [2, 7]],
    ['a ratio that would need copies below the smallest width', [0.6, 0.8], 1, 0.42, [1, 1]],
    ['no transistor', [], 1, 0.42, []],
  ] as const)('gives matched transistors copies of one width: %s', (_, widths, W0, smallest, m) => {
    expect(widthCopies(widths, W0, smallest)).toEqual(m);
  });

  it('gives two halves of a pair the same copies where their widths differ in the last digits', () => {
    // 1.5 table widths is on the edge between one copy and two.
    const [a, b] = [1.5 * (1 - 1e-9), 1.5 * (1 + 1e-9)];
    expect(widthCopies([a], 1)).not.toEqual(widthCopies([b], 1));
    const [x, y] = widthCopies([a, b], 1);
    expect(x).toBe(y);
  });

  // A person who types 100u passes 100, which is a width of 100 m. The Viewer counts its copies too.
  it.each([
    ['one transistor', [100], [1e8]],
    ['a mirror', [100, 300], [1e8, 3e8]],
  ])('counts the copies of a width of 100 m without a delay: %s', (_, widths, copies) => {
    const start = performance.now();
    expect(widthCopies(widths, 1e-6, 0.42e-6)).toEqual(copies);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('reports operating-point quantities at the point', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const pt = knownPoint(table, L, 0.6);

    const res = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });
    for (const key of ['gm', 'id', 'gm_id', 'gds', 'cgg', 'vth', 'W', 'id_w']) {
      expect(res.quantities[key]).toBeDefined();
      expect(Number.isFinite(res.quantities[key])).toBe(true);
    }
    expect(res.quantities.W).toBeCloseTo(res.W, 12);
    expect(res.quantities.id_w).toBeCloseTo(res.id / res.W, 6);
    // w0 is the characterization width — pinned directly (not via a ratio) so a w0:W
    // mis-report is observable rather than cancelling in a width-referral consumer.
    expect(res.quantities.w0).toBeCloseTo(table.meta.W as number, 18);
  });
});

describe('mismatch (Pelgrom budget)', () => {
  const c = { avth: 4e-9, abeta: 1e-8 }; // 4 mV·µm, 1 %·µm

  it('σ scales as 1/√area: 4× the area halves every spread', () => {
    const a = mismatch(1e-6, 1e-7, 15, c);
    const b = mismatch(4e-6, 1e-7, 15, c); // 4× width → 2× √area
    expect(b.sigmaVth).toBeCloseTo(a.sigmaVth / 2, 18);
    expect(b.sigmaBeta).toBeCloseTo(a.sigmaBeta / 2, 18);
    expect(b.sigmaVos).toBeCloseTo(a.sigmaVos / 2, 18);
  });

  it('matches the closed-form pair offset and mirror current spread', () => {
    const W = 2e-6,
      L = 1.8e-7,
      gmId = 20;
    const r = mismatch(W, L, gmId, c);
    const sVth = 4e-9 / Math.sqrt(2 * W * L);
    const sB = 1e-8 / Math.sqrt(2 * W * L);
    expect(r.sigmaVth).toBeCloseTo(sVth, 18);
    expect(r.sigmaVos).toBeCloseTo(Math.SQRT2 * Math.hypot(sVth, sB / gmId), 18);
    expect(r.sigmaIrel).toBeCloseTo(Math.hypot(gmId * sVth, sB), 18);
  });

  it('the coefficients describe a matched pair, as Pelgrom defines them', () => {
    // σ(ΔVth) = A_Vth/√(W·L) for the difference of two devices, so a pair of 1 µm² each has an
    // offset of 4 mV from a coefficient of 4 mV·µm.
    const vthOnly = { avth: 4e-9, abeta: 0 };
    expect(mismatch(1e-6, 1e-6, 15, vthOnly).sigmaVos).toBeCloseTo(4e-3, 15);
    // The two devices of a 1:1 mirror share a gate voltage, so its ratio spreads by gm/ID times
    // that same difference.
    const one = mismatch(1e-6, 1e-6, 15, vthOnly).sigmaIrel;
    expect(Math.hypot(one, one)).toBeCloseTo(15 * 4e-3, 14);
    // With the current factor alone, the pair's Δβ/β is A_β/√(W·L), referred through gm/ID.
    const betaOnly = mismatch(1e-6, 1e-6, 10, { avth: 0, abeta: 1e-8 });
    expect(betaOnly.sigmaVos).toBeCloseTo(0.01 / 10, 15);
  });

  it('gm/ID is the matching-vs-bias choice: higher gm/ID lowers offset, raises current spread', () => {
    const lo = mismatch(2e-6, 1.8e-7, 8, c); // low gm/ID
    const hi = mismatch(2e-6, 1.8e-7, 25, c); // high gm/ID
    expect(hi.sigmaVos).toBeLessThan(lo.sigmaVos); // β term referred in by 1/(gm/ID)
    expect(hi.sigmaIrel).toBeGreaterThan(lo.sigmaIrel); // Vth amplified by gm/ID
    expect(hi.sigmaVth).toBeCloseTo(lo.sigmaVth, 18); // Vth spread is bias-independent
  });
});

describe('thermalNoise', () => {
  it('is √(4kTγ·(gm + gmb))/gm and falls as 1/√gm (width-dependent)', () => {
    const v1 = thermalNoise(1e-3, undefined, undefined, 2e-4);
    const v4 = thermalNoise(4e-3, undefined, undefined, 8e-4); // 4× gm and gmb (≈4× width)
    expect(v4).toBeCloseTo(v1 / 2, 18);
    expect(v1).toBeCloseTo(Math.sqrt(4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * 1.2e-3) / 1e-3, 30);
  });

  it('without a gmb is the declared fallback, √(4kTγ/gm)', () => {
    expect(thermalNoise(1e-3)).toBeCloseTo(
      Math.sqrt((4 * PHYS.k * PHYS.T * GAMMA_DEFAULT) / 1e-3),
      30,
    );
  });

  it('honors an explicit operating-point γ over the default', () => {
    expect(thermalNoise(1e-3, 1.5)).toBeGreaterThan(thermalNoise(1e-3)); // γ>default ⇒ more noise
  });

  it('must use the SIZED gm, not the characterization-width derived value', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const res = sizeDevice({ table, L, gm_id: 12, id: 50e-6 });
    const { gamma, gmb } = res.quantities;
    const sized = thermalNoise(res.gm, gamma, undefined, gmb); // correct: sized gm and gmb
    // The model vnth_m inside res.quantities is at W_char, so gm differs ⇒ noise differs.
    expect(sized).not.toBeCloseTo(res.quantities.vnth_m, 12);
    expect(sized).toBeCloseTo(
      Math.sqrt(4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (res.gm + gmb)) / res.gm,
      30,
    );
  });
});

describe('the sized device reads γ from the table where it carries thermal noise', () => {
  const dev = generateDemoDevice();
  const L = dev.grid.axes[0].values[1];
  const measured = scaleQuantities(withoutColumns(dev, ['gamma']), { sth: 2 });

  it('carries the measured γ at every width, and its γ-model noise is the measured noise', () => {
    const a = sizeDevice({ table: measured, L, gm_id: 12, id: 20e-6 });
    const b = sizeDevice({ table: measured, L, gm_id: 12, id: 80e-6 });
    expect(a.quantities.gamma).toBeCloseTo(2 * GAMMA_DEFAULT, 6);
    expect(b.quantities.gamma).toBeCloseTo(a.quantities.gamma, 6); // intensive
    expect(a.quantities.vnth_m / a.quantities.vnth).toBeCloseTo(1, 12);
    // What the sizer's own readout computes from it: √2 above the γ = 1 estimate.
    const gmb = a.quantities.gmb;
    const want = Math.sqrt(4 * PHYS.k * PHYS.T * 2 * GAMMA_DEFAULT * (a.gm + gmb)) / a.gm;
    expect(thermalNoise(a.gm, a.quantities.gamma, measured.meta.temp, gmb) / want).toBeCloseTo(
      1,
      6,
    );
    // Sized on a table that carries every column the noise definitions read, nothing fell back.
    expect(a.fallbacks).toEqual([]);
  });

  it('keeps a stored gamma column as read, with no sth beside it to derive one from', () => {
    const own = scaleQuantities(withoutColumns(dev, ['sth']), { gamma: 1.5 });
    const r = sizeDevice({ table: own, L, gm_id: 12, id: 20e-6 });
    expect(r.quantities.gamma).toBeCloseTo(1.5 * GAMMA_DEFAULT, 12);
    // To the interpolation residual between the re-derived gm and the honoured one (~0.1 %).
    const { gm, gmb } = r.quantities;
    const expected = Math.sqrt(4 * PHYS.k * PHYS.T * 1.5 * GAMMA_DEFAULT * (gm + gmb)) / gm;
    expect(r.quantities.vnth_m / expected).toBeCloseTo(1, 2);
  });

  it('says on the sizing which noise figures a table without gmb reads by their fallback', () => {
    // With gmb, every noise figure is read by its definition and the sizing owes no note.
    const full = sizeDevice({ table: dev, L, gm_id: 12, id: 20e-6 });
    expect(full.fallbacks).toEqual([]);
    // Without it, the γ-model keys drop the body-effect term, and the sizing names them, the
    // missing column and the form used, in its structured notes and in its warnings alike.
    const r = sizeDevice({ table: withoutColumns(dev, ['gmb']), L, gm_id: 12, id: 20e-6 });
    expect(r.fallbacks.map((f) => [f.quantity, f.missing, f.form])).toEqual([
      ['svth_m', ['gmb'], '4*k*T*gamma/gm'],
      ['vnth_m', ['gmb'], 'sqrt(4*k*T*gamma/gm)'],
    ]);
    expect(r.warnings).toEqual(r.fallbacks.map(fallbackMessage));
    // And the figure is that form, at the sized point: (1 + BODY_FACTOR) below the full one in
    // power, on the demo whose stored γ column has no body effect in it.
    const { gm, gamma } = r.quantities;
    // To the interpolation residual between the re-derived gm and the honoured one (~0.1 %).
    expect(r.quantities.vnth_m / Math.sqrt((4 * PHYS.k * PHYS.T * gamma) / gm)).toBeCloseTo(1, 2);
    expect((full.quantities.vnth_m / r.quantities.vnth_m) ** 2).toBeCloseTo(1 + BODY_FACTOR, 2);
  });
});

describe('a stored column with a derived name is re-derived at the sized width', () => {
  it('rescales an export’s own ro and vnth instead of reading them at the characterization width', () => {
    // Exports often carry their own ro or vnth. The lookup interpolates base columns only, so such
    // a column never reaches the point, and the sizer re-derives it at the sized width like every
    // other derived quantity: at ten characterization widths, ro is a tenth and vnth √10 lower.
    const dev = generateDemoDevice({ vds: { min: 0.05, max: 1.8, step: 0.05 } });
    const q = dev.grid.quantities;
    const gds = q.get('gds') as Float64Array;
    const gm = q.get('gm') as Float64Array;
    const sth = q.get('sth') as Float64Array;
    const extra = new Map(q);
    extra.set(
      'ro',
      gds.map((v) => 1 / v),
    );
    extra.set(
      'vnth',
      sth.map((x, i) => Math.sqrt(x) / gm[i]),
    );
    const stores: DeviceTable = { ...dev, grid: makeGrid([...dev.grid.axes], extra) };
    const W = 10 * (dev.meta.W as number);
    const plain = sizeDevice({ table: fixTable(dev, { vds: 0.6 }), L: 5e-7, gm_id: 12, W });
    const own = sizeDevice({ table: fixTable(stores, { vds: 0.6 }), L: 5e-7, gm_id: 12, W });
    expect(own.quantities.ro).toBeCloseTo(1 / own.quantities.gds, 6);
    expect(own.quantities.ro).toBe(plain.quantities.ro);
    expect(own.quantities.vnth).toBe(plain.quantities.vnth);
    expect(own.quantities.vnth / own.quantities.vnth_m).toBeCloseTo(1, 6);
  });
});

describe('integratedNoise (thermal + 1/f over a band)', () => {
  const sth = 1e-17; // V²/Hz white floor

  it('thermal-only (fc=0) integrates the white floor: √(Sth·BW)', () => {
    expect(integratedNoise(sth, 0, 1, 1e6, 1)).toBeCloseTo(Math.sqrt(sth * (1e6 - 1)), 18);
  });

  it('adds the 1/f tail as Sth·fc·ln(fHi/fLo)', () => {
    const fc = 1e3;
    const expected = Math.sqrt(sth * (1e6 - 1 + fc * Math.log(1e6 / 1)));
    expect(integratedNoise(sth, fc, 1, 1e6, 1)).toBeCloseTo(expected, 18);
  });

  it('grows with the flicker corner and with bandwidth', () => {
    expect(integratedNoise(sth, 1e5, 1, 1e6, 1)).toBeGreaterThan(
      integratedNoise(sth, 1e2, 1, 1e6, 1),
    );
    expect(integratedNoise(sth, 1e3, 1, 1e7, 1)).toBeGreaterThan(
      integratedNoise(sth, 1e3, 1, 1e6, 1),
    );
  });

  it('integrates a tail that falls as 1/f^ef', () => {
    // S = Sth·(1 + (fc/f)^ef), summed over a fine logarithmic grid.
    const [fc, lo, hi] = [1e4, 1, 1e6];
    for (const ef of [0.8, 1.2]) {
      const n = 20000;
      const x = Math.log(hi / lo) / n;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const f = lo * Math.exp((i + 0.5) * x);
        sum += sth * (1 + (fc / f) ** ef) * f * x;
      }
      expect(integratedNoise(sth, fc, lo, hi, ef) / Math.sqrt(sum)).toBeCloseTo(1, 6);
    }
  });

  it('is continuous through a slope of 1, where the closed form of the tail is 0/0', () => {
    const at = (ef: number) => integratedNoise(sth, 1e4, 1, 1e6, ef);
    expect(at(1)).toBeCloseTo(Math.sqrt(sth * (1e6 - 1 + 1e4 * Math.log(1e6))), 18);
    expect(at(1 + 1e-12) / at(1)).toBeCloseTo(1, 10);
    // Either side of 1 the noise moves by the same small amount, in opposite directions.
    const [below, above] = [at(0.999) / at(1) - 1, at(1.001) / at(1) - 1];
    expect(Math.abs(below)).toBeLessThan(1e-3);
    expect(below / above).toBeCloseTo(-1, 1);
  });

  it('throws on violated preconditions instead of returning NaN/Infinity', () => {
    for (const ef of [0, -1, NaN, Infinity])
      expect(() => integratedNoise(sth, 1e3, 1, 1e6, ef)).toThrow(/ef/);
    expect(() => integratedNoise(sth, 0, 0, 1e6, 1)).toThrow(/fLo/); // fLo=0 diverges
    expect(() => integratedNoise(sth, 0, 1e6, 1e3, 1)).toThrow(/fLo/); // fHi < fLo
    expect(() => integratedNoise(sth, -1, 1, 1e6, 1)).toThrow(/fc/);
    expect(() => integratedNoise(-1e-17, 0, 1, 1e6, 1)).toThrow(/sth/);
    expect(() => integratedNoise(sth, 0, 1, Infinity, 1)).toThrow(/finite/);
  });
});

describe('argument validation', () => {
  it('sizeDevice rejects a supplied NaN by name (not a downstream lookup error)', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    expect(() => sizeDevice({ table, L, gm: NaN, id: 1e-5 })).toThrow(/gm must be a finite/);
    expect(() => sizeDevice({ table, L, gm_id: 12, id: Infinity })).toThrow(/id must be a finite/);
  });

  it('mismatch rejects non-positive geometry/bias and negative coefficients', () => {
    const c = { avth: 3.5e-9, abeta: 1e-8 };
    expect(() => mismatch(0, 1e-7, 15, c)).toThrow(/W > 0/);
    expect(() => mismatch(1e-6, -1e-7, 15, c)).toThrow(/L > 0/);
    expect(() => mismatch(1e-6, 1e-7, 0, c)).toThrow(/gm_id > 0/);
    expect(() => mismatch(1e-6, 1e-7, 15, { avth: -1, abeta: 0 })).toThrow(/>= 0/);
  });
});

describe('a table that declares no temperature, or an unreadable width', () => {
  const dev = generateDemoDevice();
  const L = dev.grid.axes[0].values[1];
  // The importer's reading of a file with no # temp: header: the default, recorded as filled in.
  const noTemp: DeviceTable = {
    ...dev,
    meta: { ...dev.meta, temp: undefined, filled: ['temp'] },
  };

  it('says on every sizing that kT was taken at the 27 °C default, and changes no number', () => {
    const declared = sizeDevice({ table: dev, L, gm_id: 12, id: 20e-6 });
    const r = sizeDevice({ table: noTemp, L, gm_id: 12, id: 20e-6 });
    expect(declared.fallbacks).toEqual([]);
    expect(r.fallbacks.map((f) => [f.quantity, f.missing, f.header, f.form])).toEqual([
      ['T', ['temp'], '# temp:', '27\u00a0°C'],
    ]);
    expect(r.warnings).toEqual(r.fallbacks.map(fallbackMessage));
    // The demo is characterized at 27 °C, so the default is its own temperature: only the note
    // is new. (A declared temperature also reports T and U_T beside the quantities; the default
    // is the engine's own constant and is not repeated there.)
    const { T: _T, UT: _UT, ...rest } = declared.quantities;
    expect(r.quantities).toEqual(rest);
    expect(r.W).toBe(declared.W);
  });

  it('refuses a width or polarity header it could not read by saying so, not that it is missing', () => {
    const unread: DeviceTable = { ...dev, meta: { ...dev.meta, W: undefined, extra: { W: '1u' } } };
    expect(() => sizeDevice({ table: unread, L, gm_id: 12, id: 20e-6 })).toThrow(
      /# W: header reads "1u", which could not be read as a number in metres/,
    );
    const absent: DeviceTable = { ...dev, meta: { ...dev.meta, W: undefined } };
    // A polarity header that could not be read leaves the sign convention of the value columns
    // unknown: no device is sized from the table until it says n or p.
    const unreadPolarity: DeviceTable = {
      ...dev,
      meta: { ...dev.meta, polarity: undefined, extra: { polarity: 'pmos4' } },
    };
    expect(() => sizeDevice({ table: unreadPolarity, L, gm_id: 12, id: 20e-6 })).toThrow(
      /# polarity: header reads "pmos4", which could not be read as a channel type/,
    );
    expect(() => sizeDevice({ table: absent, L, gm_id: 12, id: 20e-6 })).toThrow(
      /This file declares no # W: header, so no device can be sized on it/,
    );
  });
});

describe('thermalNoise temperature', () => {
  it('scales kT with the table temperature instead of pinning 27 °C', () => {
    const gm = 1e-3;
    const at27 = thermalNoise(gm); // default T = 300.15 K
    const at125 = thermalNoise(gm, undefined, 125); // 398.15 K
    // vnth ∝ √T at fixed gm and γ.
    expect(at125 / at27).toBeCloseTo(Math.sqrt((125 + 273.15) / PHYS.T), 12);
    // 27 °C explicitly matches the default exactly.
    expect(thermalNoise(gm, undefined, 27)).toBeCloseTo(at27, 15);
  });
});

describe('sizeDevice — unphysical binds are rejected', () => {
  const table = generateDemoDevice();
  const L = table.grid.axes[0].values[1];

  it('throws by name on a non-positive supplied quantity', () => {
    expect(() => sizeDevice({ table, L, gm: -1e-3, gm_id: 12 })).toThrow(/gm must be > 0/);
    expect(() => sizeDevice({ table, L, gm_id: 12, id: 0 })).toThrow(/id must be > 0/);
    expect(() => sizeDevice({ table, L, gm_id: -12, id: 1e-5 })).toThrow(/gm_id must be > 0/);
  });

  it('throws when the DERIVED third quantity is non-positive (sign disagreement)', () => {
    // gm > 0 with id < 0 derives gm_id < 0 — the bind is internally inconsistent
    // with magnitude tables and must fail here, not size a negative width.
    expect(() => sizeDevice({ table, L, gm: 1e-3, id: -1e-5 })).toThrow(/must be > 0/);
  });
});

describe('sizeDevice — quantities describe the SIZED device (width rescale)', () => {
  const table = generateDemoDevice();
  const L = table.grid.axes[0].values[1];

  it('parallel-composition invariance: per-width quantities scale by W/w0, ratios do not', () => {
    const res = sizeDevice({ table, L, gm_id: 12, id: 20e-6 });
    const w0 = table.meta.W as number;
    const k = res.W / w0;
    const char = lookup(table, { l: L, vgs: res.vgs }).values; // characterization-width point
    expect(res.quantities.gds).toBeCloseTo(char.gds * k, 15);
    expect(res.quantities.cgg).toBeCloseTo(char.cgg * k, 20);
    expect(res.quantities.w).toBeCloseTo(res.W, 12);
    // intensive quantities unchanged
    expect(res.quantities.vstar).toBeCloseTo(char.vstar, 12);
    expect(res.quantities.av0).toBeCloseTo(char.av0, 9);
    expect(res.quantities.id_w).toBeCloseTo(char.id / w0, 18);
  });

  it('hand-written author math now agrees with the derived ratios (the gm/gds trap)', () => {
    const res = sizeDevice({ table, L, gm_id: 12, id: 20e-6 });
    const q = res.quantities;
    // Before the rescale, gm/gds disagreed with av0 by the width ratio W/w0 (a silent
    // ~2–20× gain error). Now the only residue is the inverse-lookup interpolation gap
    // between the BOUND gm (the exact design target, overlaid) and the table's gm at
    // the recovered vgs — sub-percent on the demo grid, versus ×k before.
    expect(Math.abs(q.gm / q.gds / q.av0 - 1)).toBeLessThan(0.01);
    expect(Math.abs(q.gm / (2 * Math.PI * q.cgg) / q.ft - 1)).toBeLessThan(0.01);
    // ro is derived from the same scaled gds — exact.
    expect(1 / q.gds / q.ro).toBeCloseTo(1, 12);
  });
});

describe('sizeDevice with another number for one property', () => {
  const table = generateDemoDevice();
  const asked = { table, L: 0.5e-6, gm_id: 12, id: 2e-5 };
  const { quantities: q, ...size } = sizeDevice(asked);
  const withProperty = (key: string, value: number) =>
    sizeDevice({ ...asked, property: { key, value } });

  it('moves each quantity that reads it, and holds the size and the other properties', () => {
    const { quantities, ...held } = withProperty('gds', 2 * q.gds);
    expect(quantities.gds).toBe(2 * q.gds);
    expect(quantities.ro / q.ro).toBeCloseTo(1 / 2, 12);
    expect(quantities.av0 / q.av0).toBeCloseTo(1 / 2, 12);
    for (const key of ['gm', 'gm_id', 'cgg', 'ft', 'id', 'W']) expect(quantities[key]).toBe(q[key]);
    expect([held.W, held.vgs]).toEqual([size.W, size.vgs]);
  });

  it('moves a given gm/ID by the exact ratio of the gm', () => {
    const { quantities } = withProperty('gm', 1.01 * q.gm);
    expect(quantities.gm_id).toBeCloseTo(12 * 1.01, 12);
  });

  it('takes zero, a change of sign, and a number where the table has zero', () => {
    expect(withProperty('gds', 0).quantities.gds).toBe(0);
    expect(withProperty('gds', -q.gds).quantities.ro).toBeCloseTo(-q.ro, 6);
    const flat = withColumns(table, { gds: 0 });
    const { quantities } = sizeDevice({
      ...asked,
      table: flat,
      property: { key: 'gds', value: q.gds },
    });
    expect(quantities.ro / q.ro).toBeCloseTo(1, 9);
  });

  it('changes nothing where the table has no column for it', () => {
    expect(withProperty('cjd', 1e-15).quantities).toEqual(q);
  });
});

describe('sizeDevice — pass-through columns', () => {
  // An imported column the namespace does not name (`ueff`) is a quantity like any other, so the
  // sizing reports it at the operating point — read at the characterization width w0, because
  // its width law is unknowable.
  const table = fixTable(withUeff(), { vds: 0.6 });
  const L = 0.5e-6;
  const w0 = table.meta.W as number;

  it('reports the column at the operating point, at w0', () => {
    const res = sizeDevice({ table, L, gm_id: 12, id: 20e-6 });
    expect(res.feasible).toBe(true);
    expect(res.W / w0).not.toBeCloseTo(1, 1); // sized well away from w0, so a rescale would show
    expect(res.quantities.ueff / ueffAt({ l: L, vds: 0.6, vgs: res.vgs })).toBeCloseTo(1, 6);
    expect(res.quantities.ueff).toBe(lookup(table, { l: L, vgs: res.vgs }).values.ueff);
    expect(res.quantities.w0).toBe(w0);
  });

  it('is the same at any sized width — the column is not rescaled', () => {
    const small = sizeDevice({ table, L, gm_id: 12, id: 5e-6 });
    const big = sizeDevice({ table, L, gm_id: 12, id: 50e-6 });
    expect(big.W / small.W).toBeCloseTo(10, 6);
    expect(big.quantities.ueff).toBe(small.quantities.ueff);
    // …while a per-width base column on the same table is.
    expect(big.quantities.cgg / small.quantities.cgg).toBeCloseTo(10, 6);
  });

  it('a named quantity under the same treatment is rescaled: the junction capacitance', () => {
    // cjd was once a column the format had no name for; now that it is named, sizing knows it
    // scales with width and refers it to the sized device.
    const named = fixTable(importOne(demoCsvWith({ cjd: () => 2e-15 })), { vds: 0.6 });
    expect(named.passthrough?.has('cjd') ?? false).toBe(false);
    const small = sizeDevice({ table: named, L, gm_id: 12, id: 5e-6 });
    const big = sizeDevice({ table: named, L, gm_id: 12, id: 50e-6 });
    expect(small.quantities.cjd).toBeCloseTo(2e-15 * (small.W / w0), 27);
    expect(big.quantities.cjd / small.quantities.cjd).toBeCloseTo(10, 6);
  });

  it('leaves the re-derived layer untouched, even under a constant’s name', () => {
    // The re-evaluation at the sized width reads base columns and constants; a column called
    // `k` must not stand in for Boltzmann's constant there.
    const plain = generateDemoDevice();
    const withK = withColumns(plain, { k: 1 });
    const Lp = plain.grid.axes[0].values[1];
    const a = sizeDevice({ table: plain, L: Lp, gm_id: 12, id: 20e-6 });
    const b = sizeDevice({ table: withK, L: Lp, gm_id: 12, id: 20e-6 });
    expect(b.quantities.table__k).toBe(1);
    expect(b.quantities.svth_m).toBe(a.quantities.svth_m);
    expect(b.quantities.vnth_m).toBe(a.quantities.vnth_m);
  });
});

describe('a pass-through column named like something the engine means is read as table__<name>', () => {
  // One name per column everywhere a table is read: a lookup's result, a sizing's report and a
  // chart expression all read a column called `k` as `table__k`, so `k` keeps meaning Boltzmann's
  // constant and the column stays readable. A column whose name collides with nothing keeps it.
  const plain = generateDemoDevice();
  const table = withColumns(plain, { k: 1, w0: 7, ueff: 3 });
  const L = plain.grid.axes[0].values[1];
  const vgs = 0.7;

  it('in a lookup: table__k and table__w0, while ueff keeps its own name', () => {
    const out = lookup(table, { l: L, vgs }).values;
    expect(out.table__k).toBe(1);
    expect(out.table__w0).toBe(7);
    expect(out.ueff).toBe(3);
    expect(out).not.toHaveProperty('k');
    expect(out).not.toHaveProperty('w0');
    // Asking for the column by its own name says which name it is read by.
    expect(() => lookup(table, { l: L, vgs }, ['k']).values).toThrow(
      /"k" column is read as "table__k" — "k" is an expression constant/,
    );
    expect(lookup(table, { l: L, vgs }, ['table__k']).values).toEqual({ table__k: 1 });
  });

  it("in a sizing's report: the column beside the sizer's own w0, neither overwriting the other", () => {
    const res = sizeDevice({ table, L, gm_id: 12, id: 20e-6 });
    expect(res.quantities.table__k).toBe(1);
    expect(res.quantities.table__w0).toBe(7);
    expect(res.quantities.w0).toBe(plain.meta.W);
    expect(res.quantities.ueff).toBeCloseTo(3, 12);
    expect(res.passthrough.sort()).toEqual(['table__k', 'table__w0', 'ueff']);
  });

  it('in a chart expression: k is the constant, table__k the column', () => {
    const k = evalColumn(table.grid, compileExpr('k'));
    const col = evalColumn(table.grid, compileExpr('table__k'));
    expect(k.every((v) => v === PHYS.k)).toBe(true);
    expect(col.every((v) => v === 1)).toBe(true);
    // A definition that reads k reads the constant too: the noise is the plain table's.
    const noise = (t: DeviceTable) => evalColumn(t.grid, compileExpr('svth_m'));
    expect(noise(table)).toEqual(noise(plain));
    expect(evalColumn(table.grid, compileExpr('ueff')).every((v) => v === 3)).toBe(true);
  });

  it('in the import finding: each affixed column with the name it got', () => {
    const found = validate(table).find((w) => w.rule === 'passthrough-columns');
    expect(found?.message).toMatch(
      /^carried as-is, not recognized: k \(read as table__k: "k" is an expression constant\), w0 \(read as table__w0: "w0" is a scalar a sizing writes\), ueff — /,
    );
  });
});

describe('sizeDevice — width-first binding (any 2 of {gm, gm_id, id, W})', () => {
  const table = generateDemoDevice();
  const L = table.grid.axes[0].values[1];
  // Reference point from the classic electrical bind.
  const ref = sizeDevice({ table, L, gm_id: 12, id: 20e-6 });

  it('W + gm_id recovers the same operating point as the electrical bind', () => {
    const res = sizeDevice({ table, L, W: ref.W, gm_id: 12 });
    expect(res.vgs).toBeCloseTo(ref.vgs, 12);
    expect(res.id).toBeCloseTo(ref.id, 12);
    expect(res.gm).toBeCloseTo(ref.gm, 12);
  });

  // The W+id / W+gm paths invert the raw COLUMN curve, while the reference inverted the
  // gm/id RATIO curve; between grid nodes the two piecewise-linear interpolants differ at
  // sub-percent level, so the round-trips below assert grid-interpolation agreement (and
  // exactness of the supplied quantities), not bit equality.
  it('W + id inverts the current-density curve back to the same point', () => {
    const res = sizeDevice({ table, L, W: ref.W, id: ref.id });
    expect(res.id).toBe(ref.id); // supplied — exact
    expect(res.W).toBe(ref.W);
    expect(Math.abs(res.vgs - ref.vgs)).toBeLessThan(1e-3);
    expect(Math.abs(res.gm_id / ref.gm_id - 1)).toBeLessThan(0.01);
  });

  it('W + gm inverts the gm-density curve back to the same point', () => {
    const res = sizeDevice({ table, L, W: ref.W, gm: ref.gm });
    expect(res.gm).toBe(ref.gm); // supplied — exact
    expect(Math.abs(res.vgs - ref.vgs)).toBeLessThan(1e-3);
    expect(Math.abs(res.gm_id / ref.gm_id - 1)).toBeLessThan(0.01);
  });

  it('rejects three bound quantities and a non-positive W by name', () => {
    expect(() => sizeDevice({ table, L, W: 1e-6, gm_id: 12, id: 1e-6 })).toThrow(/EXACTLY two/);
    expect(() => sizeDevice({ table, L, W: -1e-6, gm_id: 12 })).toThrow(/W must be > 0/);
  });
});

describe('author-callable oracles (registered expression functions)', () => {
  it('noise_rms / pelgrom_vos / pelgrom_irel call the core implementations', () => {
    const scope = {
      resolve: (n: string) =>
        ({ sth: 1e-16, fc: 1e4, flo: 1, fhi: 1e6, avt: 5e-9, ab: 1e-8, W: 1e-5, L: 1e-6, g: 12 })[
          n
        ],
    };
    expect(compileExpr('noise_rms(sth, fc, flo, fhi, 0.9)').eval(scope)).toBe(
      integratedNoise(1e-16, 1e4, 1, 1e6, 0.9),
    );
    expect(() => compileExpr('noise_rms(sth, fc, flo, fhi)').eval(scope)).toThrow(
      /takes exactly 5 arguments, got 4\. The fifth is the slope of the flicker noise/,
    );
    expect(compileExpr('pelgrom_vos(avt, ab, W, L, g)').eval(scope)).toBeCloseTo(
      mismatch(1e-5, 1e-6, 12, { avth: 5e-9, abeta: 1e-8 }).sigmaVos,
      18,
    );
    expect(compileExpr('pelgrom_irel(avt, ab, W, L, g)').eval(scope)).toBeCloseTo(
      mismatch(1e-5, 1e-6, 12, { avth: 5e-9, abeta: 1e-8 }).sigmaIrel,
      18,
    );
  });

  it('a violated precondition surfaces as an engine error (na chip), not a crash', () => {
    const scope = { resolve: () => undefined };
    expect(() => compileExpr('noise_rms(0-1e-16, 1e4, 1, 1e6, 1)').eval(scope)).toThrow(ExprError);
  });
});

describe('sizeDevice — spec-first binds (fT, intrinsic gain, V*)', () => {
  const table = generateDemoDevice();
  const L = table.grid.axes[0].values[1]; // 0.5 µm

  it('round-trips fT: re-binding the fT a gm/ID sizing produced recovers that same device', () => {
    const pt = knownPoint(table, L, 0.6);
    const byGmId = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });
    const byFt = sizeDevice({ table, L, ft: byGmId.quantities.ft, id: pt.id });

    expect(byFt.vgs).toBeCloseTo(byGmId.vgs, 6);
    expect(byFt.gm_id).toBeCloseTo(byGmId.gm_id, 6);
    expect(byFt.W / byGmId.W).toBeCloseTo(1, 9);
    // And the device that comes back actually meets the spec it was sized to.
    expect(byFt.quantities.ft / byGmId.quantities.ft).toBeCloseTo(1, 9);
  });

  it('binds intrinsic gain, landing on the requested gm/gds', () => {
    const target = lookup(table, { l: L, vgs: 0.55 }).values.gm_gds;
    const res = sizeDevice({ table, L, gm_gds: target, id: 2e-5 });

    expect(res.quantities.gm_gds / target).toBeCloseTo(1, 6);
    expect(res.id).toBeCloseTo(2e-5, 12);
    expect(res.W).toBeGreaterThan(0);
    // av0 is the same namespace expression, so it must select the same point.
    const byAv0 = sizeDevice({ table, L, av0: target, id: 2e-5 });
    expect(byAv0.vgs).toBeCloseTo(res.vgs, 12);
  });

  it('a selector carries no size: fT + W and fT + ID agree on the operating point', () => {
    const ft = lookup(table, { l: L, vgs: 0.6 }).values.ft;
    const byId = sizeDevice({ table, L, ft, id: 2e-5 });
    const byW = sizeDevice({ table, L, ft, W: byId.W });

    expect(byW.vgs).toBeCloseTo(byId.vgs, 12);
    expect(byW.gm_id).toBeCloseTo(byId.gm_id, 12);
    expect(byW.id / byId.id).toBeCloseTo(1, 9);
  });

  it('binds V* exactly equivalently to the matching gm/ID', () => {
    const pt = knownPoint(table, L, 0.6);
    const byVstar = sizeDevice({ table, L, vstar: 2 / pt.gm_id, id: pt.id });
    const byGmId = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });

    expect(byVstar.gm_id).toBeCloseTo(byGmId.gm_id, 12);
    expect(byVstar.W / byGmId.W).toBeCloseTo(1, 6);
  });

  it('finds a transistor again from any two of its quantities', () => {
    const drawn = sizeDevice({ table, L, vgs: 0.6, W: 3e-6 });
    const { W, id, gm, gm_id, vgs } = drawn;
    const values: Record<string, number> = { ...drawn.quantities, W, id, gm, gm_id, vgs };
    const stated = [...SCALED, 'id', 'W', 'vgs'];
    let pairs = 0;
    for (const [i, a] of stated.entries())
      for (const b of stated.slice(i + 1)) {
        let r;
        try {
          r = sizeDevice({ table, L, [a]: values[a], [b]: values[b] });
        } catch (e) {
          expect((e as Error).message).toMatch(/do not depend on W|say the same|sets none/);
          continue;
        }
        const nearest = Math.min(...[r.vgs, ...r.others].map((v) => Math.abs(v - vgs)));
        expect(nearest, `${a} and ${b}`).toBeLessThan(1e-3);
        pairs++;
      }
    expect(pairs).toBeGreaterThan(50);
  });

  // The slopes of gm change their sign along the gate voltage, and here C_gd does too.
  it('lists only transistors that have both values where one of them changes its sign', () => {
    const { grid } = table;
    const vgsAt = grid.axes.findIndex((a) => a.name === 'vgs');
    const step = grid.axes.slice(vgsAt + 1).reduce((n, a) => n * a.values.length, 1);
    const volts = grid.axes[vgsAt].values;
    const cgd = Float64Array.from(columnOf(grid, 'cgg')!, (c, i) => {
      const v = volts[Math.floor(i / step) % volts.length];
      return 0.3 * c * (0.463 - v);
    });
    const columns = new Map(grid.quantities).set('cgd', cgd);
    const signed = { ...table, grid: makeGrid([...grid.axes], columns) };
    const quantities = ['dgm', 'd2gm', 'cgd', 'gm_cgd', 'gm', 'id', 'W', 'gm_id'];
    const has = (vgs: number, W: number, q: string): number => {
      const r = sizeDevice({ table: signed, L, vgs, W });
      return { W, gm: r.gm, id: r.id, gm_id: r.gm_id }[q] ?? r.quantities[q];
    };
    let listed = 0;
    for (const vgs of [0.31, 0.45, 0.46, 0.52, 0.66, 0.74, 0.93, 1.07])
      for (const [i, a] of quantities.entries())
        for (const b of quantities.slice(i + 1)) {
          if (widthInvariant(a) && widthInvariant(b)) continue;
          const typed = { [a]: has(vgs, 3e-6, a), [b]: has(vgs, 3e-6, b) };
          const query = { table: signed, L, ...typed };
          const first = sizeDevice(query);
          const all = [first.vgs, ...first.others].map((near) => sizeDevice({ ...query, near }));
          const text = `${a} and ${b} at ${vgs} V`;
          expect(Math.min(...all.map((r) => Math.abs(r.vgs - vgs))), text).toBeLessThan(2e-3);
          for (const r of all)
            for (const q of [a, b])
              expect(Math.abs(has(r.vgs, r.W, q) / typed[q] - 1), text).toBeLessThan(0.01);
          listed += all.length;
        }
    expect(listed).toBeGreaterThan(250);
  });

  it('refuses two quantities that no width changes, and names them', () => {
    expect(() => sizeDevice({ table, L, ft: 1e9, gm_id: 15 })).toThrow(
      /ft and gm_id do not depend on W/,
    );
    expect(() => sizeDevice({ table, L, gm_gds: 40, vstar: 0.2 })).toThrow(
      /gm_gds and vstar do not depend on W/,
    );
  });

  it('names the column the table lacks rather than failing as an out-of-range bind', () => {
    expect(() =>
      sizeDevice({ table: withoutColumns(table, ['cgg']), L, ft: 1e9, id: 2e-5 }),
    ).toThrow(/ft cannot be bound on this table: it has no cgg column/);
    expect(() =>
      sizeDevice({ table: withoutColumns(table, ['gds']), L, gm_gds: 40, id: 2e-5 }),
    ).toThrow(/gm_gds cannot be bound on this table: it has no gds column/);
  });

  it('reports an unreachable spec as out of range, with the lengths that do reach it', () => {
    // Far past any fT the demo can deliver at any length.
    const absurd = 1e15;
    expect(() => sizeDevice({ table, L, ft: absurd, id: 2e-5 })).toThrow(/out of range/);
    expect(sizeableLengths({ table, L, ft: absurd, id: 2e-5 })).toEqual([]);
  });

  it('scales each quantity by the power of the width that its definition gives', () => {
    const pt = knownPoint(table, L, 0.6);
    const small = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id });
    const big = sizeDevice({ table, L, gm_id: pt.gm_id, id: pt.id * 7 });

    expect(big.W / small.W).toBeCloseTo(7, 6);
    for (const key of SCALED)
      expect(big.quantities[key] / small.quantities[key], key).toBeCloseTo(
        7 ** widthPower(key)!,
        9,
      );
  });

  it('a stored column never shadows a derived target — the namespace definition wins', () => {
    // An export may carry its own `ft` column under a different convention (here a
    // cgs-flavoured one, 30% off). Inverting THAT curve would place the operating point
    // where nothing else in the result agrees: the sizer would report an fT it was not
    // asked for, silently. Everything downstream re-derives ft from gm and cgg, so the
    // inverse must too.
    const quantities = new Map(table.grid.quantities);
    const cgg = columnOf(table.grid, 'cgg')!;
    const gmCol = columnOf(table.grid, 'gm')!;
    const bogus = new Float64Array(gmCol.length);
    for (let i = 0; i < bogus.length; i++) bogus[i] = gmCol[i] / (2 * Math.PI * 0.7 * cgg[i]);
    quantities.set('ft', bogus);
    const shadowed: DeviceTable = { ...table, grid: makeGrid([...table.grid.axes], quantities) };

    const target = lookup(table, { l: L, vgs: 0.6 }).values.ft;
    const res = sizeDevice({ table: shadowed, L, ft: target, id: 2e-5 });

    expect(res.quantities.ft / target).toBeCloseTo(1, 9);
    expect(res.vgs).toBeCloseTo(sizeDevice({ table, L, ft: target, id: 2e-5 }).vgs, 12);
  });

  it('carries the achievable range as data, in the quantity that was bound', () => {
    // The UI restates this range instead of parsing the message, so min/max must be the
    // right way round and in the caller's units — a swap would print the range backwards.
    const target = 1e15;
    let caught: unknown;
    try {
      sizeDevice({ table, L, ft: target, id: 2e-5 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LookupRangeError);
    const e = caught as LookupRangeError;
    expect(e.key).toBe('ft');
    expect(e.target).toBe(target);
    const { held, gmId, beside } = e.reach;
    expect(e.reach.L).toBe(L);
    expect(held[0]).toBeLessThan(held[1]);
    // The top of the range is the fT at the top of the vgs sweep on this slice.
    const vgsAxis = table.grid.axes.find((a) => a.name === 'vgs') as { values: Float64Array };
    const vgsTop = vgsAxis.values[vgsAxis.values.length - 1];
    const top = lookup(table, { l: L, vgs: vgsTop }).values;
    expect(held[1] / top.ft).toBeCloseTo(1, 9);
    expect(gmId![1] / top.gm_id).toBeCloseTo(1, 9);
    // The size of the transistor changes nothing of it.
    expect(beside).toBeUndefined();

    // Beside a width, the error has the gm that was asked for, and what the table reaches at that width.
    const w0 = table.meta.W as number;
    let wide: unknown;
    try {
      sizeDevice({ table, L, W: 1e3 * w0, gm: 1e-12 });
    } catch (err) {
      wide = err;
    }
    expect(wide).toBeInstanceOf(LookupRangeError);
    expect((wide as LookupRangeError).key).toBe('gm');
    expect((wide as LookupRangeError).target).toBe(1e-12);
    expect((wide as LookupRangeError).reach.beside).toBe('W');
  });

  it('sizes a signed PMOS table identically — magnitudes bind, the axis stays signed', () => {
    // Value columns are canonicalized to magnitudes on import while the swept vgs axis stays
    // negative, so a spec-first bind must give the same geometry as the NMOS twin and return
    // the signed operating point rather than a mirrored magnitude.
    const p = signedMirrorDemo(table);
    const ft = lookup(table, { l: L, vgs: 0.6 }).values.ft;
    const n = sizeDevice({ table, L, ft, id: 2e-5 });
    const res = sizeDevice({ table: p, L, ft, id: 2e-5 });

    expect(res.W / n.W).toBeCloseTo(1, 9);
    expect(res.gm_id).toBeCloseTo(n.gm_id, 9);
    expect(res.vgs).toBeCloseTo(-n.vgs, 9);
    expect(res.quantities.ft / ft).toBeCloseTo(1, 9);
  });

  it('sizeableLengths agrees exactly with where sizing succeeds', () => {
    // A target the short devices reach and the long ones cannot: fT falls with L.
    const lAxis = table.grid.axes[0].values;
    const target = lookup(table, { l: lAxis[0], vgs: 0.7 }).values.ft;
    const reachable = sizeableLengths({ table, L, ft: target, id: 2e-5 });

    expect(reachable.length).toBeGreaterThan(0);
    expect(reachable.length).toBeLessThan(lAxis.length); // a real subset, not "everything"
    // Axis order, so the UI can list lengths shortest-first without re-sorting.
    expect([...reachable]).toEqual([...reachable].sort((a, b) => a - b));
    for (const len of lAxis) {
      const sized = (): unknown => sizeDevice({ table, L: len, ft: target, id: 2e-5 });
      if (reachable.includes(len)) expect(sized).not.toThrow();
      else expect(sized).toThrow();
    }
  });
});

// ── the gate tie: binding vgs ─────────────────────────────────────────────────
// The demo model cannot tell a shared gate from a shared gm/ID. Its channel-length
// modulation multiplies id and gm by the SAME factor (1 + vds/VA), so the factor cancels out
// of every ratio and gm/ID is exactly independent of the drain voltage — two devices holding
// one gm/ID therefore land on one gate voltage no matter how far apart their drains sit.
// Measured silicon has no such cancellation. So the oracle below is an algebraic device where
// the two CLM slopes DIFFER, which is the whole of what separates the two statements:
//
//   id(vgs, vds) = ID_SLOPE * vgs * (1 + vds/VA_ID)   [A at the characterization width]
//   gm(vgs, vds) = GM0             * (1 + vds/VA_GM)  [S at the characterization width]
//   ⇒ gm/ID     = (GM0/ID_SLOPE) * (1/vgs) * (1 + vds/VA_GM)/(1 + vds/VA_ID)
//
// Every column is linear in vds, and the table has two vds points, one of them 0, so the read between
// them is a straight line that reproduces each column EXACTLY at every stored vgs. gm/ID is strictly
// decreasing in vgs, so the inverse lookup is unambiguous.
// It is not a physical model and is not meant to be: it is the smallest device on which the
// two ways of writing a mirror give different currents, and both currents are closed form.
const GT_ID_SLOPE = 1e-5; // A per volt of vgs, at the characterization width
const GT_GM0 = 1e-5; // S, at the characterization width
const GT_VA_ID = 1; // V — the current's CLM slope
const GT_VA_GM = 4; // V — the transconductance's, deliberately different
const GT_W0 = 1e-6; // m, the characterization width
const GT_L = 1e-6; // m, the single characterized length
/** vgs nodes 0.05 … 1.00. The step puts both operating points used below exactly ON a node,
 *  so the inversion is a node hit rather than a piecewise-linear approximation of one. */
const GT_VGS = Array.from({ length: 20 }, (_, i) => (i + 1) * 0.05);
const GT_VDS = [0, 2];

/** The oracle table over [l, vds, vgs]. */
function gateTieTable(): DeviceTable {
  const axes = [
    { name: 'l', values: Float64Array.from([GT_L]) },
    { name: 'vds', values: Float64Array.from(GT_VDS) },
    { name: 'vgs', values: Float64Array.from(GT_VGS) },
  ];
  const size = GT_VDS.length * GT_VGS.length;
  const id = new Float64Array(size);
  const gm = new Float64Array(size);
  let at = 0;
  for (const vds of GT_VDS) {
    for (const vgs of GT_VGS) {
      id[at] = GT_ID_SLOPE * vgs * (1 + vds / GT_VA_ID);
      gm[at] = GT_GM0 * (1 + vds / GT_VA_GM);
      at++;
    }
  }
  return {
    id: { device: 'algebraic', corner: 'tt', temp: 27 },
    grid: makeGrid(axes, new Map([['id', id] as const, ['gm', gm] as const])),
    meta: { W: GT_W0 },
  };
}

/** The oracle at one drain voltage — what a sheet's declared bias hands the sizer. */
function gateTieAt(vds: number): DeviceTable {
  const t = gateTieTable();
  return { ...t, grid: sliceGrid(t.grid, { vds }) };
}

describe('sizeDevice — a bound gate-source voltage', () => {
  it('places the device at the gate voltage given, on the table current density there', () => {
    // At vds = 0: id = 1e-5·vgs per w0 = 1 µm, gm = 1e-5 per w0, both flat in vds' absence.
    // At vgs = 0.4 and W = 3 µm (three characterization widths):
    //   id = 1e-5 · 0.4 · 3 = 12 µA,  gm = 1e-5 · 3 = 30 µS,  gm/ID = 30/12 = 2.5 1/V.
    const res = sizeDevice({ table: gateTieAt(0), L: GT_L, vgs: 0.4, W: 3 * GT_W0 });

    expect(res.vgs).toBeCloseTo(0.4, 15);
    expect(res.id).toBeCloseTo(12e-6, 15);
    expect(res.gm).toBeCloseTo(30e-6, 15);
    expect(res.gm_id).toBeCloseTo(2.5, 12);
    expect(res.W).toBeCloseTo(3 * GT_W0, 15);
    // The two-column oracle carries no sth and no gmb, so the only notes are the noise
    // figures' fallback forms, which every sizing on it says.
    expect(res.fallbacks.map((f) => f.quantity)).toEqual(['gamma', 'svth_m', 'vnth_m']);
    // Then each figure the readout shows that this small table cannot compute, in the words the
    // app shows beside it.
    expect(res.warnings).toEqual([
      ...res.fallbacks.map(fallbackMessage),
      'ft needs the cgg column, which this table lacks',
      'gm_gds needs the gds column, which this table lacks',
    ]);
  });

  it('carries no size information: the same gate voltage at 7x the current is 7x the width', () => {
    // The property every operating-point selector rests on, asserted of the new one as the
    // BINDING quantity rather than only as a reported one. On the oracle table the width is
    // closed form — at vgs = 0.4 the density is 1e-5·0.4 = 4 µA per w0, so 12 µA is 3·w0.
    const table = gateTieAt(0);
    const small = sizeDevice({ table, L: GT_L, vgs: 0.4, id: 12e-6 });
    const big = sizeDevice({ table, L: GT_L, vgs: 0.4, id: 7 * 12e-6 });

    expect(small.W).toBeCloseTo(3 * GT_W0, 15);
    expect(big.W).toBeCloseTo(21 * GT_W0, 15);
    expect(big.vgs).toBeCloseTo(small.vgs, 15);
    expect(big.gm_id).toBeCloseTo(small.gm_id, 12);

    // The full selector set needs a table that carries every column the ratios are built from,
    // which the two-column oracle deliberately does not; the demo device does.
    const demo = generateDemoDevice();
    const demoL = demo.grid.axes[0].values[1];
    const one = sizeDevice({ table: demo, L: demoL, vgs: 0.6, id: 2e-5 });
    const seven = sizeDevice({ table: demo, L: demoL, vgs: 0.6, id: 7 * 2e-5 });
    expect(seven.W / one.W).toBeCloseTo(7, 9);
    for (const key of SCALED.filter(widthInvariant)) {
      expect(Number.isFinite(one.quantities[key])).toBe(true);
      expect(seven.quantities[key] / one.quantities[key]).toBeCloseTo(1, 9);
    }
  });

  it('a mirror sized on the shared gate carries the true ratio; one sized on a shared gm/ID does not', () => {
    // K:1 mirror. Reference diode-connected at vds = V_REF carrying I_IN; output device K times
    // as wide, at vds = V_OUT. The output shares the reference's GATE, and both sources are the
    // same node, so it sits at the reference's own gate-source voltage.
    const I_IN = 20e-6;
    const K = 2;
    const V_REF = 0;
    const V_OUT = 2;

    // Reference: gm/ID at vds = 0 is (GM0/ID_SLOPE)/vgs = 1/vgs, so gm/ID = 2 ⇒ vgs = 0.5 V.
    // Its current density there is 1e-5 · 0.5 = 5 µA per w0, so 20 µA needs W = 4 · w0.
    const ref = sizeDevice({ table: gateTieAt(V_REF), L: GT_L, id: I_IN, gm_id: 2 });
    expect(ref.vgs).toBeCloseTo(0.5, 12);
    expect(ref.W).toBeCloseTo(4 * GT_W0, 15);

    // The truth: same gate voltage, same length, K times the width, its own drain voltage. Only
    // the current's CLM slope survives, so I_out/I_in = K·(1 + V_OUT/VA_ID)/(1 + V_REF/VA_ID).
    const trueRatio = (K * (1 + V_OUT / GT_VA_ID)) / (1 + V_REF / GT_VA_ID); // = 2·3/1 = 6
    const tied = sizeDevice({ table: gateTieAt(V_OUT), L: GT_L, W: K * ref.W, vgs: ref.vgs });
    expect(tied.id / I_IN).toBeCloseTo(trueRatio, 9);
    expect(tied.id / I_IN).toBeCloseTo(6, 9);

    // The proxy: holding the reference's gm/ID instead re-solves the gate voltage on the OUTPUT
    // device's own drain slice, where gm/ID = 0.5/vgs, so it lands at vgs = 0.25 V — 250 mV off
    // a wire that has one voltage. The ratio it reports keeps the TRANSCONDUCTANCE's CLM slope
    // instead of the current's: I_out/I_in = K·(1 + V_OUT/VA_GM)/(1 + V_REF/VA_GM).
    const proxyRatio = (K * (1 + V_OUT / GT_VA_GM)) / (1 + V_REF / GT_VA_GM); // = 2·1.5/1 = 3
    const proxy = sizeDevice({ table: gateTieAt(V_OUT), L: GT_L, W: K * ref.W, gm_id: 2 });
    expect(proxy.vgs).toBeCloseTo(0.25, 12);
    expect(proxy.id / I_IN).toBeCloseTo(proxyRatio, 9);
    expect(proxy.id / I_IN).toBeCloseTo(3, 9);

    // Stated as the systematic error the mirror sheets rule on: the truth is +200%, the proxy
    // reports +50%. One-sided and a factor of four low — a mirror the sheet passes at a 5%
    // budget while its real error is forty times that.
    const sysErr = (i: number): number => i / (K * I_IN) - 1;
    expect(sysErr(tied.id)).toBeCloseTo(2, 9);
    expect(sysErr(proxy.id)).toBeCloseTo(0.5, 9);
  });

  it('warns and clamps a gate voltage off the table, as it does for an off-table length', () => {
    // vgs is a swept AXIS, so an off-hull request has a nearest characterized node to fall back
    // to — the same situation an off-hull L is in, and it gets the same warned clamp rather than
    // the refusal an unreachable SELECTOR target gets (there is no node to fall back to there).
    const table = gateTieAt(0);
    const res = sizeDevice({ table, L: GT_L, vgs: 1.3, W: GT_W0 });

    expect(res.vgs).toBeCloseTo(1.0, 15); // the top characterized node
    expect(res.id).toBeCloseTo(1e-5 * 1.0, 15); // read AT the hull, not at 1.3 V
    // Beside the table's fallback notes (see above), the one clamp.
    const clampNotes = (r: typeof res): string[] =>
      r.warnings.filter(
        (w) => !/ needs the /.test(w) && !r.fallbacks.map(fallbackMessage).includes(w),
      );
    expect(clampNotes(res)).toHaveLength(1);
    expect(clampNotes(res)[0]).toBe(
      'vgs = 1.3\u00a0V is outside the table, which holds vgs from 50\u00a0mV to 1\u00a0V. The ' +
        'operating point is read at vgs = 1\u00a0V.',
    );

    // Below the hull too, and the sizing runs — a clamp is not an infeasibility.
    const low = sizeDevice({ table, L: GT_L, vgs: -0.2, W: GT_W0 });
    expect(low.vgs).toBeCloseTo(0.05, 15);
    expect(clampNotes(low)).toHaveLength(1);

    // Contrast: an out-of-reach gm/ID on the same slice throws instead.
    expect(() => sizeDevice({ table, L: GT_L, gm_id: 500, W: GT_W0 })).toThrow(LookupRangeError);
  });

  it('refuses to read a gate voltage while another bias axis is still live', () => {
    // The forward read would otherwise take the first vds node silently, reporting a device at
    // an operating point nobody pinned. Every other bind path refuses this; so does this one.
    expect(() => sizeDevice({ table: gateTieTable(), L: GT_L, vgs: 0.4, W: GT_W0 })).toThrow(
      /non-degenerate axis "vds"/,
    );
  });

  it('needs a quantity beside it that depends on W', () => {
    expect(() => sizeDevice({ table: gateTieAt(0), L: GT_L, vgs: 0.4, gm_id: 2 })).toThrow(
      /vgs and gm_id do not depend on W/,
    );
    expect(() => sizeDevice({ table: gateTieAt(0), L: GT_L, vgs: 0.4 })).toThrow(/EXACTLY two/);
  });

  it('accepts the negative gate voltage a signed PMOS export sweeps', () => {
    // vgs is the one bindable carried in the table's own AXIS convention rather than as a
    // canonicalized magnitude, so the positivity rule that guards every other bind must not
    // apply to it. signedMirrorDemo is the same device with its voltage axes negated, so the
    // PMOS at -0.6 V is the NMOS at +0.6 V — same width, same current, same inversion level.
    const n = generateDemoDevice();
    const p = signedMirrorDemo(n);
    const L = n.grid.axes[0].values[1];

    const pRes = sizeDevice({ table: p, L, vgs: -0.6, id: 2e-5 });
    const nRes = sizeDevice({ table: n, L, vgs: 0.6, id: 2e-5 });

    expect(pRes.vgs).toBeCloseTo(-0.6, 12);
    expect(pRes.W).toBeCloseTo(nRes.W, 12);
    expect(pRes.gm_id).toBeCloseTo(nRes.gm_id, 12);
    expect(pRes.warnings).toEqual([]);
  });
});

describe('sizeDevice where one gm/ID has several gate voltages', () => {
  const table = foldedDemo();
  const L = table.grid.axes[0].values[0];
  const id = 1e-5;

  it('sizes the narrowest one, however gm/ID is given, and lists the others', () => {
    const at = sizeDevice({ table, L, id, gm_id: 20 });
    expect(at.others).toHaveLength(2);
    for (const q of [{ gm: 20 * id }, { vstar: 2 / 20 }]) {
      const r = sizeDevice({ table, L, id, ...q });
      expect(r.W / at.W).toBeCloseTo(1, 2);
      expect(r.others).toHaveLength(2);
    }
    // The gate voltage of another one gives that one, which is wider.
    const [second, third] = at.others.map((near) => sizeDevice({ table, L, id, gm_id: 20, near }));
    expect(second.vgs).toBe(at.others[0]);
    expect(second.gm_id).toBe(20);
    expect(second.W).toBeGreaterThan(at.W);
    expect(third.W).toBeGreaterThan(second.W);
    // The width grows smoothly with gm/ID up to where gm/ID turns back, near 22.5 1/V.
    let before = sizeDevice({ table, L, id, gm_id: 15 }).W;
    for (let g = 15.25; g < 22.5; g += 0.25) {
      const { W } = sizeDevice({ table, L, id, gm_id: g });
      expect(W / before).toBeGreaterThan(1);
      expect(W / before).toBeLessThan(1.2);
      before = W;
    }
  });

  it('has no other one where a gate voltage or a current density is given', () => {
    for (const q of [{ vgs: 0.33 }, { id: lookup(table, { l: L, vgs: 0.33 }).values.id }]) {
      const r = sizeDevice({ table, L, W: table.meta.W!, ...q });
      expect(r.vgs).toBeCloseTo(0.33, 9);
      expect([r.others, r.warnings]).toEqual([[], []]);
    }
  });
});

describe('sizeDevice where gm/ID hardly sets W', () => {
  const table = generateDemoDevice();
  const [L, id] = [5e-7, 1e-5];

  it('says how much W changes for 1 % more gm/ID, however gm/ID is given', () => {
    const at = sizeDevice({ table, L, id, gm_id: 28 });
    expect(at.warnings).toEqual([
      'At gm/ID 28, 1\u00a0% more gm/ID makes W 33\u00a0% larger. Set W and ID instead.',
    ]);
    const W = (gm_id: number): number => sizeDevice({ table, L, id, gm_id }).W;
    expect((100 * (W(28.028) - W(27.972))) / W(28) / 0.2).toBeCloseTo(33, 0);
    for (const q of [{ gm: 28 * id }, { vstar: 2 / 28 }])
      expect(sizeDevice({ table, L, id, ...q }).warnings).toEqual(at.warnings);
  });

  it('says nothing where the current density, the gate voltage or W is given', () => {
    const { W, vgs } = sizeDevice({ table, L, id, gm_id: 28 });
    for (const q of [
      { W, id },
      { W, gm: 28 * id },
      { W, vgs },
      { id, vgs },
      { W, gm_id: 28 },
    ])
      expect(sizeDevice({ table, L, ...q }).warnings).toEqual([]);
  });

  it('says nothing up to gm/ID 20 on both synthetic devices', () => {
    for (const t of [table, fixTable(ekvTable(), { vds: 0.6, vsb: 0 })])
      for (const l of t.grid.axes[0].values)
        for (let gm_id = 3; gm_id <= 20; gm_id++)
          expect(sizeDevice({ table: t, L: l, id: 1e-3, gm_id }).warnings).toEqual([]);
  });

  it('gives no number at the top of gm/ID, and says nothing at a turn of gm/ID', () => {
    const leaky = leakyDemo();
    const short = leaky.grid.axes[0].values[0];
    const [, top] = gmIdRange(leaky, short);
    expect(sizeDevice({ table: leaky, L: short, id, gm_id: top }).warnings).toEqual([
      'At gm/ID 28.8, several widths fit. Set W and ID instead.',
    ]);
    // The result names the other two, at each of the three.
    const query = { table: foldedDemo(), L, id, gm_id: 22.2 };
    const folded = sizeDevice(query);
    expect(folded.others).toHaveLength(2);
    for (const near of [folded.vgs, ...folded.others])
      expect(sizeDevice({ ...query, near }).warnings).toEqual([]);
  });
});

describe('the slopes of gm of a sized device', () => {
  const table = generateDemoDevice();

  it('go with W, as gm does', () => {
    const at = (W: number) => sizeDevice({ table, L: 5e-7, W, vgs: 0.6 });
    const [one, two] = [at(1e-6), at(2e-6)];
    for (const key of ['gm', 'dgm', 'd2gm'])
      expect(two.quantities[key] / one.quantities[key]).toBeCloseTo(2, 12);
    expect(one.slopeEnd).toBeUndefined();
  });

  it('have no number at an end of the vgs sweep, which the result names', () => {
    const r = sizeDevice({ table, L: 5e-7, W: 1e-6, vgs: 1.19 });
    expect([r.quantities.dgm, r.quantities.d2gm]).toEqual([NaN, NaN]);
    expect(r.quantities.gm).toBeGreaterThan(0);
    expect(r.slopeEnd).toEqual({ end: 'high', at: 1.2 });
    expect(r.warnings).toEqual([]);
  });
});
