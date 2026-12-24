// Which way the current of a transistor moves along each of its voltages, over a part of its table that
// is far wider than one operating point. Pure and DOM-free.
//
// The check is about the interpolated table the engine reads, not about silicon between the stored
// points. The engine reads straight lines between the points of a finer table, which holds every stored
// point and extra points between them (see read/). A statement about such a read is decided exactly at
// those points, so the check visits each of them in the range it covers, and a node here is any one of
// them. Two values that differ by no more than the rounding of an extra point (LEVEL) count as level,
// never as a change of direction. "Not shown" carries one reason with the device, the axis, the place in
// the table and the values; it is never evidence that the current is not monotonic.

import type { DeviceTable, Grid } from '../types';
import { strides } from '../grid';
import { diodeGrid, fineGrid, sliceGrid } from '../read';
import { BIAS_AXES } from './types';

// --- results -------------------------------------------------------------------------------------

/** A place in a table: a coordinate for each axis named. */
export type Place = Readonly<Record<string, number>>;

/** How the current moves along one axis. `strict` means that it is never level. */
export interface Way {
  readonly way: 'rising' | 'falling' | 'constant';
  readonly strict: boolean;
}

/** What one table check compared, for the statement that cites it. */
export interface TableCheckRecord {
  readonly device: string;
  /** The range of each axis that moves. */
  readonly moving: Readonly<Record<string, readonly [number, number]>>;
  /** Points of the read that the check compared, along each axis of the box. */
  readonly nodes: Readonly<Record<string, number>>;
  /** Pairs of node values compared. */
  readonly pairs: number;
}

/** Why a table can't be read as a check needs it. */
export type TableReason =
  /** The range asked for on `axis` is not inside what the table holds. */
  | {
      readonly kind: 'table-reach';
      readonly device: string;
      readonly axis: string;
      readonly asked: readonly [number, number];
      readonly held: readonly [number, number];
    }
  /** The table has no axis of this name, or one more than the check reads. */
  | { readonly kind: 'table-shape'; readonly device: string; readonly axis: string }
  /** The drain current is not positive at a point that is read. */
  | { readonly kind: 'table-id-not-positive'; readonly device: string };

/** Why the way of a current was not shown. */
export type CurrentReason =
  | TableReason
  /** The current both rises and falls between neighbouring nodes along `axis`. `example` is one
   *  pair moving the less common way. */
  | {
      readonly kind: 'table-mixed';
      readonly device: string;
      readonly axis: string;
      readonly rising: number;
      readonly falling: number;
      readonly example: {
        readonly from: number;
        readonly to: number;
        readonly at: Place;
        readonly values: readonly [number, number];
      };
    };

interface NotShown {
  readonly shown: false;
  readonly reason: CurrentReason;
}
const notShown = (reason: CurrentReason): NotShown => ({ shown: false, reason });

// --- reading the table in the engine's order ------------------------------------------------------

/** The live axis `name` of `g` (more than one node), if it has one. */
const liveAxis = (g: Grid, name: string) =>
  g.axes.find((a) => a.name === name && a.values.length > 1);

const ends = (v: ArrayLike<number>): [number, number] => [v[0], v[v.length - 1]];

/** Whether [lo, hi] lies inside the stored values `v`, exactly. */
const inside = (v: ArrayLike<number>, lo: number, hi: number): boolean =>
  lo >= v[0] && hi <= v[v.length - 1];

/** The table as the engine reads a device at length L, folded on the diode diagonal for a
 *  diode-connected device, with every point of its axes. */
function prepared(device: string, table: DeviceTable, L: number, diode: boolean): Grid | NotShown {
  const l = table.grid.axes.find((a) => a.name === 'l');
  if (!l) return notShown({ kind: 'table-shape', device, axis: 'l' });
  if (!inside(l.values, L, L))
    return notShown({
      kind: 'table-reach',
      device,
      axis: 'l',
      asked: [L, L],
      held: ends(l.values),
    });
  const grid = diode ? diodeGrid(table.grid).grid : table.grid;
  return fineGrid(grid);
}

/** The table at length `L` and at `point`, with every point of the axes that remain: vgs, and any
 *  axis left out of `point`. An axis named in `within` keeps the points that cover its range. */
const sliceAt = (
  grid: Grid,
  L: number,
  point: Place,
  within?: Readonly<Record<string, readonly [number, number]>>,
): Grid => fineGrid(sliceGrid(grid, { ...point, l: L }), within);

/** The relative difference below which two values are level: a few roundings of an extra point,
 *  which is an exponential of a sum. */
const LEVEL = 1e-12;

/** The way from `a` to `b`: 1 up, -1 down, 0 level. */
const stepWay = (a: number, b: number): number =>
  Math.abs(b - a) <= LEVEL * Math.max(Math.abs(a), Math.abs(b)) ? 0 : Math.sign(b - a);

/** The first live axis of `g` other than vgs and those in `allowed`. */
const extraAxis = (g: Grid, allowed: readonly string[]): string | undefined =>
  g.axes.find((a) => a.values.length > 1 && a.name !== 'vgs' && !allowed.includes(a.name))?.name;

/** The indices of the points of `v` that cover [lo, hi]: the last node at or below lo to
 *  the first node at or above hi. Assumes [lo, hi] is inside. */
function cover(v: ArrayLike<number>, lo: number, hi: number): [number, number] {
  let i0 = 0;
  while (i0 + 1 < v.length && v[i0 + 1] <= lo) i0++;
  let i1 = v.length - 1;
  while (i1 - 1 >= 0 && v[i1 - 1] >= hi) i1--;
  return [i0, Math.max(i0, i1)];
}

interface IdBox {
  readonly device: string;
  readonly table: DeviceTable;
  readonly L: number;
  readonly diode: boolean;
  /** Each bias axis the device is sized at: its range (equal ends where it does not move). */
  readonly bias: Readonly<Record<string, readonly [number, number]>>;
}

/** The way the stored id column moves along each voltage that moves. */
export type IdWays =
  | {
      readonly shown: true;
      readonly ways: Readonly<Record<string, Way>>;
      readonly checks: readonly TableCheckRecord[];
    }
  | NotShown;

/** The id column over the box: fixed bias axes sliced, the length interpolated; what remains is
 *  the moving axes and vgs, each cut to the points that cover its range (vgs whole without one). */
function idBox(
  inp: IdBox,
  vgs?: readonly [number, number],
):
  | {
      /** The table as prepared() reads it, before any bias axis is sliced. */
      prepared: Grid;
      grid: Grid;
      moving: string[];
      range: Record<string, [number, number]>;
      vgs: Float64Array;
      id: Float64Array;
    }
  | NotShown {
  const { device, L } = inp;
  const prep = prepared(device, inp.table, L, inp.diode);
  if ('shown' in prep) return prep;
  const fixed: Record<string, number> = {};
  const moving: string[] = [];
  const range: Record<string, [number, number]> = {};
  for (const [axis, r] of Object.entries(inp.bias)) {
    if (inp.diode && axis === 'vds') continue;
    if (!BIAS_AXES.includes(axis)) return notShown({ kind: 'table-shape', device, axis });
    const lo = Math.min(r[0], r[1]);
    const hi = Math.max(r[0], r[1]);
    const live = liveAxis(prep, axis);
    if (!live) {
      if (hi > lo)
        return notShown({
          kind: 'table-reach',
          device,
          axis,
          asked: [lo, hi],
          held: ends(prep.axes.find((a) => a.name === axis)?.values ?? [NaN]),
        });
      continue;
    }
    if (!inside(live.values, lo, hi))
      return notShown({
        kind: 'table-reach',
        device,
        axis,
        asked: [lo, hi],
        held: ends(live.values),
      });
    if (hi > lo) {
      moving.push(axis);
      range[axis] = [lo, hi];
    } else fixed[axis] = lo;
  }
  const grid = sliceAt(prep, L, fixed, { ...range, ...(vgs ? { vgs } : {}) });
  const extra = extraAxis(grid, moving);
  if (extra) return notShown({ kind: 'table-shape', device, axis: extra });
  const id = grid.quantities.get('id');
  const vgsAxis = grid.axes.find((a) => a.name === 'vgs');
  if (!id || !vgsAxis) return notShown({ kind: 'table-shape', device, axis: id ? 'vgs' : 'id' });
  return { prepared: prep, grid, moving, range, vgs: vgsAxis.values, id };
}

/** Every multi-index of `g` inside the per-axis index ranges `box` (axes absent from it sit at
 *  index 0), with its flat offset. One record is filled again for each cell, so a caller copies
 *  what it keeps. */
function* cells(
  g: Grid,
  box: Readonly<Record<string, readonly [number, number]>>,
): Generator<{ idx: number[]; at: number }> {
  const step = strides(g.shape);
  const lo = g.axes.map((a) => box[a.name]?.[0] ?? 0);
  const hi = g.axes.map((a) => box[a.name]?.[1] ?? 0);
  const idx = [...lo];
  const cell = { idx, at: idx.reduce((s, v, d) => s + v * step[d], 0) };
  for (;;) {
    yield cell;
    // Advance like an odometer: the last axis fastest, each wrapping back to its low index.
    let d = idx.length - 1;
    while (d >= 0 && idx[d] === hi[d]) {
      cell.at -= (hi[d] - lo[d]) * step[d];
      idx[d] = lo[d];
      d--;
    }
    if (d < 0) return;
    idx[d]++;
    cell.at += step[d];
  }
}

/** The place a multi-index stands for. */
const placeOf = (g: Grid, idx: readonly number[]): Place =>
  Object.fromEntries(g.axes.map((a, d) => [a.name, a.values[idx[d]]]));

/**
 * The way id moves between neighbouring nodes along `axis`, over every cell of `box`; mixed
 * where it both rises and falls, with an example of the less common way.
 */
function wayAlong(
  device: string,
  g: Grid,
  id: Float64Array,
  axis: string,
  box: Readonly<Record<string, readonly [number, number]>>,
): { way: Way; pairs: number } | NotShown {
  const d = g.axes.findIndex((a) => a.name === axis);
  const step = strides(g.shape)[d];
  const values = g.axes[d].values;
  let rising = 0;
  let falling = 0;
  let level = 0;
  let firstRise: [number[], number, number] | undefined;
  let firstFall: [number[], number, number] | undefined;
  for (const { idx, at } of cells(g, box)) {
    if (idx[d] === box[axis][1]) continue;
    const a = id[at];
    const b = id[at + step];
    if (a === 0 && b === 0) continue;
    const move = stepWay(a, b);
    if (move > 0) {
      rising++;
      firstRise ??= [[...idx], a, b];
    } else if (move < 0) {
      falling++;
      firstFall ??= [[...idx], a, b];
    } else level++;
  }
  if (rising > 0 && falling > 0) {
    const [idx, a, b] = (falling <= rising ? firstFall : firstRise)!;
    const at = { ...placeOf(g, idx) };
    delete (at as Record<string, number>)[axis];
    return notShown({
      kind: 'table-mixed',
      device,
      axis,
      rising,
      falling,
      example: { from: values[idx[d]], to: values[idx[d] + 1], at, values: [a, b] },
    });
  }
  const way = rising > 0 ? 'rising' : falling > 0 ? 'falling' : 'constant';
  const strict = way !== 'constant' && level === 0;
  return { way: { way, strict }, pairs: rising + falling + level };
}

/** The node-index box covering each moving axis's range. */
function coverBox(g: Grid, range: Readonly<Record<string, readonly [number, number]>>) {
  const box: Record<string, [number, number]> = {};
  for (const [axis, [lo, hi]] of Object.entries(range))
    box[axis] = cover(g.axes.find((a) => a.name === axis)!.values, lo, hi);
  return box;
}

/** The diode diagonal vds = vgs across [lo, hi] of vgs must stay inside the stored vds. */
function diagonalReach(inp: IdForward, lo: number, hi: number): NotShown | undefined {
  if (!inp.diode) return undefined;
  const vds = liveAxis(inp.table.grid, 'vds');
  return vds && !inside(vds.values, lo, hi)
    ? notShown({
        kind: 'table-reach',
        device: inp.device,
        axis: 'vds',
        asked: [lo, hi],
        held: ends(vds.values),
      })
    : undefined;
}

export interface IdForward extends IdBox {
  /** The gate voltage's range (equal ends where it does not move). */
  readonly vgs: readonly [number, number];
  /** Lets id be 0 where vds is 0. A transistor carries no current there, so two points that both hold
   *  0 are not compared along the other axes. Without it, such a point is refused as any other one
   *  where id is not positive. */
  readonly offAtZeroVds?: boolean;
}

/**
 * Which way the stored id column moves along each moving coordinate (vgs and the moving bias
 * axes) across the box a device reads at a given gate voltage. id runs straight
 * between neighbouring points of the read along every axis, so the order of those points decides it: shown
 * along an axis where every pair of neighbouring nodes in the box moves the same way. id must be
 * positive at every node of the box.
 */
export function idAcrossBox(inp: IdForward): IdWays {
  const vlo = Math.min(inp.vgs[0], inp.vgs[1]);
  const vhi = Math.max(inp.vgs[0], inp.vgs[1]);
  const b = idBox(inp, [vlo, vhi]);
  if ('shown' in b) return b;
  const swept = b.prepared.axes.find((a) => a.name === 'vgs')!.values;
  if (!inside(swept, vlo, vhi))
    return notShown({
      kind: 'table-reach',
      device: inp.device,
      axis: 'vgs',
      asked: [vlo, vhi],
      held: ends(swept),
    });
  const range: Record<string, [number, number]> = { ...b.range, vgs: [vlo, vhi] };
  const box = coverBox(b.grid, range);
  const vbox = box.vgs;
  const reach = diagonalReach(inp, b.vgs[vbox[0]], b.vgs[vbox[1]]);
  if (reach) return reach;
  const dVds = inp.offAtZeroVds ? b.grid.axes.findIndex((a) => a.name === 'vds') : -1;
  const off = (idx: readonly number[], id: number): boolean =>
    dVds >= 0 && id === 0 && b.grid.axes[dVds].values[idx[dVds]] === 0;
  for (const { idx, at } of cells(b.grid, box))
    if (!(b.id[at] > 0) && !off(idx, b.id[at]))
      return notShown({
        kind: 'table-id-not-positive',
        device: inp.device,
      });
  const moving = vhi > vlo ? [...b.moving, 'vgs'] : b.moving;
  const ways: Record<string, Way> = {};
  let pairs = 0;
  for (const axis of moving) {
    const w = wayAlong(inp.device, b.grid, b.id, axis, box);
    if ('shown' in w) return w;
    ways[axis] = w.way;
    pairs += w.pairs;
  }
  return { shown: true, ways, checks: [record(inp.device, range, moving, box, pairs)] };
}

function record(
  device: string,
  range: Readonly<Record<string, readonly [number, number]>>,
  moving: readonly string[],
  box: Readonly<Record<string, readonly [number, number]>>,
  pairs: number,
): TableCheckRecord {
  return {
    device,
    moving: Object.fromEntries(moving.map((a) => [a, range[a]])),
    nodes: Object.fromEntries(Object.entries(box).map(([a, [i0, i1]]) => [a, i1 - i0 + 1])),
    pairs,
  };
}
