// The error of the points of a table, against the same points of each shifted table.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import type { DeviceTable } from '../types';
import { readAs } from './currentspan';
import { pointsWithError } from './pointerrors';
import { lengthTable, type LengthTable } from './tablelines';
import { TablePoints, type Asked } from './tablepoints';
import { shifted, shiftsAnywhere } from './tableshift';

const L = 5e-7;
const n = generateDemoDevice({
  vgs: { min: 0, max: 1.8, step: 0.05 },
  vds: { min: 0, max: 1.8, step: 0.2 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const W = n.meta.W!;
const ASKED: readonly Asked[] = [
  ...['vgs', 'vdsat', 'gm', 'gds', 'cgg', 'sth'].map((name) => ({ [name]: 1 })),
  { gm: 1, gmb: 1 },
].map((sum) => ({ of: new Map(Object.entries(sum)) }));

describe.each([
  ['an n-channel table', n, 'n'],
  ['a signed p-channel table', signedMirrorDemo(n), 'p'],
] as const)('the error of the points of %s', (_, table, polarity) => {
  const atLength = (of: DeviceTable): LengthTable =>
    lengthTable(of, L, readAs(polarity, { table: of, L, isChecked: false })!.signs);
  const own = new TablePoints(atLength(table), W);
  const withError = pointsWithError(atLength(table), W);
  const last = own.vsb.length - 1;
  const exact = own.over(ASKED, 0, last);
  const found = withError.over(ASKED, 0, last);
  const drains = own.vds.length;
  /** Each point of a transistor in saturation that the table holds, with its place in a plane. */
  const points = [...own.vsb.keys()].flatMap((body) =>
    Array.from(own.densities, (density, level) =>
      Array.from(own.vds, (vds, drain) => ({ body, density, vds, at: level * drains + drain })),
    )
      .flat()
      .filter(({ vds, at }) => {
        const [vgs, vdsat] = [0, 1].map((q) => exact[q]!.values[body][at]);
        const isHeld = vgs >= own.leastVgs && vgs <= own.mostVgs;
        return isHeld && vds >= Math.max(withError.leastVds, vdsat);
      }),
  );

  it('is there from the first stored V_DS on', () => {
    expect(withError.leastVds).toBeCloseTo(0.2, 9);
    expect(own.leastVds).toBeLessThan(0.2);
  });

  it('covers what the shifts along all axes do together', () => {
    const most = ASKED.map(() => points.map(() => 0));
    for (const along of shiftsAnywhere(table, L)!) {
      const changes = ASKED.map(() => points.map(() => 0));
      for (const shift of along) {
        const other = new TablePoints(atLength(shifted(table, shift)), W);
        const moved = other.over(ASKED, 0, last);
        points.forEach(({ body, density, at }, i) => {
          const level = other.densities.indexOf(density);
          if (level < 0) return;
          const there = level * drains + (at % drains);
          changes.forEach((of, q) => {
            const by = moved[q]!.values[body][there] - exact[q]!.values[body][at];
            of[i] = Math.max(of[i], Math.abs(by));
          });
        });
      }
      changes.forEach((of, q) => of.forEach((by, i) => (most[q][i] += by)));
    }
    expect(points.length).toBeGreaterThan(1000);
    most.forEach((of, q) =>
      of.forEach((by, i) => {
        const { body, at } = points[i];
        const error = found[q]!.marginAt(body, at) - exact[q]!.marginAt(body, at);
        expect(by).toBeLessThanOrEqual(error + 1e-6);
      }),
    );
    // It covers something.
    expect(Math.max(...most[0])).toBeGreaterThan(1e-4);
  });
});
