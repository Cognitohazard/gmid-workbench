// The points of a table at steps of the current density, against the lookup between them.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { bytesKept, keepAtMost, strides } from '../grid';
import { lookup } from '../lookup';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { readAs } from './currentspan';
import { numbersFrom } from './file/file.fixtures';
import { lengthTable, type LengthTable } from './tablelines';
import { TablePoints, type Asked } from './tablepoints';

const L = 5e-7;
const SWEEPS = {
  vgs: { min: 0, max: 1.8, step: 0.02 },
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.6, step: 0.3 },
  drainCapacitances: true,
};
const n = generateDemoDevice(SWEEPS);
const TABLES: readonly (readonly [string, DeviceTable, 'n' | 'p'])[] = [
  ['an n-channel table', n, 'n'],
  ['a signed p-channel table', signedMirrorDemo(n), 'p'],
  ['a table with weak inversion', generateEkvDevice(SWEEPS), 'n'],
];
const IN_VOLTS = ['vgs', 'vdsat'];
/** The columns are signed, so the last two are the sum and the difference of two sizes. */
const SUMS: readonly Readonly<Record<string, number>>[] = [
  ...['vgs', 'vdsat', 'gm', 'gds', 'cgg', 'sth'].map((name) => ({ [name]: 1 })),
  { gm: 1, gmb: 1 },
  { cgg: 1, cdd: 1, cgd: -2 },
  { cdd: 1, cgd: 1 },
];
const asked = (...sums: readonly Readonly<Record<string, number>>[]): Asked[] =>
  sums.map((sum) => ({ of: new Map(Object.entries(sum)) }));

const atLength = (table: DeviceTable, polarity: 'n' | 'p' = 'n'): LengthTable =>
  lengthTable(table, L, readAs(polarity, { table, L, isChecked: false })!.signs);

/** The place before a number in an axis, and the part of the way to the next one. */
const placeOf = (axis: Float64Array, x: number): readonly [number, number] => {
  let k = 0;
  while (k + 2 < axis.length && axis[k + 1] <= x) k++;
  return [k, (x - axis[k]) / (axis[k + 1] - axis[k])];
};

describe('the points of a table', () => {
  it.each(TABLES)('hold each read between them, for %s', (_, table, polarity) => {
    const at = atLength(table, polarity);
    const W = table.meta.W!;
    const points = new TablePoints(at, W);
    const { densities, vds: drains, vsb: bodies } = points;
    const found = points.over(asked(...SUMS), 0, bodies.length - 1);
    const { signs } = readAs(polarity, { table, L, isChecked: false })!;
    const next = numbersFrom(5);
    let closest = 1;
    for (let k = 0; k < 400; k++) {
      // Half of the reads are below 0.1 V, and some are at the highest V_GS, where the curves end.
      const vds = drains[0] + next() * ((k % 2 ? 0.1 : drains.at(-1)!) - drains[0]);
      const vsb = next() * bodies.at(-1)!;
      const vgs = at.axes[2].ends.high * (k % 5 ? next() : 1);
      const bias = { l: L, vds: signs.m * vds, vsb: signs.k * vsb, vgs: signs.m * vgs };
      const { values } = lookup(table, bias, [
        ...['id', 'vdsat', 'gm', 'gmb', 'gds', 'cgg', 'cdd', 'cgd', 'sth'],
      ]);
      const density = Math.log(values.id / W);
      const [level, up] = placeOf(densities, density);
      const [drain, along] = placeOf(drains, vds);
      const [body, above] = placeOf(bodies, vsb);
      SUMS.forEach((sum, q) => {
        let [line, margin] = [0, 0];
        for (const [i, a] of [1 - up, up].entries())
          for (const [d, b] of [1 - along, along].entries())
            for (const [s, c] of [1 - above, above].entries()) {
              const place = (level + i) * drains.length + drain + d;
              line += a * b * c * found[q]!.values[body + s][place];
              margin += a * b * c * found[q]!.marginAt(body + s, place);
            }
        const names = Object.keys(sum);
        const all = { ...values, vgs };
        const read = names.reduce((x, name) => x + sum[name] * all[name as 'vgs'], 0);
        const isVoltage = IN_VOLTS.includes(names[0]);
        const room =
          1 - Math.abs((isVoltage ? read : Math.log(read / W) - density) - line) / margin;
        expect(room, `${names.join()} at ${JSON.stringify(bias)}`).toBeGreaterThan(0);
        closest = Math.min(closest, room);
      });
    }
    // The distances are not much wider than needed.
    expect(closest).toBeLessThan(0.5);
  });

  it('hold a conductance that the app reads through a ratio of two columns', () => {
    const at = atLength(n);
    const W = n.meta.W!;
    const points = new TablePoints(at, W);
    const [alone, byGain] = points.over(
      [{ of: new Map([['gm', 1]]) }, { of: new Map([['gm', 1]]), curve: 'gm/gds' }],
      0,
      0,
    );
    // Halfway between two points of the finer table, at the third V_DS of the points.
    const drain = 2;
    const [id, gm, gdsAt] = ['id', 'gm', 'gds'].map((name) =>
      at.alongGate(name, at.axes[0].values.indexOf(points.vds[drain]), 0),
    );
    for (let k = 0; k + 1 < id.length; k += 3) {
      const middle = (of: (i: number) => number): number => (of(k) + of(k + 1)) / 2;
      const [density, belowGain] = [id, gdsAt].map((row) => Math.log(middle((i) => row[i]) / W));
      const [level, up] = placeOf(points.densities, density);
      const between = (of: (place: number) => number): number =>
        [1 - up, up].reduce((x, a, i) => x + a * of((level + i) * points.vds.length + drain), 0);
      const readsBy = [
        [alone, density + Math.log(middle((i) => gm[i] / id[i]))],
        [byGain, belowGain + Math.log(middle((i) => gm[i] / gdsAt[i]))],
      ] as const;
      for (const [of, ln] of readsBy)
        expect(Math.abs(ln - density - between((p) => of!.values[0][p]))).toBeLessThan(
          between((p) => of!.marginAt(0, p)),
        );
    }
  });

  it('are the same in any order, and after they were dropped', () => {
    const all = new TablePoints(atLength(n), n.meta.W!);
    const last = all.vsb.length - 1;
    const numbersOf = (points: TablePoints): number[][] =>
      points
        .over(asked({ vgs: 1 }, { gm: 1 }), 1, last)
        .map((of) =>
          of!.values.flatMap((plane, k) =>
            [...plane].flatMap((x, at) => (at % 97 ? [] : [x, of!.marginAt(k, at)])),
          ),
        );
    const once = numbersOf(all);
    const parts = new TablePoints(atLength(n), n.meta.W!);
    parts.over(asked({ gm: 1 }), 2, 2);
    parts.over(asked({ cgg: 1 }, { vgs: 1 }), 0, 1);
    expect(numbersOf(parts)).toEqual(once);
    const before = bytesKept();
    keepAtMost(0);
    try {
      expect(bytesKept()).toBeLessThan(before);
      expect(numbersOf(parts)).toEqual(once);
    } finally {
      keepAtMost(2 ** 29);
    }
  });

  it('take less where V_SB stays at one place', () => {
    const points = new TablePoints(atLength(n), n.meta.W!);
    const [one] = points.over(asked({ vgs: 1 }), 0, 0);
    const [wide] = points.over(asked({ vgs: 1 }), 0, 1);
    expect(one!.values).toEqual([wide!.values[0]]);
    const places = [...one!.values[0].keys()];
    expect(places.every((at) => one!.marginAt(0, at) <= wide!.marginAt(0, at))).toBe(true);
    expect(places.some((at) => one!.marginAt(0, at) < wide!.marginAt(0, at))).toBe(true);
  });

  it('give nothing for a quantity without a logarithm, and for one that the table lacks', () => {
    const table = withColumns(n, { cgd: 0 });
    const points = new TablePoints(atLength(table), n.meta.W!);
    const found = points.over(asked({ vgs: 1 }, { cgd: 1 }, { cjd: 1 }, { gm: 1, gmb: -9 }), 0, 0);
    expect(found.map((of) => of !== undefined)).toEqual([true, false, false, false]);
  });

  it('begin where the current begins to rise along V_GS', () => {
    expect(new TablePoints(atLength(n), n.meta.W!).leastVgs).toBe(0);
    // A current that the drain draws from the body falls with V_GS.
    const { axes, shape } = n.grid;
    const k = axes.findIndex((a) => a.name === 'vgs');
    const vgsAt = (i: number): number =>
      axes[k].values[Math.floor(i / strides(shape)[k]) % axes[k].values.length];
    const id = columnOf(n.grid, 'id')!.map((x, i) => x + 1e-12 * Math.exp(-vgsAt(i) / 0.05));
    const points = new TablePoints(atLength(withColumns(n, { id })), n.meta.W!);
    expect(points.leastVgs).toBeGreaterThan(0);
    expect(points.leastVgs).toBeLessThan(0.6);
    expect(points.over(asked({ vgs: 1 }), 0, 0)[0]).toBeDefined();
  });
});
