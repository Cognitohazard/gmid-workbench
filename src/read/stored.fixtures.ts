// Tables with fewer stored points, for the tests.

import type { DeviceTable } from '../types';
import { makeGrid } from '../grid';
import { columnOf } from './index';

/** A table with only these stored points of one axis. */
export function storedAt(table: DeviceTable, axis: string, kept: readonly number[]): DeviceTable {
  const { axes, shape, quantities } = table.grid;
  const k = axes.findIndex(({ name }) => name === axis);
  const stride = shape.slice(k + 1).reduce((a, b) => a * b, 1);
  const isKept = [...axes[k].values].map((v) => kept.some((x) => Math.abs(v - x) < 1e-9));
  const some = (_: number, i: number): boolean => isKept[Math.floor(i / stride) % shape[k]];
  const grid = makeGrid(
    axes.map((a, i) => (i === k ? { ...a, values: a.values.filter((_, v) => isKept[v]) } : a)),
    new Map([...quantities.keys()].map((name) => [name, columnOf(table.grid, name)!.filter(some)])),
  );
  return { ...table, grid };
}
