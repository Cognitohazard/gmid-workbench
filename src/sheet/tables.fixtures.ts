// Parts of a table, for the tests of what lies past its ends. Outside the vitest glob, and not exported from the package.

import { makeGrid, numbersOf } from '../grid';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';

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
