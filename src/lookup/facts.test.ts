// What the import finds of each length of a table, against the answers from all its values.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { blockOf, gridIn } from '../grid';
import { columnOf, stepFromZero, storedReads } from '../read';
import type { DeviceTable } from '../types';
import { beyondHeld, endsInWeakInversion, factsOf, gmIdHeld, strongFirst } from '.';

const plain = generateEkvDevice({
  lengths: [2e-7, 5e-7, 1e-6],
  vds: { min: 0, max: 0.8, step: 0.2 },
  vsb: { min: 0, max: 0.3, step: 0.3 },
});
const POINTS = plain.grid.shape.reduce((n, k) => n * k, 1);

/** `plain` with one column changed at the points of its middle length. */
const changed = (name: string, by: (v: number, at: number) => number): DeviceTable =>
  withColumns(plain, {
    [name]: columnOf(plain.grid, name)!.map((v, i) =>
      Math.floor((3 * i) / POINTS) === 1 ? by(v, i) : v,
    ),
  });

/** The same table read from a block, with what the import finds. */
const opened = (t: DeviceTable): DeviceTable => {
  const { axes, quantities } = t.grid;
  const source = { block: blockOf(axes, quantities.values()), facts: factsOf(t) };
  return { ...t, grid: gridIn(axes, quantities.keys(), source) };
};

const answersOf = (t: DeviceTable) => ({
  step: stepFromZero(t.grid),
  reads: storedReads(t.grid),
  endsWeak: endsInWeakInversion(t),
  gmId: gmIdHeld(t),
  beyond: [2e-7, 5e-7, 7e-7].map((L) => beyondHeld(t, 'vstar', L, 100)),
  strongFirst: strongFirst(t.grid),
});

const TABLES: Record<string, DeviceTable> = {
  plain,
  'signed p-channel': signedMirrorDemo(plain),
  'a gds that does not fit the current': changed('gds', (v) => 5 * v),
  'a leakage current': changed('id', (v) => v + 1e-7),
  'points without gm': changed('gm', (v, i) => (i % 7 ? v : 0)),
};

describe('the facts of a table', () => {
  it.each(Object.entries(TABLES))('give the answers of all its values: %s', (_, table) => {
    expect(answersOf(opened(table))).toEqual(answersOf(table));
  });

  it('are those of the length that differs', () => {
    const facts = (name: string) => factsOf(TABLES[name]);
    expect(facts('plain')).toMatchObject({ gdsFits: [true, true, true] });
    expect(facts('a gds that does not fit the current').gdsFits).toEqual([true, false, true]);
    expect(facts('a leakage current').endsWeak).toEqual([true, false, true]);
    expect(facts('points without gm').storedReads.map((r) => r.length > 0)).toEqual([
      ...[false, true, false],
    ]);
  });

  it('do not go over to a copy with another column', () => {
    const table = opened(plain);
    const { grid } = withColumns(table, { gds: columnOf(plain.grid, 'gds')!.map((v) => 5 * v) });
    expect(stepFromZero(table.grid)).toBe(0.2);
    expect(stepFromZero(grid)).toBeUndefined();
    expect(stepFromZero({ ...table.grid, quantities: grid.quantities })).toBeUndefined();
  });
});
