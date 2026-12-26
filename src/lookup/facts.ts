// What a calculation has to know of all the values of a table. The import finds it for each length by itself
// and keeps it with the table, so a calculation reads only the lengths that it uses. A grid without it is
// read whole at the first question.
//
// Pure; zero DOM.

import { derive } from '../derive';
import { ContentHash } from '../hash';
import {
  gridIn,
  lengthOf,
  makeGrid,
  numbersOf,
  sourceOf,
  strides,
  valueAt,
  type BlockSource,
} from '../grid';
import { columnOf, stepFromZero, storedReads } from '../read';
import type { AnyTable, DeviceTable, Grid, GridFacts, TableHeader } from '../types';

/** The derived quantities that a transistor can be placed by and whose range follows from gm/ID. */
export type Inversion = 'gm_id' | 'vstar';

/** Whether the first point of a vgs sweep carries more current than the last: the end of the sweep
 *  in strong inversion, on a table of either sign. */
export function strongFirst(grid: Grid): boolean {
  const known = sourceOf(grid)?.facts;
  if (known) return known.strongFirst;
  const id = grid.quantities.get('id')!;
  const at = (i: number): number => Math.abs(valueAt(id, i));
  return at(0) > at(lengthOf(id) - 1);
}

/** For each table, the lowest and the highest value of a quantity at each of its lengths, over every
 *  stored voltage. */
const HELD = new WeakMap<DeviceTable, Map<Inversion, readonly (readonly [number, number])[]>>();

export function heldByLength(
  table: DeviceTable,
  key: Inversion,
): readonly (readonly [number, number])[] {
  const facts = sourceOf(table.grid)?.facts;
  if (facts) return facts.held[key];
  let byKey = HELD.get(table);
  if (!byKey) HELD.set(table, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;
  const { axes } = table.grid;
  const at = axes.findIndex((a) => a.name === 'l');
  const lengths = axes[at]?.values.length ?? 1;
  const step = strides(axes.map((a) => a.values.length))[at] ?? 1;
  const held = Array.from({ length: lengths }, (): [number, number] => [Infinity, -Infinity]);
  derive(table, key).forEach((x, i) => {
    if (!Number.isFinite(x)) return;
    const ends = held[Math.floor(i / step) % lengths];
    if (x < ends[0]) ends[0] = x;
    if (x > ends[1]) ends[1] = x;
  });
  byKey.set(key, held);
  return held;
}

const WEAK_ENDS = new WeakMap<Grid, boolean>();

/** Whether each curve of a table still falls as fast as in weak inversion at the end of the sweep of vgs
 *  where the current is smallest: its gm/ID there is at least half of its peak. Where it is not, the current
 *  there can be a leakage current, which does not fall with vgs. */
export function endsInWeakInversion({ grid }: DeviceTable): boolean {
  const known = sourceOf(grid)?.facts;
  if (known) return known.endsWeak.every(Boolean);
  let is = WEAK_ENDS.get(grid);
  if (is === undefined) WEAK_ENDS.set(grid, (is = readWeakEnds(grid)));
  return is;
}

function readWeakEnds(grid: Grid): boolean {
  const [id, gm] = ['id', 'gm'].map((q) => columnOf(grid, q));
  const d = grid.axes.findIndex((a) => a.name === 'vgs');
  if (!id || !gm || d < 0) return false;
  const n = grid.axes[d].values.length;
  const step = strides(grid.shape)[d];
  const weakest = strongFirst(grid) ? n - 1 : 0;
  for (let i = 0; i < id.length; i++) {
    if (Math.floor(i / step) % n) continue;
    const gmId = (k: number): number => gm[i + k * step] / id[i + k * step];
    let peak = -Infinity;
    let isEmpty = true;
    for (let k = 0; k < n; k++) {
      const x = gmId(k);
      if (x > peak && x < Infinity) peak = x;
      if (x === x) isEmpty = false;
    }
    // A curve at V_DS = 0 has no gm/ID.
    if (isEmpty) continue;
    if (!(gmId(weakest) >= peak / 2)) return false;
  }
  return true;
}

/** A hash of the axes of a grid and of every value. Two forms in which a column is stored give the same one. */
export function valuesHash(grid: Grid): string {
  const known = sourceOf(grid)?.facts;
  if (known) return known.valuesHash;
  const hash = new ContentHash();
  const column = (key: string, values: Float64Array): void => {
    hash.text(`${key}:${values.length}`).column(values);
  };
  for (const a of grid.axes) column(a.name, a.values);
  for (const [key, values] of grid.quantities) column(key, numbersOf(values));
  return hash.toString();
}

/** The number of the rules that give the facts. A build whose rules give another fact for some table raises it
 *  (facts.test.ts), so that no calculation reads a fact of an earlier build. */
const VERSION = 1;
export const hasCurrentFacts = ({ facts }: { facts: Pick<GridFacts, 'version'> }): boolean =>
  facts.version === VERSION;

/** Stands for the facts of a table until they are found again (hasCurrentFacts). */
export const NO_FACTS: Omit<GridFacts, 'valuesHash'> = {
  version: 0,
  storedReads: [],
  gdsFits: [],
  endsWeak: [],
  held: { gm_id: [], vstar: [] },
  strongFirst: false,
};

/** The facts of a table, from all its values. */
export function factsOf(table: DeviceTable): GridFacts {
  const { grid } = table;
  const known = sourceOf(grid)?.facts;
  if (known) return known;
  const byLength = lengthsOf(table);
  return {
    version: VERSION,
    storedReads: byLength.map((t) => storedReads(t.grid)),
    gdsFits: byLength.map((t) => stepFromZero(t.grid) !== undefined),
    endsWeak: byLength.map(endsInWeakInversion),
    held: {
      gm_id: byLength.map((t) => heldByLength(t, 'gm_id')[0]),
      vstar: byLength.map((t) => heldByLength(t, 'vstar')[0]),
    },
    strongFirst: strongFirst(grid),
    valuesHash: valuesHash(grid),
  };
}

/** What `t` says of itself, without its values. */
export function headerOf(t: AnyTable): TableHeader {
  if (t.facts) return t;
  const { axes, shape, quantities } = t.grid;
  const block = sourceOf(t.grid)?.block;
  return {
    ...t,
    grid: { axes, shape, quantities: new Set(quantities.keys()) },
    facts: factsOf(t),
    ...(block ? { parts: { starts: block.starts, sums: block.sums } } : {}),
  };
}

/** The table that says `header` of itself, with the values that `source` reads. */
export function tableIn(
  { facts, parts, ...header }: TableHeader,
  source: BlockSource,
): DeviceTable {
  if (!parts) throw new Error(`The values of ${header.id.device} are in no block.`);
  const { axes, quantities } = header.grid;
  return {
    ...header,
    grid: gridIn(axes, quantities.keys(), { block: { ...parts, ...source }, facts }),
  };
}

/** A table for each length of a table, with the values at that length. */
function lengthsOf(table: DeviceTable): DeviceTable[] {
  const [first, ...others] = table.grid.axes;
  if (first?.name !== 'l' || !others.length) return [table];
  const size = others.reduce((n, a) => n * a.values.length, 1);
  return Array.from(first.values, (L, k) => ({
    ...table,
    grid: makeGrid(
      [{ name: 'l', values: Float64Array.of(L) }, ...others],
      new Map(
        [...table.grid.quantities].map(([key, column]) => [
          key,
          numbersOf(column, k * size, (k + 1) * size),
        ]),
      ),
    ),
  }));
}
