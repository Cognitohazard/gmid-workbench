import { describe, it, expect } from 'vitest';
import {
  familyCurves,
  familyCurvesXY,
  overlayCurvesXY,
  mirrorPinned,
  pinnedPoint,
  pinnedElsewhere,
  familyUnionCount,
  invertX,
  plottableQuantities,
  fixTable,
  foldedText,
} from './index';
import { generateDemoDevice, offAtZeroVds, signedMirrorDemo, withColumns } from '../demo';
import { interp1 } from '../grid';
import { sizeDevice } from '../device';
import { lookup } from '../lookup';
import { foldedDemo } from '../lookup/fold.fixtures';
import { UT } from '../constants';
import { andList, formatQuantity } from '../units';
import { columnOf } from '../read';

describe('familyCurves', () => {
  const dev = generateDemoDevice();
  const vgsAxis = dev.grid.axes.find((a) => a.name === 'vgs')!;
  const lAxis = dev.grid.axes.find((a) => a.name === 'l')!;

  it('produces one aligned curve per family value', () => {
    const fc = familyCurves(dev, 'gm/id', 'vgs', 'l');
    expect(fc.lines.length).toBe(lAxis.values.length);
    expect(fc.famValues).toEqual(lAxis.values);
    expect(Array.from(fc.x)).toEqual(Array.from(vgsAxis.values));
    for (const line of fc.lines) expect(line.length).toBe(fc.x.length);
  });

  it('matches a forward lookup at exact grid nodes', () => {
    const fc = familyCurves(dev, 'gm/id', 'vgs', 'l');
    const k = 1;
    const i = 30;
    const L = fc.famValues[k];
    const expected = lookup(dev, { l: L, vgs: fc.x[i] }, ['gm_id']).values.gm_id;
    expect(fc.lines[k][i]).toBeCloseTo(expected, 9);
  });

  it('is physical: gm/ID is high in weak inversion, below the 1/U_T ceiling', () => {
    const fc = familyCurves(dev, 'gm/id', 'vgs', 'l');
    for (const line of fc.lines) {
      let max = -Infinity;
      for (const v of line) if (v > max) max = v;
      expect(max).toBeLessThan(1 / UT); // hard physical ceiling
      expect(max).toBeGreaterThan(15); // demo lands ~ 1/(n·U_T)
      expect(line[0]).toBeGreaterThan(line[line.length - 1]); // falls into strong inversion
    }
  });

  it('honors the fixed param for extra axes (a vds slider)', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 } });
    const i = 90; // strong inversion
    const lo = familyCurves(dev3, 'id', 'vgs', 'l', { vds: 0.3 });
    const hi = familyCurves(dev3, 'id', 'vgs', 'l', { vds: 1.2 });
    expect(hi.lines[0][i]).toBeGreaterThan(lo.lines[0][i]); // id rises with vds (CLM)

    // gm/id is vds-independent: identical at both slider positions.
    const gmidLo = familyCurves(dev3, 'gm/id', 'vgs', 'l', { vds: 0.3 });
    const gmidHi = familyCurves(dev3, 'gm/id', 'vgs', 'l', { vds: 1.2 });
    expect(gmidHi.lines[0][i]).toBeCloseTo(gmidLo.lines[0][i], 12);

    // Default (no fixed) pins extra axes at their first node (== fixing vds=0.3).
    const def = familyCurves(dev3, 'id', 'vgs', 'l');
    expect(def.lines[0][i]).toBeCloseTo(lo.lines[0][i], 18);
  });

  it('plottableQuantities reflects the per-curve slice namespace', () => {
    // Strip the demo's noise columns so this still tests the constant-doesn't-leak
    // and measured-noise-needs-PSD semantics (the demo now ships sth/sfl/gamma).
    const full = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
    const q = new Map(full.grid.quantities);
    for (const k of ['sth', 'sfl', 'gamma']) q.delete(k);
    const dev3 = { ...full, grid: { ...full.grid, quantities: q } };
    const { base, derived } = plottableQuantities(dev3.grid, 'vgs');
    // X axis is plottable; axes collapsed by the slice (l, vds) are not, nor is
    // an absent column (w).
    expect(base).toContain('vgs');
    expect(base).toContain('id');
    expect(base).not.toContain('l');
    expect(base).not.toContain('vds');
    expect(base).not.toContain('w');
    // `gamma` is a CONSTANT as well as a base-quantity slot; a constant must NOT
    // leak in as a flat plottable "quantity" when no gamma column is stored.
    expect(base).not.toContain('gamma');
    // Derived expressible from present columns are offered; those needing absent
    // columns (id_w⇐w, gm_cgd⇐cgd) are not.
    expect(derived).toContain('gm_id');
    expect(derived).toContain('ft');
    expect(derived).not.toContain('id_w');
    expect(derived).not.toContain('gm_cgd');
    // The γ-model thermal noise needs only gm, so it is always offered; the
    // MEASURED noise needs a stored `sth` PSD (absent here), so it is not.
    expect(derived).toContain('vnth_m');
    expect(derived).not.toContain('vnth');
  });

  it('famName=null yields a single curve over X with the other axes fixed', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } }); // l, vds, vgs
    const fc = familyCurves(dev3, 'gm/id', 'vgs', null, { vds: 0.6 });
    expect(fc.lines).toHaveLength(1);
    expect(fc.famName).toBe('');
    expect(fc.famValues.length).toBe(0);
    expect(fc.lines[0].length).toBe(fc.x.length);
    // The single curve sits at l = first node, vds = 0.6.
    const i = 70;
    const L = dev3.grid.axes.find((a) => a.name === 'l')!.values[0];
    const expected = lookup(dev3, { l: L, vds: 0.6, vgs: fc.x[i] }, ['gm_id']).values.gm_id;
    expect(fc.lines[0][i]).toBeCloseTo(expected, 9);
  });

  it('fixTable collapses an axis into a lower-D table, keeping id + meta', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } }); // l, vds, vgs
    const t = fixTable(dev3, { vds: 0.6 });
    expect(t.grid.axes.map((a) => a.name)).toEqual(['l', 'vgs']); // vds collapsed
    expect(t.id).toBe(dev3.id);
    expect(t.meta.W).toBe(dev3.meta.W);
    // values match the original table interpolated at vds = 0.6.
    const i = 60;
    const L = t.grid.axes[0].values[0];
    expect(lookup(t, { l: L, vgs: t.grid.axes[1].values[i] }, ['gm_id']).values.gm_id).toBeCloseTo(
      lookup(dev3, { l: L, vds: 0.6, vgs: t.grid.axes[1].values[i] }, ['gm_id']).values.gm_id,
      9,
    );
  });

  it('throws on a missing axis, identical x/family axes, or an invalid expression', () => {
    expect(() => familyCurves(dev, 'gm/id', 'vds', 'l')).toThrow(/no "vds" axis/);
    expect(() => familyCurves(dev, 'gm/id', 'vgs', 'vgs')).toThrow(/must differ/);
    expect(() => familyCurves(dev, 'gm/(')).toThrow();
  });
});

describe('familyCurvesXY (X as an expression, parametric in a sweep)', () => {
  const dev = generateDemoDevice(); // l, vgs
  const lAxis = dev.grid.axes.find((a) => a.name === 'l')!;

  it('X=gm/ID family=l: shared ascending lattice, distinct curves, id/w via meta.W', () => {
    const fc = familyCurvesXY(dev, 'gm/id', 'id/w', 'vgs', 'l');
    expect(fc.degenerate).toBe(false);
    expect(fc.famName).toBe('l');
    expect(fc.xLabel).toBe('gm/id');
    expect(fc.lines.length).toBe(lAxis.values.length);
    for (let j = 1; j < fc.x.length; j++) expect(fc.x[j]).toBeGreaterThan(fc.x[j - 1]); // ascending
    for (const line of fc.lines) expect(line.length).toBe(fc.x.length);
    // id/w differs per L (specific current ∝ W/L) — the curves are not collapsed.
    const mid = fc.x.length >> 1;
    expect(fc.lines[0][mid]).not.toBeCloseTo(fc.lines[fc.lines.length - 1][mid], 6);
  });

  it('draws a sweep of any axis but vgs through the numbers a lookup reads between table points', () => {
    const t = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.2 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const at = { l: 5e-7, vds: 0.6, vsb: 0.3, vgs: 0.5 };
    // Halfway between two table points of each axis, where a straight line is furthest off.
    for (const [sweep, mid] of [
      ['vds', 0.3],
      ['vsb', 0.15],
      ['l', 1.5e-6],
    ] as const) {
      const { x, lines } = familyCurvesXY(t, sweep, 'id', sweep, null, at);
      const read = lookup(t, { ...at, [sweep]: mid }, ['id']).values.id;
      expect(Math.abs(interp1([...x], [...lines[0]], mid) / read - 1), sweep).toBeLessThan(1e-3);
    }
  });

  it('draws one more length between the stored ones, through the numbers a lookup reads there', () => {
    const l = 7e-7; // the table stores 0.18, 0.5, 1 and 2 µm
    const plain = familyCurvesXY(dev, 'gm_id', 'id_w', 'vgs', 'l');
    const fc = familyCurvesXY(dev, 'gm_id', 'id_w', 'vgs', 'l', {}, 0, l);
    expect([...fc.famValues]).toEqual([1.8e-7, 5e-7, l, 1e-6, 2e-6]);
    for (const vgs of [0.4, 0.555, 0.8]) {
      const at = lookup(dev, { l, vgs }, ['gm_id', 'id_w']).values;
      const drawn = interp1([...fc.x], [...fc.lines[2]], at.gm_id);
      expect(Math.abs(drawn / at.id_w - 1), `vgs ${vgs}`).toBeLessThan(5e-3);
    }
    // A length that the table stores, or does not reach, adds nothing.
    for (const none of [5e-7, 3e-6])
      expect(familyCurvesXY(dev, 'gm_id', 'id_w', 'vgs', 'l', {}, 0, none)).toEqual(plain);
  });

  it('covers every decade of a current for a logarithmic X axis', () => {
    const fc = familyCurvesXY(dev, 'id', 'ft', 'vgs', 'l', {}, 0, undefined, true);
    const steps = Array.from(fc.x.slice(1), (v, j) => v / fc.x[j]);
    expect(Math.max(...steps) / Math.min(...steps)).toBeCloseTo(1, 6);
    for (const [k, l] of [...fc.famValues].entries())
      for (const vgs of [0.3, 0.45, 0.7]) {
        const at = lookup(dev, { l, vgs }, ['id', 'ft']).values;
        const drawn = interp1([...fc.x], [...fc.lines[k]], at.id);
        expect(Math.abs(drawn / at.ft - 1), `L ${l}, vgs ${vgs}`).toBeLessThan(0.03);
      }
    // Several tables share one such lattice.
    const both = overlayCurvesXY([dev, dev], 'id', 'ft', 'vgs', 'l', {}, 0, undefined, true);
    expect(Math.max(...both.x.map((v, j) => Math.abs(v / fc.x[j] - 1)))).toBeLessThan(1e-9);
    // An axis that holds zero cannot be logarithmic, so its steps are equal in value.
    const vgs = (log: boolean) =>
      familyCurvesXY(dev, 'vgs - 0.5', 'ft', 'vgs', 'l', {}, 0, undefined, log).x;
    expect(vgs(true)).toEqual(vgs(false));
  });

  it('degenerate when X is ~constant along the sweep (gm/ID vs a vds sweep)', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 } });
    const fc = familyCurvesXY(dev3, 'gm/id', 'id', 'vds', 'l');
    expect(fc.degenerate).toBe(true);
    expect(fc.reason).toMatch(/does not vary|monoton/i);
  });

  it('warns (non-fatally) when X is nearly constant along the sweep', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 } });
    // Sweep L (gm/ID barely depends on length at a fixed bias) → near-constant X.
    const fc = familyCurvesXY(dev3, 'gm/id', 'ft', 'l', 'vds');
    expect(fc.degenerate).toBe(false); // still drawable
    expect(fc.warning).toMatch(/nearly constant|varies only/i);
    expect(fc.lines.length).toBeGreaterThan(0);
    // A proper VGS sweep spans weak→strong inversion → no warning.
    expect(familyCurvesXY(dev, 'gm/id', 'ft', 'vgs', 'l').warning).toBe('');
  });

  it('identity: X = the sweep axis reproduces familyCurves within float tolerance', () => {
    const fc = familyCurvesXY(dev, 'vgs', 'gm/id', 'vgs', 'l');
    const ref = familyCurves(dev, 'gm/id', 'vgs', 'l');
    expect(fc.degenerate).toBe(false);
    expect(fc.x.length).toBe(ref.x.length);
    for (let j = 0; j < ref.x.length; j++) expect(fc.x[j]).toBeCloseTo(ref.x[j], 12);
    for (let k = 0; k < ref.lines.length; k++)
      for (let j = 0; j < ref.x.length; j++) expect(fc.lines[k][j]).toBeCloseTo(ref.lines[k][j], 9);
  });

  it('resamples Y onto the shared lattice by linear interpolation, NaN outside range', () => {
    const fc = familyCurvesXY(dev, 'gm/id', 'ft', 'vgs', 'l');
    const natX = familyCurves(dev, 'gm/id', 'vgs', 'l'); // native gm/id along vgs
    const natY = familyCurves(dev, 'ft', 'vgs', 'l'); // native ft along vgs
    const k = 1;
    const pairs = Array.from(natX.lines[k], (x, i) => [x, natY.lines[k][i]] as [number, number])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      .sort((a, b) => a[0] - b[0]);
    const lo = pairs[0][0];
    const hi = pairs[pairs.length - 1][0];
    // a lattice point strictly inside curve k's native range → linear interpolant
    const j = fc.x.findIndex((g) => g > lo && g < hi);
    const g = fc.x[j];
    let b = 1;
    while (pairs[b][0] < g) b++;
    const [x0, y0] = pairs[b - 1];
    const [x1, y1] = pairs[b];
    expect(fc.lines[k][j]).toBeCloseTo(y0 + ((y1 - y0) * (g - x0)) / (x1 - x0), 9);
    // a lattice point below curve k's native range is a NaN gap (never extrapolated)
    const out = fc.x.findIndex((gg) => gg < lo);
    if (out >= 0) expect(Number.isNaN(fc.lines[k][out])).toBe(true);
  });

  it('curves sharing an X range have no spurious float-boundary gaps', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 } });
    // gm/ID is vds-independent, so every vds curve shares the same gm/ID range; none may
    // drop its first/last lattice point to a 1-ULP rounding mismatch at the boundary.
    const fc = familyCurvesXY(dev3, 'gm/id', 'ft', 'vgs', 'vds');
    for (const ln of fc.lines) {
      expect(Number.isFinite(ln[0]), 'leading gap').toBe(true);
      expect(Number.isFinite(ln[ln.length - 1]), 'trailing gap').toBe(true);
    }
  });

  it('famName=null yields a single resampled curve', () => {
    const fc = familyCurvesXY(dev, 'gm/id', 'ft', 'vgs', null);
    expect(fc.lines).toHaveLength(1);
    expect(fc.famName).toBe('');
    expect(fc.famValues.length).toBe(0);
    expect(fc.degenerate).toBe(false);
  });

  it('plottableQuantities advertises id_w only when the width scalar is supplied', () => {
    expect(plottableQuantities(dev.grid, 'vgs').derived).not.toContain('id_w');
    const pqw = plottableQuantities(dev.grid, 'vgs', ['w']);
    expect(pqw.derived).toContain('id_w');
    expect(pqw.base).not.toContain('w'); // a scalar enables a derived but is not a flat line
  });

  it('throws on a missing sweep axis or sweep == family', () => {
    expect(() => familyCurvesXY(dev, 'gm/id', 'ft', 'nope')).toThrow(/no "nope" sweep axis/);
    expect(() => familyCurvesXY(dev, 'gm/id', 'ft', 'vgs', 'vgs')).toThrow(/must differ/);
  });

  it('a family value where X gives no number has no curve, and the others are drawn', () => {
    // At V_DS = 0 V no current flows, so gm/ID is 0/0 there.
    const swept = generateDemoDevice({ vds: { min: 0, max: 0.9, step: 0.3 } });
    const off = offAtZeroVds(swept);
    const fc = familyCurvesXY(off, 'gm/id', 'id', 'vgs', 'vds');
    expect(fc.degenerate).toBe(false);
    expect(fc.undrawn).toEqual([{ famValue: 0, missing: 'gm/id' }]);
    expect(fc.lines[0].every(Number.isNaN)).toBe(true);
    // The points of the missing curve are not counted among those that are not drawn.
    expect(fc.warning).toBe('');
    // The other curves are those of a table that starts above 0 V.
    const above = familyCurvesXY(
      generateDemoDevice({ vds: { min: 0.3, max: 0.9, step: 0.3 } }),
      'gm/id',
      'id',
      'vgs',
      'vds',
    );
    expect(fc.x).toEqual(above.x);
    expect(fc.lines.slice(1)).toEqual(above.lines);

    // Where X has a value and does not vary, no expression is named as missing.
    expect(familyCurvesXY(off, 'id', 'gm', 'vgs', 'vds').undrawn).toEqual([
      { famValue: 0, missing: null },
    ]);

    // An overlay keeps the value for its switch, and has no line for it on any table.
    for (const tables of [[off], [off, off]]) {
      const ov = overlayCurvesXY(tables, 'gm/id', 'id', 'vgs', 'vds');
      expect(ov.notes).toEqual(tables.map(() => null));
      expect(Array.from(ov.famValues)).toEqual(Array.from(fc.famValues));
      expect(ov.undrawn).toEqual(fc.undrawn);
      expect(ov.meta.map((m) => m.famValue)).not.toContain(0);
      expect(ov.lines).toHaveLength(3 * tables.length);
    }
    // A value that one of the tables draws is drawn.
    const mixed = overlayCurvesXY([off, swept], 'gm/id', 'id', 'vgs', 'vds');
    expect(mixed.undrawn).toEqual([]);
    expect(mixed.meta.filter((m) => m.famValue === 0)).toEqual([{ tableIndex: 1, famValue: 0 }]);
  });

  it('draws and inverts one gm/ID at the gate voltage nearest strong inversion', () => {
    const folded = foldedDemo();
    const L = lAxis.values[0];
    for (const [x, y] of [
      ['gm_id', 'id_w'],
      ['gm/id', 'id/w'],
      ['vstar', 'id_w'],
    ]) {
      const fc = familyCurvesXY(folded, x, y, 'vgs', 'l');
      expect(fc.degenerate).toBe(false);
      expect(fc.warning).toBe(
        `At L = ${andList([...lAxis.values].map((v) => formatQuantity(v, 'm')))}, several VGS give ` +
          `the same gm/ID. The curve shows the one nearest strong inversion, so it has a step.`,
      );
      // The current density runs one way along X, with no point from the far side of the fold.
      const line = Array.from(fc.lines[0]).filter(Number.isFinite);
      const way = x === 'vstar' ? 1 : -1;
      for (let j = 1; j < line.length; j++)
        expect(way * (line[j] - line[j - 1])).toBeGreaterThan(0);
    }
    // Only the curves that fold are named, and a chart with no family names none.
    const gm = columnOf(dev.grid, 'gm')!.slice();
    const perL = gm.length / lAxis.values.length;
    gm.set(columnOf(folded.grid, 'gm')!.subarray(0, 2 * perL));
    expect(familyCurvesXY(withColumns(dev, { gm }), 'gm_id', 'id_w', 'vgs', 'l').warning).toMatch(
      /^At L = 180\u00a0nm and \S+\u00a0\S+, several VGS/,
    );
    expect(foldedText('vds', [0.2, 1])).toMatch(/^At VDS = 200\u00a0mV and 1\u00a0V, several VGS/);
    expect(familyCurvesXY(folded, 'gm_id', 'id_w', 'vgs', null).warning).toMatch(/^Several VGS/);
    // The cursor reads the point the sizer sizes at.
    const at = sizeDevice({ table: folded, L, gm_id: 20, id: 1e-5 }).vgs;
    expect(invertX(folded, 'gm_id', 20, 'vgs', { l: L })).toBeCloseTo(at, 9);
    expect(familyCurvesXY(dev, 'gm_id', 'id_w', 'vgs', 'l').warning).toBe('');
  });

  it('invertX recovers the sweep coordinate where X hits a value (gm/ID → vgs)', () => {
    const L = lAxis.values[0];
    const vgsNode = dev.grid.axes.find((a) => a.name === 'vgs')!.values[40];
    const gmid = lookup(dev, { l: L, vgs: vgsNode }, ['gm_id']).values.gm_id;
    expect(invertX(dev, 'gm/id', gmid, 'vgs', { l: L })).toBeCloseTo(vgsNode, 6);
    // Out of range → null (never extrapolates).
    expect(invertX(dev, 'gm/id', 1e6, 'vgs', { l: L })).toBeNull();
  });
});

describe('overlayCurvesXY (several devices on one shared X lattice)', () => {
  const dev = generateDemoDevice(); // l = [0.18, 0.5, 1, 2]µm, vgs 0..1.2

  it('single table is identical to familyCurvesXY (no second resample)', () => {
    const fc = familyCurvesXY(dev, 'gm/id', 'id/w', 'vgs', 'l');
    const ov = overlayCurvesXY([dev], 'gm/id', 'id/w', 'vgs', 'l');
    // Exact (not close) — a double-resample would perturb the last ULP.
    expect(Array.from(ov.x)).toEqual(Array.from(fc.x));
    expect(ov.lines.length).toBe(fc.lines.length);
    for (let k = 0; k < fc.lines.length; k++)
      expect(Array.from(ov.lines[k])).toEqual(Array.from(fc.lines[k])); // NaN gaps preserved too
    expect(Array.from(ov.famValues)).toEqual(Array.from(fc.famValues));
    expect(ov.meta.map((m) => m.tableIndex)).toEqual(Array.from(fc.famValues, () => 0));
    expect(ov.meta.map((m) => m.famValue)).toEqual(Array.from(fc.famValues));
    expect(ov.notes).toEqual([null]);
  });

  it('single table with no family is one curve tagged famValue NaN', () => {
    const ov = overlayCurvesXY([dev], 'gm/id', 'ft', 'vgs', null);
    expect(ov.lines).toHaveLength(1);
    expect(ov.famName).toBe('');
    expect(ov.meta).toEqual([{ tableIndex: 0, famValue: NaN }]);
  });

  it('two tables share a union lattice and union family-value set', () => {
    const a = generateDemoDevice({ lengths: [0.1e-6, 0.5e-6] });
    const b = generateDemoDevice({ lengths: [0.2e-6, 1e-6] });
    const ov = overlayCurvesXY([a, b], 'gm/id', 'id/w', 'vgs', 'l');
    for (let j = 1; j < ov.x.length; j++) expect(ov.x[j]).toBeGreaterThan(ov.x[j - 1]); // ascending
    expect(ov.lines.length).toBe(4); // 2 L values per table
    expect(ov.meta.map((m) => m.tableIndex)).toEqual([0, 0, 1, 1]); // table-major
    // famValues is the sorted union of both tables' L sets.
    expect(Array.from(ov.famValues)).toEqual([0.1e-6, 0.2e-6, 0.5e-6, 1e-6]);
    expect(ov.notes).toEqual([null, null]);
    for (const ln of ov.lines) expect(ln.length).toBe(ov.x.length);
  });

  it('draws one more family value on each table that reaches it', () => {
    const long = generateDemoDevice({ lengths: [0.5e-6, 2e-6] });
    const short = generateDemoDevice({ lengths: [0.1e-6, 0.5e-6] });
    const ov = overlayCurvesXY([long, short], 'gm_id', 'id_w', 'vgs', 'l', {}, 0, 1e-6);
    expect(ov.meta.filter((m) => m.famValue === 1e-6)).toEqual([{ tableIndex: 0, famValue: 1e-6 }]);
    expect([...ov.famValues]).toEqual([0.1e-6, 0.5e-6, 1e-6, 2e-6]);
  });

  it('a narrower table keeps NaN gaps outside its native range; union spans both', () => {
    const wide = generateDemoDevice({ vgs: { min: 0.0, max: 1.2, step: 0.01 }, lengths: [0.5e-6] });
    const narrow = generateDemoDevice({
      vgs: { min: 0.4, max: 0.8, step: 0.01 },
      lengths: [0.5e-6],
    });
    const fcW = familyCurvesXY(wide, 'gm/id', 'ft', 'vgs', 'l');
    const ov = overlayCurvesXY([wide, narrow], 'gm/id', 'ft', 'vgs', 'l');
    // Union X spans at least the wider table's full range.
    expect(ov.x[0]).toBeLessThanOrEqual(fcW.x[0] + 1e-12);
    expect(ov.x[ov.x.length - 1]).toBeGreaterThanOrEqual(fcW.x[fcW.x.length - 1] - 1e-12);
    const narrowLine = ov.lines[ov.meta.findIndex((m) => m.tableIndex === 1)];
    expect(narrowLine.some((v) => Number.isFinite(v))).toBe(true); // finite where it overlaps
    expect(narrowLine.some((v) => Number.isNaN(v))).toBe(true); // gap where the wide table extends past it
  });

  it('isolates a failing table to notes[t] without dropping the others', () => {
    const a = generateDemoDevice({ lengths: [0.5e-6] });
    const bRaw = generateDemoDevice({ lengths: [0.5e-6] });
    const b = { ...bRaw, meta: { ...bRaw.meta, W: undefined } }; // no width ⇒ X = id/w can't resolve
    const ov = overlayCurvesXY([a, b], 'id/w', 'gm/id', 'vgs', 'l');
    expect(ov.notes[0]).toBeNull();
    expect(ov.notes[1]).toBeTruthy(); // throw or degenerate — either way, isolated
    expect(ov.meta.every((m) => m.tableIndex === 0)).toBe(true); // only the good table drew
    for (const ln of ov.lines) expect(ln.some(Number.isFinite)).toBe(true);
  });

  it('familyUnionCount unions the family-axis values across tables (cheap dense-overlay gate)', () => {
    const a = generateDemoDevice({ lengths: [0.1e-6, 0.5e-6] });
    const b = generateDemoDevice({ lengths: [0.2e-6, 0.5e-6] }); // 0.5µm shared
    expect(familyUnionCount([a, b], 'l')).toBe(3); // {0.1, 0.2, 0.5}µm
    expect(familyUnionCount([a], 'l')).toBe(2);
    expect(familyUnionCount([a, b], '')).toBe(0); // no family axis requested
    expect(familyUnionCount([a], 'vds')).toBe(0); // axis absent on the table
  });

  it('all tables failing returns empty curves with notes, never throws', () => {
    // gm/ID against a vds sweep is degenerate (vds-independent) for both tables.
    const a = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 }, lengths: [0.5e-6] });
    const b = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 }, lengths: [1e-6] });
    const ov = overlayCurvesXY([a, b], 'gm/id', 'id', 'vds', 'l');
    expect(ov.lines).toEqual([]);
    expect(ov.notes).toHaveLength(2);
    expect(ov.notes.every((n) => typeof n === 'string')).toBe(true);
  });
});

describe('overlayCurvesXY across polarity (signed PMOS axes)', () => {
  const n = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
  const p = signedMirrorDemo(n);

  it('mirrors an out-of-range pinned bias onto the signed table instead of dropping it', () => {
    // The NMOS bench bias (vds = +0.9) lies outside the PMOS table's [-1.2, -0.3] axis;
    // before the fix the PMOS table went degenerate (gm/ID = 0/0 at the vds = 0 clamp).
    const ov = overlayCurvesXY([n, p], 'gm/id', 'id', 'vgs', 'l', { vds: 0.9 });
    expect(ov.notes).toEqual([null, null]);
    expect(ov.meta.some((m) => m.tableIndex === 1)).toBe(true);
    expect(ov.warning).toContain('mirrored');
    expect(ov.warning).toContain('pmos_demo');
  });

  it('the mirrored pin evaluates the same physics as pinning the signed table directly', () => {
    const direct = familyCurvesXY(p, 'gm/id', 'id', 'vgs', 'l', { vds: -0.9 });
    expect(direct.degenerate).toBe(false);
    const ov = overlayCurvesXY([n, p], 'gm/id', 'id', 'vgs', 'l', { vds: 0.9 }, 64);
    // The PMOS overlay lines must span the same gm/ID range the direct evaluation spans.
    const pLines = ov.meta
      .map((m, i) => ({ m, line: ov.lines[i] }))
      .filter((e) => e.m.tableIndex === 1);
    expect(pLines.length).toBe(direct.lines.length);
  });

  it('mirrorPinned adapts the hover path exactly like the drawn curves', () => {
    expect(mirrorPinned(p, { vds: 0.9 }).vds).toBe(-0.9);
    expect(mirrorPinned(n, { vds: 0.9 }).vds).toBe(0.9); // in range — untouched
    expect(mirrorPinned(p, { vds: 9 }).vds).toBe(9); // out of range both ways — untouched
  });

  it('does not touch in-range pins on same-polarity overlays', () => {
    const ov = overlayCurvesXY([n, n], 'gm/id', 'id', 'vgs', 'l', { vds: 0.9 });
    expect(ov.warning).not.toContain('mirrored');
    expect(ov.notes).toEqual([null, null]);
  });
});

describe('overlayCurvesXY says where a table is read away from the pinned bias', () => {
  // The primary sweeps vds over 0.3 … 1.2 V and has no vsb axis; the overlay sweeps vds only to
  // 0.9 V and adds a body-bias sweep the primary's sliders never pin.
  const primary = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
  const shortRaw = generateDemoDevice({
    vds: { min: 0.3, max: 0.9, step: 0.3 },
    vsb: { min: 0, max: 0.6, step: 0.3 },
  });
  const short = { ...shortRaw, id: { ...shortRaw.id, device: 'nmos_short' } };

  it('names a pin past the range that mirroring cannot place, and the edge it is read at', () => {
    const ov = overlayCurvesXY([primary, short], 'gm/id', 'id', 'vgs', 'l', { vds: 1.2 });
    expect(ov.notes).toEqual([null, null]);
    expect(ov.warning).toContain(
      'nmos_short: vds = 1.2\u00a0V is outside its swept range 300\u00a0mV … 900\u00a0mV',
    );
    expect(ov.warning).toContain('read at 900\u00a0mV');
    // The edge read is what the drawn curve is: the overlay equals the table pinned at its edge.
    const atEdge = familyCurvesXY(short, 'gm/id', 'id', 'vgs', 'l', { vds: 0.9, vsb: 0 });
    const clamped = familyCurvesXY(short, 'gm/id', 'id', 'vgs', 'l', { vds: 1.2 });
    expect(Array.from(clamped.lines[0])).toEqual(Array.from(atEdge.lines[0]));
  });

  it('names an axis the pins do not carry, read at its first node', () => {
    const ov = overlayCurvesXY([primary, short], 'gm/id', 'id', 'vgs', 'l', { vds: 0.6 });
    expect(ov.warning).toContain(
      'nmos_short: vsb is not pinned on this chart, read at its first node 0\u00a0V',
    );
    expect(ov.warning).not.toContain('outside');
    // The primary is read exactly where it is pinned, so nothing is said about it.
    expect(ov.warning).not.toContain('nmos_demo');
  });

  it('says nothing when every table is read where it is pinned', () => {
    const ov = overlayCurvesXY([primary, short], 'gm/id', 'id', 'vgs', 'l', { vds: 0.6, vsb: 0.3 });
    expect(ov.warning).toBe('');
    expect(pinnedElsewhere(short, { vds: 0.6, vsb: 0.3 }, 'vgs', 'l')).toEqual([]);
  });

  it('a single-node axis is what the table is; only a pin away from its node is reported', () => {
    const oneRaw = generateDemoDevice({ vsb: { min: 0, max: 0, step: 0.1 } });
    const one = { ...oneRaw, id: { ...oneRaw.id, device: 'nmos_one' } };
    expect(pinnedElsewhere(one, {}, 'vgs', 'l')).toEqual([]);
    expect(pinnedElsewhere(one, { vsb: 0.3 }, 'vgs', 'l')).toEqual([
      'vsb = 300\u00a0mV is outside its swept range 0\u00a0V … 0\u00a0V, read at 0\u00a0V',
    ]);
    // A pin past an edge by float rounding only is the edge itself.
    expect(0.4 + 0.2 + 0.3).toBeGreaterThan(0.9);
    expect(pinnedElsewhere(short, { vds: 0.4 + 0.2 + 0.3, vsb: 0 }, 'vgs', 'l')).toEqual([]);
  });

  it('the single-table path reports the same, and a mirrored pin is not an edge read', () => {
    const lone = overlayCurvesXY([short], 'gm/id', 'id', 'vgs', 'l', { vds: 2 });
    expect(lone.warning).toContain(
      'vds = 2\u00a0V is outside its swept range 300\u00a0mV … 900\u00a0mV, read at 900\u00a0mV',
    );
    expect(lone.warning).toContain('vsb is not pinned on this chart');
    const n = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
    const ov = overlayCurvesXY([n, signedMirrorDemo(n)], 'gm/id', 'id', 'vgs', 'l', { vds: 0.9 });
    expect(ov.warning).toContain('mirrored');
    expect(ov.warning).not.toContain('outside');
  });

  it('two tables of one device are told apart by their condition', () => {
    const ss = { ...short, id: { device: short.id.device, condition: { corner: 'ss', temp: 85 } } };
    const ov = overlayCurvesXY([short, ss], 'gm/id', 'id', 'vgs', 'l', { vds: 0.6 });
    expect(ov.warning).toContain('nmos_short tt@27: vsb');
    expect(ov.warning).toContain('nmos_short ss@85: vsb');
  });
});

describe('pinnedPoint — the point a chart readout looks up', () => {
  it('writes every axis out: pins it names, first node for the rest, foreign pins dropped', () => {
    const t = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
    const l0 = t.grid.axes[0].values[0];
    const vds0 = t.grid.axes[1].values[0];
    expect(pinnedPoint(t, { vgs: 0.7, vsb: 0.2 })).toEqual({ l: l0, vds: vds0, vgs: 0.7 });
    // A lookup accepts it, and reads what the old lookup read for the bare pins.
    const r = lookup(t, pinnedPoint(t, { vgs: 0.7, l: 1e-6 }));
    expect(r.at).toEqual({ l: 1e-6, vds: vds0, vgs: 0.7 });
    expect(r.clamped).toEqual([]);
  });
});
