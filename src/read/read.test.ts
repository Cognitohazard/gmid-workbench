import { describe, it, expect } from 'vitest';
import {
  columnOf,
  diodeGrid,
  dropBesideGaps,
  fineGrid,
  interpolate,
  quantitiesOf,
  sliceGrid,
  storedReads,
} from './index';
import { fallbackMessage, noiseLabel, tableFallbacks } from '../derive';
import { generateDemoDevice, signedMirrorDemo, withoutColumns } from '../demo';
import { makeGrid } from '../grid';
import { sizeDevice } from '../device';
import { lookup } from '../lookup';
import type { Axis, DeviceTable, Grid } from '../types';

const ax = (name: string, vals: number[]): Axis => ({ name, values: Float64Array.from(vals) });
const values = (g: Grid, name: string): Float64Array => g.axes.find((a) => a.name === name)!.values;

// A table stored in coarse steps, and the same device stored at the points the tests read.
const coarse = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const between = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
  vgs: { min: 0, max: 1.2, step: 0.005 },
});

/** The table with `edit` applied to a copy of its `key` column. */
function edited(t: DeviceTable, key: string, edit: (col: Float64Array) => void): DeviceTable {
  const quantities = new Map(t.grid.quantities);
  const col = Float64Array.from(columnOf(t.grid, key)!);
  edit(col);
  quantities.set(key, col);
  return { ...t, grid: makeGrid([...t.grid.axes], quantities) };
}

/** The flat index of the stored point nearest each coordinate. */
function indexAt(g: Grid, at: Record<string, number>): number {
  return g.axes.reduce((flat, a) => {
    const near = [...a.values].map((v) => Math.abs(v - at[a.name]));
    return flat * a.values.length + near.indexOf(Math.min(...near));
  }, 0);
}

describe('interpolate', () => {
  it('gives the stored value at every stored point it is asked at, to the last digit', () => {
    const at = { l: 5e-7, vds: values(coarse.grid, 'vds')[4], vsb: 0.3, vgs: 0.6 };
    const read = interpolate(coarse.grid, { ...at, vsb: values(coarse.grid, 'vsb')[1] });
    const k = indexAt(coarse.grid, at);
    for (const key of quantitiesOf(coarse.grid))
      expect([key, read[key]]).toEqual([key, columnOf(coarse.grid, key)![k]]);
  });

  it('reads a coordinate past an axis at its end, and a missing axis at its first point', () => {
    const g = makeGrid(
      [ax('vgs', [0, 1, 2, 3])],
      new Map([['f', Float64Array.from([1, 2, 4, 6])]]),
    );
    expect(interpolate(g, { vgs: -5 }).f).toBe(1);
    expect(interpolate(g, { vgs: 99 }).f).toBe(6);
    expect(interpolate(g, {}).f).toBe(1);
    expect(interpolate(g, { vgs: 1.5 }).vgs).toBe(1.5);
    expect(Object.keys(interpolate(g, { vgs: 1 }, ['f']))).toEqual(['f']);
    expect(() => interpolate(g, { vgs: 1 }, ['nope'])).toThrow(/unknown quantity "nope"/);
  });

  it('is close to the device between the points of a coarse table, where a straight line is not', () => {
    // A body bias halfway between 0 and 0.3 V moves the threshold by 30 mV, about one e-fold of the
    // current in weak inversion.
    const at = { l: 5e-7, vds: 0.65, vsb: 0.15, vgs: 0.505 };
    const k = indexAt(between.grid, at);
    const read = interpolate(coarse.grid, at);
    const ends = [0, 0.3].map((vsb) => interpolate(coarse.grid, { ...at, vsb }).id);
    const device = columnOf(between.grid, 'id')![k];
    expect(Math.abs((ends[0] + ends[1]) / 2 / device - 1)).toBeGreaterThan(0.03);
    for (const key of ['id', 'gm', 'gds', 'cgg']) {
      const want = columnOf(between.grid, key)![k];
      expect(Math.abs(read[key] / want - 1), key).toBeLessThan(3e-3);
    }
  });

  it('never leaves the range of the two stored points it lies between', () => {
    const f = [3, 3, 1, 1.01, 9, 9, 2];
    const x = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
    const g = makeGrid([ax('vsb', x)], new Map([['f', Float64Array.from(f)]]));
    for (let i = 0; i + 1 < x.length; i++)
      for (let t = 0; t <= 1; t += 0.05) {
        const y = interpolate(g, { vsb: x[i] + t * (x[i + 1] - x[i]) }).f;
        expect(y).toBeGreaterThanOrEqual(Math.min(f[i], f[i + 1]) * (1 - 1e-12));
        expect(y).toBeLessThanOrEqual(Math.max(f[i], f[i + 1]) * (1 + 1e-12));
      }
  });

  it('reads a column that changes sign, and one with a missing value, where it has values', () => {
    const g = makeGrid(
      [ax('vgs', [0, 0.1, 0.2, 0.3])],
      new Map([
        ['signed', Float64Array.from([-2, -1, 0, 1])],
        ['holed', Float64Array.from([1, 1, 1, NaN])],
      ]),
    );
    expect(interpolate(g, { vgs: 0.15 }).signed).toBeCloseTo(-0.5, 12);
    expect(interpolate(g, { vgs: 0.15 }).holed).toBeCloseTo(1, 12);
    expect(interpolate(g, { vgs: 0.25 }).holed).toBeNaN();
  });
});

describe('a table left unread for long', () => {
  it('reads the same again after it has dropped its curves', () => {
    const other = edited(coarse, 'id', () => {}).grid;
    const at = { l: 7e-7, vds: 0.44, vsb: 0.2, vgs: 0.523 };
    const first = interpolate(coarse.grid, at);
    // More than twice as many reads of the other table as a table keeps its curves for.
    for (let i = 0; i < 12_000; i++) interpolate(other, at, ['id']);
    expect(interpolate(coarse.grid, at)).toEqual(first);
    expect(interpolate(other, at)).toEqual(first);
  });
});

describe('slices', () => {
  const at = { l: 7.7e-7, vds: 0.4321, vsb: 0.123 };

  it('give the same numbers whichever axis is fixed first, and as a read at the point', () => {
    const once = sliceGrid(coarse.grid, at);
    const turns = sliceGrid(sliceGrid(sliceGrid(coarse.grid, { vsb: at.vsb }), { l: at.l }), {
      vds: at.vds,
    });
    expect(once.axes.map((a) => a.name)).toEqual(['vgs']);
    expect(once.quantities.has('vds')).toBe(false);
    for (const [key, col] of once.quantities) expect(columnOf(turns, key)).toEqual(col);
    const vgs = 0.537;
    expect(interpolate(once, { vgs }).id).toBe(interpolate(coarse.grid, { ...at, vgs }).id);
  });

  it('keep the stored points of the axes that remain, and fineGrid adds the points between', () => {
    const s = sliceGrid(coarse.grid, { l: 5e-7, vgs: 0.6 });
    expect([...s.shape]).toEqual([13, 4]);
    const f = fineGrid(s);
    for (const name of ['vds', 'vsb'])
      for (const v of values(s, name)) expect(values(f, name)).toContain(v);
    expect(values(f, 'vsb').length).toBeGreaterThan(4);
  });

  it('run straight between neighbouring points of fineGrid', () => {
    const f = fineGrid(sliceGrid(coarse.grid, { l: 5e-7, vds: 0.62, vgs: 0.6 }));
    const vsb = values(f, 'vsb');
    const gds = columnOf(f, 'gds')!;
    for (let i = 0; i + 1 < vsb.length; i++) {
      const mid = interpolate(coarse.grid, {
        l: 5e-7,
        vds: 0.62,
        vgs: 0.6,
        vsb: (vsb[i] + vsb[i + 1]) / 2,
      });
      expect(mid.gds / ((gds[i] + gds[i + 1]) / 2)).toBeCloseTo(1, 12);
    }
  });

  it('cut an axis of fineGrid to the points that cover a range', () => {
    const whole = values(fineGrid(coarse.grid), 'vsb');
    const cut = values(fineGrid(coarse.grid, { vsb: [0.31, 0.4] }), 'vsb');
    expect(cut[0]).toBeLessThanOrEqual(0.31);
    expect(cut[1]).toBeGreaterThan(0.31);
    expect(cut[cut.length - 1]).toBeGreaterThanOrEqual(0.4);
    expect(cut[cut.length - 2]).toBeLessThan(0.4);
    expect(whole.join().includes(cut.join())).toBe(true);
  });
});

describe('diodeGrid', () => {
  it('reads each gate voltage at the drain voltage equal to it, and says where the table ends', () => {
    const { grid, clamped } = diodeGrid(coarse.grid);
    expect(clamped).toBe(false);
    expect(grid.axes.map((a) => a.name)).toEqual(['l', 'vsb', 'vgs']);
    for (const vgs of [0.43, 0.6, 0.87]) {
      const read = interpolate(grid, { l: 5e-7, vsb: 0.1, vgs });
      const point = interpolate(coarse.grid, { l: 5e-7, vsb: 0.1, vgs, vds: vgs });
      expect(read.vds).toBeCloseTo(vgs, 12);
      expect(read.id / point.id).toBeCloseTo(1, 9);
    }
    const short = generateDemoDevice({ vds: { min: 0, max: 0.6, step: 0.1 } });
    const fold = diodeGrid(short.grid);
    expect(fold.clamped).toBe(true);
    const past = interpolate(fold.grid, { l: 5e-7, vgs: 0.9 });
    expect(past.vds).toBe(values(short.grid, 'vds')[6]);
    expect(past.id).toBeCloseTo(interpolate(short.grid, { l: 5e-7, vgs: 0.9, vds: 0.6 }).id, 15);
  });

  it('gives a whole line the values that it gives each point alone', () => {
    // Two tables, because a table keeps the points that it has read.
    const [one, other] = [0, 1].map(
      () => diodeGrid(generateDemoDevice({ vds: { min: 0, max: 0.6, step: 0.1 } }).grid).grid,
    );
    const at = { l: 7e-7, vsb: 0.13 };
    const line = fineGrid(sliceGrid(one, at));
    values(line, 'vgs').forEach((vgs, k) => {
      const alone = interpolate(other, { ...at, vgs });
      for (const key of ['id', 'gm', 'gds'])
        expect(columnOf(line, key)![k], `${key} ${vgs}`).toBe(alone[key]);
    });
  });
});

describe('a quantity the curve of a ratio cannot be drawn for', () => {
  const at = { l: 5e-7, vds: 0.65, vsb: 0.15, vgs: 0.605 };

  it('is named by no warning on a clean table, whose ratios are 0/0 at vds = 0 only', () => {
    expect(storedReads(coarse.grid)).toEqual([]);
    expect(storedReads(signedMirrorDemo(coarse).grid)).toEqual([]);
  });

  it('is left out where the table has no such column', () => {
    const bare = withoutColumns(coarse, ['gds']);
    expect(storedReads(bare.grid)).toEqual([]);
    const { gds, ...rest } = lookup(coarse, at, ['id', 'gm', 'cgg', 'gm_id', 'gds']).values;
    expect(gds).toBeGreaterThan(0);
    expect(lookup(bare, at, ['id', 'gm', 'cgg', 'gm_id']).values).toEqual(rest);
    expect(() => lookup(bare, at, ['gm_gds'])).toThrow(/gds/);
  });

  it('is read through its own column where one stored gds is negative, and a warning says so', () => {
    const bad = indexAt(coarse.grid, { l: 5e-7, vds: 0.9, vsb: 0.6, vgs: 0.2 });
    const t = edited(coarse, 'gds', (col) => (col[bad] = -col[bad]));
    expect(storedReads(t.grid)).toEqual([{ quantity: 'gds', per: 'gm', points: 1 }]);
    const clean = interpolate(coarse.grid, at);
    const read = interpolate(t.grid, at);
    expect(read.gm).toBe(clean.gm);
    expect(read.gds).not.toBe(clean.gds);
    expect(read.gds / clean.gds).toBeCloseTo(1, 2);

    const [note] = tableFallbacks(t).filter((n) => n.drawn);
    expect(fallbackMessage(note)).toBe(
      'gds is read as a curve through its own column between table points because the table holds ' +
        '1 point above vds = 0 where gm/gds is not a positive number — gm/gds between table points ' +
        'is less exact',
    );
    expect(noiseLabel('measured', [note])).toBe('measured · read from its own column: gds');
    const flat = { ...t, grid: sliceGrid(t.grid, { vds: 0.65, vsb: 0.15 }) };
    expect(sizeDevice({ table: flat, L: 5e-7, gm_id: 12, id: 1e-5 }).warnings).toContain(
      fallbackMessage(note),
    );
  });
});

describe('dropBesideGaps', () => {
  it('removes the extra points beside a stored point with no value', () => {
    const g = fineGrid(
      makeGrid([ax('vgs', [0, 0.02, 0.04, 0.06])], new Map([['f', new Float64Array(4)]])),
    );
    const n = values(g, 'vgs').length;
    const pieces = (n - 1) / 3;
    expect(pieces).toBeGreaterThan(1);
    const col = Float64Array.from({ length: n }, (_, f) => (f === pieces ? Infinity : f));
    const kept = dropBesideGaps(g, col);
    for (let f = 0; f < n; f++) expect(Number.isFinite(kept[f])).toBe(f === 0 || f >= 2 * pieces);
    const whole = Float64Array.from({ length: n }, (_, f) => f);
    expect(dropBesideGaps(g, whole)).toBe(whole);
  });
});
