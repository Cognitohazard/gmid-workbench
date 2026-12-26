// A check of what a stretch of a searched value says (stretches.ts), against the circuit calculated at
// random points of random stretches, and a part of a table to try it on. Outside the vitest glob, and not
// exported from the package.

import { makeGrid, numbersOf } from '../grid';
import type { DeviceTable } from '../types';
import type { Pass } from './calculate';
import { NoSpan, type Range, type Span } from './span';
import { columnOf } from '../read';
import { SpanPass } from './stretches';

/** A sequence of numbers from 0 to 1 that is the same in every run. */
function sequence(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const still = (x: number): Span => ({ value: [x, x], slope: [0, 0] });

/** Whether the calculation leaves a transistor out because its current is not above zero. */
const isReversed = (pass: Pass): boolean =>
  [...pass.sized.values()].some(({ report }) => report.error?.includes('id must be > 0'));

/** The quantities `ids` whose value or slope lies outside what a stretch says, in some stretches of the
 *  searched value `name` within `range`. `held` counts the ones that lie inside. Every value of `names`
 *  that is searched too stays where `pass` has it. */
export function outsideSpans(
  pass: Pass,
  names: readonly string[],
  name: string,
  [lo, hi]: Range,
  ids: readonly string[],
): { failed: string[]; held: number } {
  const random = sequence(name.length);
  const failed: string[] = [];
  let held = 0;
  for (let i = 0; i < 4; i++) {
    const width = (hi - lo) * 2 ** -(3 + 6 * random());
    const from = lo + (hi - lo - width) * random();
    const at: Range = [from, from + width];
    const over = new SpanPass(
      pass,
      new Map([
        ...names.map((n): [string, Span] => [n, still(pass.trial[n])]),
        [name, { value: at, slope: [1, 1] }],
      ]),
    );
    const xs = [at[0], from + width * random(), at[1]];
    const passes = xs.map((x) => pass.of.run({ ...pass.trial, [name]: x }, pass));
    for (const id of ids) {
      let span: Span;
      try {
        span = over.quantity(id);
      } catch (e) {
        if (e instanceof NoSpan) continue;
        throw e;
      }
      const cell = pass.of.order.cell.get(id)!;
      const ys = passes.map((p) => p.values[cell]);
      // The calculation reads what a line states where the line states it, and not here.
      if (ys.every((y) => y === undefined) && /[:.](L|vds|vsb)$/.test(id)) continue;
      // A transistor past an end of its table is not calculated, and a stretch still has bounds for it.
      if (over.past && ys.some((y) => y === undefined)) continue;
      // Neither is one whose branch would carry a current the other way.
      if (ys.some((y, k) => y === undefined && isReversed(passes[k]))) continue;
      const where = `${name} ${id} ${at.join('..')}`;
      if (!ys.every((y) => y !== undefined)) {
        failed.push(`${where}: no value`);
        continue;
      }
      const size = Math.max(...ys.map(Math.abs));
      const isIn = (y: number, [low, high]: Range, near: number): boolean =>
        y >= low - near && y <= high + near;
      const isHeld = ys.every((y, k) => {
        if (!isIn(y, span.value, 1e-9 * size)) return false;
        const step = k ? xs[k] - xs[k - 1] : 0;
        if (step < 1e-6) return true;
        const slope = (y - ys[k - 1]) / step;
        // Each of the two values is known within about nine digits.
        return isIn(slope, span.slope, (1e-9 * size) / step + 1e-6 * Math.abs(slope));
      });
      if (isHeld) held++;
      else failed.push(where);
    }
  }
  return { failed, held };
}

/** The part of a table where the voltage `axis` has the magnitudes that `keeps` says. */
export function cutTable(t: DeviceTable, axis: string, keeps: (v: number) => boolean): DeviceTable {
  const { axes, quantities } = t.grid;
  const along = columnOf(t.grid, axis)!;
  const kept = <T extends { filter: Float64Array['filter'] }>(y: T, at: Float64Array) =>
    y.filter((_, i) => keeps(Math.abs(at[i])));
  const cut = axes.map((a) => (a.name === axis ? { ...a, values: kept(a.values, a.values) } : a));
  const columns = [...quantities].map(([q, y]) => [q, kept(numbersOf(y), along)] as const);
  return { ...t, grid: makeGrid(cut, new Map(columns)) };
}
