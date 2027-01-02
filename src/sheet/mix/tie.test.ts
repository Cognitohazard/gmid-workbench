// The lines between two transistors of one table, against pairs of its operating points.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import { lookup } from '../../lookup';
import { numbersFrom } from '../file/file.fixtures';
import { readAs } from '../currentspan';
import type { Range } from '../span';
import { lengthTable } from '../tablelines';
import { tablePoints } from '../tablepoints';
import { Lines, type Line } from './lines';
import { tie } from './tie';
import { Mix } from './transistor';

const L = 5e-7;
const table = generateDemoDevice({
  vgs: { min: 0, max: 1.8, step: 0.02 },
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const W = table.meta.W!;
const points = tablePoints(
  lengthTable(table, L, readAs('n', { table, L, isChecked: false })!.signs),
  W,
);

/** An operating point of the table. */
interface Real {
  readonly volts: readonly [vds: number, vsb: number, vgs: number];
  readonly density: number;
  readonly isSated: boolean;
  /** Whether its gate is at its drain. */
  readonly isDiode?: boolean;
}

describe('two transistors of one table', () => {
  const next = numbersFrom(11);
  const near = (x: number, by: number, least: number, most: number): number =>
    Math.min(Math.max(x + (2 * next() - 1) * by, least), most);
  const realAt = (vds: number, vsb: number, vgs: number): Real => {
    const { values } = lookup(table, { l: L, vds, vsb, vgs }, ['id', 'vdsat']);
    return {
      volts: [vds, vsb, vgs],
      density: Math.log(values.id / W),
      isSated: vds >= values.vdsat,
    };
  };

  /** The lines between two operating points, each in ranges around it. What both have alike is one line for both. */
  function offsOf(both: readonly Real[], areAlike: readonly boolean[]): number[] {
    const lines = new Lines();
    const numbers = new Map<number, number>();
    const valueOf = (line: Line): number =>
      [...line.of].reduce((sum, [value, times]) => sum + times * numbers.get(value)!, line.k);
    const width = 0.3 * next() + 1e-3;
    const around = (x: number): Range => [x - width * next(), x + width * next()];
    const most = [1.8, 0.9, 1.8];
    const lineOf = (x: number, i: number): Line => {
      const [low, high] = around(x);
      const line = lines.value([
        i < 2 ? Math.max(low, i ? 0 : 0.01) : low,
        Math.min(high, most[i]),
      ]);
      numbers.set([...line.of.keys()][0], x);
      return line;
    };
    let first: readonly Line[] = [];
    const [a, b] = both.map(({ volts, density, isSated, isDiode }) => {
      const own = volts.map((x, i) => (areAlike[i] ? first[i] : undefined) ?? lineOf(x, i));
      if (isDiode) own[0] = own[2];
      first = own;
      const mix = new Mix(lines, points, {
        volts: own as [Line, Line, Line],
        density: around(density),
        region: isSated ? 'saturation' : undefined,
      });
      numbers.set([...mix.density.of.keys()][0], density);
      return mix;
    });
    const before = lines.rows.length;
    tie(lines, a, b);
    return lines.rows.slice(before).map(({ line }) => valueOf(line));
  }

  it('have lines that every two operating points keep', () => {
    let [count, closest] = [0, Infinity];
    for (let k = 0; k < 400; k++) {
      // The two are near each other in every second pair, as the two sides of a mirror are.
      const apart = k % 2 ? 0.05 : 0.5;
      const volts = [0.02 + 1.7 * next(), 0.8 * next(), 0.3 + 1.2 * next()] as const;
      const both = [0, 1].map(() =>
        realAt(
          near(volts[0], apart, 0.02, 1.75),
          near(volts[1], apart, 0, 0.9),
          near(volts[2], apart, 0.2, 1.7),
        ),
      );
      for (const off of offsOf(both, [false, false, false])) {
        count++;
        expect(off, JSON.stringify(both)).toBeLessThan(1e-9);
        closest = Math.min(closest, -off);
      }
    }
    // Most pairs have lines, and some of them are close to the points.
    expect(count).toBeGreaterThan(600);
    expect(closest).toBeLessThan(0.02);
  });

  it('have them too where one is a diode that gives the other its gate voltage', () => {
    let [count, closest] = [0, Infinity];
    for (let k = 0; k < 200; k++) {
      const [vgs, vsb] = [0.2 + 1.4 * next(), 0.8 * next()];
      const diode = { ...realAt(vgs, vsb, vgs), isSated: false, isDiode: true };
      const both = [diode, realAt(0.02 + 1.7 * next(), vsb, vgs)];
      for (const off of offsOf(both, [false, true, true])) {
        count++;
        expect(off, JSON.stringify(both)).toBeLessThan(1e-9);
        closest = Math.min(closest, -off);
      }
    }
    expect(count).toBe(800);
    expect(closest).toBeLessThan(0.05);
  });
});
