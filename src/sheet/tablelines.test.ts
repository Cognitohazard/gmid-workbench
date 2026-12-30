// The limits of what a table gives over ranges of the three voltages, against the lookup at points inside them.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { lookup } from '../lookup';
import type { DeviceTable } from '../types';
import { readAs } from './currentspan';
import { numbersFrom } from './file/file.fixtures';
import { lengthTable, sloping } from './tablelines';

const L = 5e-7;
const n = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});
const TABLES: readonly (readonly [string, DeviceTable, 'n' | 'p'])[] = [
  ['an n-channel table', n, 'n'],
  ['a signed p-channel table', signedMirrorDemo(n), 'p'],
  ['a table with weak inversion', generateEkvDevice(), 'n'],
];
/** The quantities that the conditions read, with the columns of the lookup that give each. */
const READ: Readonly<Record<string, readonly [string, string?]>> = {
  id: ['id'],
  gds: ['gds'],
  'gm/id': ['gm', 'id'],
  'gm:id': ['gm', 'id'],
};

describe('the limits of a table over ranges of its voltages', () => {
  it.each(TABLES)('hold at each point in them, for %s', (_, table, polarity) => {
    const { signs } = readAs(polarity, { table, L, isChecked: false })!;
    const of = lengthTable(table, L, signs);
    const next = numbersFrom(3);
    const ends = of.axes.map(({ values }) => [values[0], values[values.length - 1]]);
    const [out, narrow] = [sloping(), sloping()];
    let read = 0;
    for (let k = 0; k < 600; k++) {
      const width = 4 ** (-5 * next());
      const v = Float64Array.from(
        ends.flatMap(([lo, hi]) => {
          const x = lo + (hi - lo) * (1 - width) * next();
          return [x, x + (hi - lo) * width * next()];
        }),
      );
      const [vds, vsb, vgs] = [0, 1, 2].map((a) => v[2 * a] + (v[2 * a + 1] - v[2 * a]) * next());
      // `gm/id` is the ratio of the lookup only at the points of V_GS.
      const point = of.axes[2].values.find((x) => x >= v[4] && x <= v[5]);
      for (const [name, [over, under]] of Object.entries(READ)) {
        const gate = name === 'gm/id' ? point : vgs;
        if (!table.grid.quantities.has(over) || gate === undefined) continue;
        const bias = { l: L, vds: signs.m * vds, vsb: signs.k * vsb, vgs: signs.m * gate };
        const { values } = lookup(table, bias, under ? [over, under] : [over]);
        const x = under ? values[over] / values[under] : values[over];
        of.limits(name, v, out);
        if (!Number.isFinite(x) || out[0] > out[1]) continue;
        read++;
        const near = 1e-9 * Math.abs(x);
        expect(out[0], `${name} at ${bias.vgs}`).toBeLessThanOrEqual(x + near);
        expect(out[1], `${name} at ${bias.vgs}`).toBeGreaterThanOrEqual(x - near);
        // The same limits come with the slopes, where a range is narrow enough to have them.
        if (of.over(name, v, narrow)) {
          expect(narrow[0]).toBeCloseTo(out[0], 12);
          expect(narrow[1]).toBeCloseTo(out[1], 9);
        }
      }
    }
    expect(read).toBeGreaterThan(1000);
  });

  it.each(TABLES)('take in the error at each point in them, for %s', (_, table, polarity) => {
    const { signs } = readAs(polarity, { table, L, isChecked: false })!;
    const of = lengthTable(table, L, signs);
    const next = numbersFrom(7);
    let read = 0;
    for (let k = 0; k < 600; k++) {
      const width = 4 ** (-5 * next());
      // A third of the ranges start at a V_DS of zero.
      const v = Float64Array.from(
        of.axes.flatMap(({ values }, a) => {
          const [lo, hi] = [values[0], values[values.length - 1]];
          const x = a === 0 && k % 3 === 0 ? lo : lo + (hi - lo) * (1 - width) * next();
          return [x, x + (hi - lo) * width];
        }),
      );
      const at = [0, 1, 2].flatMap((a) => {
        const x = v[2 * a] + (v[2 * a + 1] - v[2 * a]) * next();
        return [x, x];
      });
      for (const name of Object.keys(READ)) {
        const over = of.errorOver(name, v);
        if (over === undefined) continue;
        read++;
        expect(over).toBeGreaterThanOrEqual(
          of.errorOver(name, Float64Array.from(at))! * (1 - 1e-9),
        );
      }
    }
    expect(read).toBeGreaterThan(300);
  });

  it.each(TABLES)('hold gm/ID down to a V_DS of zero, for %s', (_, table, polarity) => {
    // gm and the current are both zero there, and their quotient has a limit.
    const { signs } = readAs(polarity, { table, L, isChecked: false })!;
    const of = lengthTable(table, L, signs);
    const gate = of.axes[2].values.find((x) => x >= 0.7)!;
    const [out, narrow] = [sloping(), sloping()];
    const ratioAt = (vds: number): number => {
      const bias = { l: L, vds: signs.m * vds, vsb: 0, vgs: signs.m * gate };
      const { gm, id } = lookup(table, bias, ['gm', 'id']).values;
      return gm / id;
    };
    for (const most of [0.01, 0.1]) {
      const v = Float64Array.of(0, most, 0, 0, gate, gate);
      of.limits('gm/id', v, out);
      for (const part of [1e-3, 0.1, 0.5, 1]) {
        expect(out[0]).toBeLessThanOrEqual(ratioAt(part * most) * (1 + 1e-9));
        expect(out[1]).toBeGreaterThanOrEqual(ratioAt(part * most) * (1 - 1e-9));
      }
      expect(out[1] / out[0]).toBeLessThan(1.5);
      if (of.over('gm/id', v, narrow)) expect(narrow[1]).toBeCloseTo(out[1], 9);
    }
  });

  it.each(TABLES)(
    'hold as straight lines at each corner of a narrow range, for %s',
    (_, table, polarity) => {
      const { signs } = readAs(polarity, { table, L, isChecked: false })!;
      const of = lengthTable(table, L, signs);
      const next = numbersFrom(5);
      const [line, middle, point] = [sloping(), sloping(), sloping()];
      let read = 0;
      for (let k = 0; k < 1500; k++) {
        // Half of the ranges end at a stored point, and some voltages have one value.
        const v = Float64Array.from(
          of.axes.flatMap(({ values }) => {
            const [lo, hi] = [values[0], values[values.length - 1]];
            const width = next() < 0.4 ? 0 : 0.05 * 4 ** (-6 * next());
            const stored = values[Math.floor(next() * values.length)];
            const x = next() < 0.5 ? lo + (hi - lo) * next() : stored - (next() < 0.5 ? width : 0);
            const from = Math.min(Math.max(x, lo), hi - width);
            return [from, from + width];
          }),
        );
        const middles = [0, 2, 4].map((a) => (v[a] + v[a + 1]) / 2);
        for (const name of Object.keys(READ)) {
          const { quantities } = table.grid;
          if (!quantities.has(READ[name][0]) || !of.over(name, v, line)) continue;
          of.limits(name, Float64Array.from(middles.flatMap((x) => [x, x])), middle);
          for (let corner = 0; corner < 8; corner++) {
            const at = [0, 1, 2].map((a) => v[2 * a + ((corner >> a) & 1)]);
            of.limits(name, Float64Array.from(at.flatMap((x) => [x, x])), point);
            let [low, high] = [middle[0], middle[1]];
            at.forEach((x, a) => {
              const ends = [line[2 * a + 2], line[2 * a + 3]].map(
                (slope) => slope * (x - middles[a]),
              );
              low += Math.min(...ends);
              high += Math.max(...ends);
            });
            const near = 1e-11 * Math.max(Math.abs(point[0]), Math.abs(middle[0]));
            expect(low, `${name} over ${v.join()}`).toBeLessThanOrEqual(point[1] + near);
            expect(high, `${name} over ${v.join()}`).toBeGreaterThanOrEqual(point[0] - near);
            read++;
          }
        }
      }
      expect(read).toBeGreaterThan(20_000);
    },
  );
});
