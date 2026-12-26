import { describe, it, expect } from 'vitest';
import {
  columnOf,
  betweenAlong,
  betweenPoints,
  interpolate,
  shiftedGrid,
  sliceGrid,
  type ShiftBy,
} from './index';
import { axisRead, curveAt } from './axis';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { makeGrid } from '../grid';
import type { Axis, Grid } from '../types';

const ax = (name: string, vals: number[]): Axis => ({ name, values: Float64Array.from(vals) });
const line = (name: string, x: number[], f: (x: number) => number): Grid =>
  makeGrid([ax(name, x)], new Map([['f', Float64Array.from(x, f)]]));

/** What the smooth curve through `y` gives at the stored point `j` when it is drawn without it, less
 *  the stored value: the miss, from the curve's own definition. */
function missOf(x: number[], y: number[], j: number): number {
  const xs = x.filter((_, k) => k !== j);
  const ys = y.filter((_, k) => k !== j);
  const r = axisRead(xs, j - 1, (x[j] - x[j - 1]) / (x[j + 1] - x[j - 1]));
  const at = (k: number): number => ys[k] ?? NaN;
  return curveAt(r, at(j - 2), at(j - 1), at(j), at(j + 1)) - y[j];
}

/** The miss of the stored point `j` where the point lies in the middle of the gap that it leaves. A read is exact at
 *  both ends of the gap, and its error between them has the shape of a parabola. */
function middleMissOf(x: number[], y: number[], j: number): number {
  const t = (x[j] - x[j - 1]) / (x[j + 1] - x[j - 1]);
  return missOf(x, y, j) / (4 * t * (1 - t));
}

/** The change of `f` at `at` under one shift, on the logarithm. */
const moved = (g: Grid, axis: string, by: ShiftBy, at: number): number =>
  Math.log(
    interpolate(shiftedGrid(g, { axis, by }), { [axis]: at }).f / interpolate(g, { [axis]: at }).f,
  );

describe('a shifted read', () => {
  const x = [0, 0.1, 0.3, 0.6, 0.9];
  const f = (v: number): number => Math.exp(-4 * Math.sqrt(0.7 + v));
  const ln = x.map((v) => Math.log(f(v)));
  const g = line('vsb', x, f);

  it('moves the middle of an interval by the miss of each end, scaled to the interval', () => {
    // Between 0.1 V and 0.3 V. Without 0.1 V the gap is 0.3 V wide, and without 0.3 V it is 0.5 V.
    expect(moved(g, 'vsb', 'near', 0.2) / (middleMissOf(x, ln, 1) * (0.2 / 0.3) ** 2)).toBeCloseTo(
      1,
      9,
    );
    expect(moved(g, 'vsb', 'far', 0.2) / (middleMissOf(x, ln, 2) * (0.2 / 0.5) ** 2)).toBeCloseTo(
      1,
      9,
    );
  });

  it('moves the rest of the interval by less, and its two ends by nothing', () => {
    const middle = moved(g, 'vsb', 'near', 0.2);
    expect(moved(g, 'vsb', 'near', 0.15) / middle).toBeCloseTo(0.75, 9);
    expect(moved(g, 'vsb', 'near', 0.275) / middle).toBeCloseTo(4 * 0.875 * 0.125, 9);
    for (const v of x)
      for (const by of ['near', 'far', 'straight'] as const)
        expect(interpolate(shiftedGrid(g, { axis: 'vsb', by }), { vsb: v }).f).toBe(f(v));
  });

  it('scales by the first power of the step in the first and the last interval of an axis', () => {
    expect(moved(g, 'vsb', 'far', 0.05) / (middleMissOf(x, ln, 1) * (0.1 / 0.3))).toBeCloseTo(1, 9);
    expect(moved(g, 'vsb', 'near', 0.75) / (middleMissOf(x, ln, 3) * (0.3 / 0.6))).toBeCloseTo(
      1,
      9,
    );
    // The first and the last point of the axis can't be left out.
    expect(moved(g, 'vsb', 'near', 0.05)).toBe(0);
    expect(moved(g, 'vsb', 'far', 0.75)).toBe(0);
  });

  it('covers the error of a wide step that a stored point close to its start leaves out', () => {
    const vds = [0.25, 0.275, 0.3, 0.55, 0.8, 1.05];
    const id = (v: number): number => (1 - Math.exp(-v / 0.12)) * (1 + 0.1 * v);
    const at = line('vds', vds, id);
    for (const v of [0.35, 0.425, 0.5]) {
      const error = Math.log(interpolate(at, { vds: v }).f / id(v));
      expect(Math.abs(error)).toBeGreaterThan(0.001);
      const moves = (['near', 'far'] as const).map((by) => Math.abs(moved(at, 'vds', by, v)));
      expect(Math.max(...moves)).toBeGreaterThan(Math.abs(error));
    }
  });

  it('scales by the first power of the step along the length, and has the straight line too', () => {
    const l = [1, 2, 4, 6, 9];
    const h = (v: number): number => v ** -1.3;
    const y = l.map((v) => Math.log(h(v)));
    const at = line('l', l, h);
    expect(moved(at, 'l', 'near', 3) / (missOf(l, y, 1) * (2 / 3))).toBeCloseTo(1, 9);
    expect(moved(at, 'l', 'far', 3) / (missOf(l, y, 2) * (2 / 4))).toBeCloseTo(1, 9);
    const straight = interpolate(shiftedGrid(at, { axis: 'l', by: 'straight' }), { l: 3 }).f;
    expect(straight / Math.sqrt(h(2) * h(4))).toBeCloseTo(1, 12);
  });

  it('goes on from the curve beside the interval, or stays at one of its ends, for a proof', () => {
    const l = [1, 2, 4, 6, 9];
    const y = l.map((v) => 5 - 1.3 * Math.log(v) + 0.2 * Math.sin(v));
    const at = line('l', l, (v) => Math.exp(y[l.indexOf(v)]));
    const read = (by: ShiftBy, x: number): number =>
      Math.log(interpolate(shiftedGrid(at, { axis: 'l', by }), { l: x }).f);
    // Between 2 and 4, at a quarter of the way.
    expect(read('below', 2.5)).toBeCloseTo(y[1] + (0.5 * (y[1] - y[0])) / 1, 12);
    expect(read('above', 2.5)).toBeCloseTo(y[2] - (1.5 * (y[3] - y[2])) / 2, 12);
    expect(read('lower', 2.5)).toBeCloseTo(y[1], 12);
    expect(read('upper', 2.5)).toBeCloseTo(y[2], 12);
    for (const by of ['below', 'above', 'lower', 'upper'] as const)
      for (const v of l) expect(read(by, v)).toBeCloseTo(y[l.indexOf(v)], 12);
    // The first interval has no curve below it, and the last one has none above it.
    expect(read('below', 1.5)).toBe(Math.log(interpolate(at, { l: 1.5 }).f));
    expect(read('above', 7)).toBe(Math.log(interpolate(at, { l: 7 }).f));
  });

  it('moves a column that changes sign by its value, and not by its logarithm', () => {
    const c = (v: number): number => 1 - 3 * Math.exp(-4 * v);
    const s = line('vds', x, c);
    const change =
      interpolate(shiftedGrid(s, { axis: 'vds', by: 'near' }), { vds: 0.2 }).f -
      interpolate(s, { vds: 0.2 }).f;
    expect(change / (middleMissOf(x, x.map(c), 1) * (0.2 / 0.3) ** 2)).toBeCloseTo(1, 9);
  });

  it('gives gm and gds the miss of their ratio beside that of the current', () => {
    const vgs = [0.5, 0.52];
    const id = (v: number): number => Math.exp(-3 * v);
    const ratio = (v: number): number => 10 + 6 * Math.exp(-5 * v);
    const cols = new Map([
      ['id', Float64Array.from(x.flatMap((v) => [id(v), id(v)]))],
      ['gm', Float64Array.from(x.flatMap((v) => [id(v) * ratio(v), id(v) * ratio(v)]))],
    ]);
    const t = makeGrid([ax('vsb', x), ax('vgs', vgs)], cols);
    const at = { vsb: 0.2, vgs: 0.5 };
    const [a, b] = [
      interpolate(t, at),
      interpolate(shiftedGrid(t, { axis: 'vsb', by: 'near' }), at),
    ];
    const want = (y: (v: number) => number): number =>
      middleMissOf(
        x,
        x.map((v) => Math.log(y(v))),
        1,
      ) *
      (0.2 / 0.3) ** 2;
    // The current is exponential here, so it has no miss of its own.
    expect(Math.log(b.id / a.id)).toBeCloseTo(0, 12);
    expect(Math.log(b.gm / b.id / (a.gm / a.id)) / want(ratio)).toBeCloseTo(1, 9);
  });

  it('draws the curves along the later axes through the moved points', () => {
    // f is a product, so a shift along vds moves it by one factor wherever it is read along vsb.
    const vds = [0.1, 0.3, 0.6, 1];
    const t = makeGrid(
      [ax('vds', vds), ax('vsb', x)],
      new Map([['f', Float64Array.from(vds.flatMap((d) => x.map((v) => d ** 0.3 * f(v))))]]),
    );
    const s = shiftedGrid(t, { axis: 'vds', by: 'near' });
    const factor = (vsb: number): number =>
      interpolate(s, { vds: 0.45, vsb }).f / interpolate(t, { vds: 0.45, vsb }).f;
    expect(Math.abs(factor(0.1) - 1)).toBeGreaterThan(1e-4);
    expect(factor(0.2)).toBeCloseTo(factor(0.1), 12);
    expect(columnOf(sliceGrid(s, { vds: 0.45 }), 'f')![1]).toBeCloseTo(
      interpolate(s, { vds: 0.45, vsb: 0.1 }).f,
      15,
    );
  });

  it('holds what the table holds at every stored point, for every shift of a full table', () => {
    const t = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.2 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
      vgs: { min: 0, max: 1.2, step: 0.06 },
    }).grid;
    const at = Object.fromEntries(t.axes.map((a) => [a.name, a.values[2]]));
    for (const axis of ['l', 'vds', 'vsb', 'vgs'])
      for (const by of ['near', 'far', 'straight'] as const)
        expect(interpolate(shiftedGrid(t, { axis, by }), at)).toEqual(interpolate(t, at));
  });

  it('moves a table stored with signs as it moves the same table stored as magnitudes', () => {
    const n = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.2 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const p = signedMirrorDemo(n).grid;
    const at = { l: 7e-7, vds: 0.53, vsb: 0.2, vgs: 0.62 };
    const signed = { ...at, vds: -at.vds, vgs: -at.vgs };
    const seen = new Set<number>();
    for (const axis of ['l', 'vds', 'vsb'])
      for (const by of ['near', 'far'] as const) {
        const [a, b] = [shiftedGrid(n.grid, { axis, by }), shiftedGrid(p, { axis, by })];
        const id = interpolate(a, at).id;
        expect(interpolate(b, signed).id / id).toBeCloseTo(1, 12);
        seen.add(id);
      }
    expect(seen.size).toBe(6);
  });
});

describe('betweenPoints', () => {
  it('names the shifts that move a read, and the two stored points around it', () => {
    const vsb = ax('vsb', [0, 0.3, 0.6, 0.9]);
    const at = (x: number) => betweenPoints(vsb, x, true);
    expect(at(0.4)).toEqual({ points: [0.3, 0.6], shifts: ['near', 'far'], forVerdict: [] });
    expect(at(0.1)).toEqual({ points: [0, 0.3], shifts: ['far'], forVerdict: [] });
    expect(at(0.8)).toEqual({ points: [0.6, 0.9], shifts: ['near'], forVerdict: [] });
    const l = ax('l', [1e-7, 2e-7, 5e-7, 1e-6]);
    expect(betweenPoints(l, 3e-7, true)).toEqual({
      points: [2e-7, 5e-7],
      shifts: ['near', 'far', 'straight'],
      forVerdict: ['below', 'above', 'lower', 'upper'],
    });
    // The first length has no curve below it, and the last one has none above it.
    expect(betweenPoints(l, 1.5e-7, true)?.forVerdict).toEqual(['above', 'lower', 'upper']);
    expect(betweenPoints(l, 8e-7, true)?.forVerdict).toEqual(['below', 'lower', 'upper']);
  });

  it('names each interval that a range goes through', () => {
    const vds = ax('vds', [0, 0.1, 0.2, 0.3, 0.4]);
    const points = (a: number, b: number) => betweenAlong(vds, a, b, true).map((x) => x.points);
    expect(points(0.15, 0.32)).toEqual([
      [0.1, 0.2],
      [0.2, 0.3],
      [0.3, 0.4],
    ]);
    expect(points(0.32, 0.15)).toEqual(points(0.15, 0.32));
    // A range that ends on a stored point has nothing of the interval after it.
    expect(points(0.15, 0.2)).toEqual([[0.1, 0.2]]);
    expect(points(0.2, 0.2)).toEqual([]);
  });

  it('counts near and far from zero on an axis stored with signs', () => {
    const vds = ax('vds', [-1.8, -1.2, -0.6, 0]);
    expect(betweenPoints(vds, -1, true)?.shifts).toEqual(['near', 'far']);
    expect(betweenPoints(vds, -1.5, true)?.shifts).toEqual(['near']);
  });

  it('gives nothing at a stored point and past the ends', () => {
    const vsb = ax('vsb', [0, 0.3, 0.6]);
    for (const x of [-1, 0, 0.3, 0.6, 2]) expect(betweenPoints(vsb, x, true)).toBeUndefined();
    expect(betweenPoints(ax('l', [1e-7, 5e-7, 1e-6]), 5.000000000001e-7, true)).toBeUndefined();
  });

  it('says why no shift moves a read between two stored points', () => {
    const two = betweenPoints(ax('vsb', [0, 0.5]), 0.1, true);
    // A verdict takes the curves at the two stored ends of vsb, and nothing between two lengths.
    const without = { shifts: [], without: 'two-points' };
    expect(two).toEqual({ points: [0, 0.5], ...without, forVerdict: ['lower', 'upper'] });
    const lengths = betweenPoints(ax('l', [1e-7, 2e-7]), 1.5e-7, true);
    expect(lengths).toEqual({ points: [1e-7, 2e-7], ...without, forVerdict: [] });
    const first = { points: [0, 0.025], shifts: [], forVerdict: [], without: 'first-step' };
    expect(betweenPoints(ax('vds', [0, 0.025, 0.05]), 0.01, false)).toEqual(first);
    expect(betweenPoints(ax('vds', [-0.05, -0.025, 0]), -0.01, false)?.without).toBe('first-step');
    // With three points, each interval has the one point that both its sides reach.
    expect(betweenPoints(ax('vsb', [0, 0.5, 1]), 0.1, true)?.shifts).toEqual(['far']);
    expect(betweenPoints(ax('vsb', [0, 0.5, 1]), 0.8, true)?.shifts).toEqual(['near']);
  });

  it('needs an estimate along vgs only where its steps are wide', () => {
    expect(betweenPoints(ax('vgs', [0, 0.04, 0.08, 0.12]), 0.05, true)).toBeUndefined();
    expect(betweenPoints(ax('vgs', [0, 0.05, 0.1, 0.15]), 0.06, true)?.shifts).toEqual([
      'near',
      'far',
    ]);
  });
});
