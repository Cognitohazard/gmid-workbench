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
});
