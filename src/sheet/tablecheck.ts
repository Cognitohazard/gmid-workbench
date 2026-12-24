// Which way a device quantity moves as one unknown rises, read from the device's table: the checks
// that the interpolated table only rises or only falls along the axes the unknown moves, and the
// rules that turn them into the direction of a gate voltage, a width or a current. Pure and
// DOM-free.
//
// Each check is about the interpolated table the engine reads, not about silicon between the
// stored points. The engine reads straight lines between the points of a finer table, which holds
// every stored point and extra points between them (see read/). A statement about such a read is
// decided exactly at those points, so a check visits each of them in the range it covers, and a
// node here is any one of them. Two values that differ by no more than the rounding of an extra
// point (LEVEL) count as level, never as a change of direction. "Not shown" carries one reason with
// the device, the axis, the place in the table and the values; it is never evidence that the
// quantity is not monotonic.

import type { DeviceTable, Grid } from '../types';
import { strides } from '../grid';
import { diodeGrid, dropBesideGaps, fineGrid, sliceGrid } from '../read';
import { derivedForm, evalColumn, metaScalars } from '../derive';
import { BIAS_AXES } from './types';
import {
  commonWay,
  reversed,
  shownWay,
  type Direction,
  type NotShown,
  type Shown,
} from './direction';

// --- results -------------------------------------------------------------------------------------

/** A place in a table: a coordinate for each axis named. */
export type Place = Readonly<Record<string, number>>;

/** What one table check compared, for the statement that cites it. */
export interface TableCheckRecord {
  readonly check: 'gm/ID along one bias axis' | 'stored id';
  readonly device: string;
  /** The quantity whose direction the check established. */
  readonly quantity: 'vgs' | 'id';
  /** The range of each axis that moves. */
  readonly moving: Readonly<Record<string, readonly [number, number]>>;
  /** Points of the read that the check compared, along each axis of the box. */
  readonly nodes: Readonly<Record<string, number>>;
  /** Pairs of node values compared. */
  readonly pairs: number;
}

/** Why a device quantity's direction was not shown. */
export type TableReason =
  /** The gate voltage at a fixed gm/ID reads the unknown through more than one bias axis. */
  | {
      readonly kind: 'two-axes';
      readonly device: string;
      readonly quantity: string;
      readonly axes: readonly string[];
    }
  /** No rule covers this quantity, sized this way, with these inputs moving. */
  | {
      readonly kind: 'no-rule';
      readonly device: string;
      readonly quantity: string;
      /** The pair of givens the device is sized from, or `other` for a pair no rule covers. */
      readonly sizedFrom: SizedFrom | 'other';
      readonly moving: readonly string[];
    }
  /** Two inputs push the quantity opposite ways. */
  | {
      readonly kind: 'opposed-inputs';
      readonly device: string;
      readonly quantity: string;
      readonly parts: readonly [
        { readonly input: string; readonly way: Shown['way'] },
        { readonly input: string; readonly way: Shown['way'] },
      ];
    }
  /** An input has no finite value at an end of the range. */
  | {
      readonly kind: 'input-not-finite';
      readonly device: string;
      readonly input: string;
      readonly values: readonly [number, number];
    }
  /** A current or width given is not positive at both ends, so no rule's scaling applies. */
  | {
      readonly kind: 'input-sign';
      readonly device: string;
      readonly quantity: string;
      readonly input: string;
      readonly values: readonly [number, number];
    }
  /** The range asked for on `axis` is not inside what the table holds (`at` names the rest of
   *  the place where the range is asked, when it matters). */
  | {
      readonly kind: 'table-reach';
      readonly device: string;
      readonly axis: string;
      readonly asked: readonly [number, number];
      readonly held: readonly [number, number];
      readonly at?: Place;
    }
  /** The table holds more live axes than the check reads. */
  | { readonly kind: 'table-shape'; readonly device: string; readonly axis: string }
  /** The quantity both rises and falls between neighbouring nodes along `axis`. `example` is one
   *  pair moving the less common way. */
  | {
      readonly kind: 'table-mixed';
      readonly device: string;
      readonly quantity: 'gm_id' | 'id';
      readonly axis: string;
      readonly rising: number;
      readonly falling: number;
      readonly example: {
        readonly from: number;
        readonly to: number;
        readonly at: Place;
        readonly values: readonly [number, number];
      };
    }
  /** The curve over vgs is not strictly ordered at a place: two neighbouring vgs nodes hold
   *  `values` that are level, or ordered the other way from the rest of the curve. */
  | {
      readonly kind: 'table-unordered';
      readonly device: string;
      readonly quantity: 'gm_id' | 'id';
      readonly at: Place;
      readonly vgs: readonly [number, number];
      readonly values: readonly [number, number];
    }
  /** Two neighbouring gm/ID curves, ordered at both bias points `between`, exchange order
   *  between them. */
  | {
      readonly kind: 'table-crossing';
      readonly device: string;
      readonly axis: string;
      readonly between: readonly [number, number];
      readonly at: Place;
      readonly vgs: readonly [number, number];
    }
  /** gm/ID at a vgs node has a value at some places and none at others (id is 0 there). */
  | {
      readonly kind: 'table-dropped';
      readonly device: string;
      readonly vgs: number;
      readonly present: Place;
      readonly absent: Place;
    }
  /** id is not positive at a node the check reads. */
  | {
      readonly kind: 'table-id-not-positive';
      readonly device: string;
      readonly at: Place;
      readonly value: number;
    };

export type TableDirection =
  (Shown & { readonly checks: readonly TableCheckRecord[] }) | NotShown<TableReason>;

const notShown = (reason: TableReason): NotShown<TableReason> => ({ shown: false, reason });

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
function prepared(
  device: string,
  table: DeviceTable,
  L: number,
  diode: boolean,
): { grid: Grid; scalars: Record<string, number> } | NotShown<TableReason> {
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
  return { grid: fineGrid(grid), scalars: metaScalars(table.meta) };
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

/** The gm/ID column over `g`, from its namespace definition, as the inverse lookup forms it. */
function gmIdColumn(g: Grid, scalars: Record<string, number>): Float64Array | undefined {
  const has = (n: string): boolean =>
    g.quantities.has(n) || Object.prototype.hasOwnProperty.call(scalars, n);
  const form = derivedForm('gm_id', has);
  return form ? dropBesideGaps(g, evalColumn(g, form.compiled, scalars)) : undefined;
}

/** The indices of the points of `v` that cover [lo, hi]: the last node at or below lo to
 *  the first node at or above hi. Assumes [lo, hi] is inside. */
function cover(v: ArrayLike<number>, lo: number, hi: number): [number, number] {
  let i0 = 0;
  while (i0 + 1 < v.length && v[i0 + 1] <= lo) i0++;
  let i1 = v.length - 1;
  while (i1 - 1 >= 0 && v[i1 - 1] >= hi) i1--;
  return [i0, Math.max(i0, i1)];
}

// --- check A: the gate voltage at a fixed gm/ID along one bias axis -------------------------------

export interface GmIdAlongAxis {
  readonly device: string;
  readonly table: DeviceTable;
  readonly L: number;
  readonly gmId: number;
  /** Diode-connected: vds follows vgs, so vds is not an axis here. */
  readonly diode: boolean;
  /** The bias axis that moves, and the range it moves across. */
  readonly axis: string;
  readonly range: readonly [number, number];
  /** The value of every other bias axis the device is sized at. */
  readonly fixed: Place;
}

/**
 * Which way the gate voltage of a device sized at a fixed gm/ID moves as one bias axis rises
 * across `range`. Shown only when all of these hold, over the bias points that cover the range
 * (its two ends and every point of the read between):
 *
 *  - the range lies inside the stored axis, and the gm/ID asked for lies inside the curve at
 *    every one of those points;
 *  - the same vgs nodes have a value at every point (a node the engine drops for id = 0 is
 *    dropped at all of them), and id is positive at every node used;
 *  - the curve over vgs is strictly ordered at every point, the same way at all of them;
 *  - between neighbouring points, no two neighbouring vgs nodes exchange order. gm/ID at a node is
 *    a ratio of two quantities linear in the bias there, so ordered at both points is not enough:
 *    gm_i·id_j − gm_j·id_i is a quadratic in the position between them, and it must keep its sign
 *    at both ends and at its vertex where that lies between;
 *  - inside the window of vgs the root moves in, every node value moves the same way from each
 *    point to the next;
 *  - for a diode, the diagonal vds = vgs stays inside the stored vds across that window.
 *
 * Then the gate voltage only rises or only falls along the axis, strictly where no node in the
 * window stays level, and this is exact for the table as the engine reads it.
 */
export function gateAtGmIdAlongAxis(inp: GmIdAlongAxis): TableDirection {
  const { device, L, gmId: g, axis, fixed } = inp;
  if (!Number.isFinite(g))
    return notShown({ kind: 'input-not-finite', device, input: 'gm_id', values: [g, g] });
  if (!inp.range.every(Number.isFinite))
    return notShown({ kind: 'input-not-finite', device, input: axis, values: inp.range });
  const lo = Math.min(inp.range[0], inp.range[1]);
  const hi = Math.max(inp.range[0], inp.range[1]);
  if (!BIAS_AXES.includes(axis) || (inp.diode && axis === 'vds'))
    return notShown({
      kind: 'no-rule',
      device,
      quantity: 'vgs',
      sizedFrom: 'gm_id+id',
      moving: [axis],
    });
  const prep = prepared(device, inp.table, L, inp.diode);
  if ('shown' in prep) return prep;
  const live = liveAxis(prep.grid, axis);
  if (!live)
    return notShown({
      kind: 'table-reach',
      device,
      axis,
      asked: [lo, hi],
      held: ends(prep.grid.axes.find((a) => a.name === axis)?.values ?? [NaN]),
    });
  if (!inside(live.values, lo, hi))
    return notShown({
      kind: 'table-reach',
      device,
      axis,
      asked: [lo, hi],
      held: ends(live.values),
    });
  for (const [a, v] of Object.entries(fixed)) {
    const fa = liveAxis(prep.grid, a);
    if (fa && a !== axis && !inside(fa.values, v, v))
      return notShown({
        kind: 'table-reach',
        device,
        axis: a,
        asked: [v, v],
        held: ends(fa.values),
      });
  }

  // The bias points: both ends of the range and every point of the read strictly between. Between two
  // neighbouring points every value is linear in the bias.
  const points = [lo];
  for (const v of live.values) if (v > lo && v < hi) points.push(v);
  if (hi > lo) points.push(hi);

  const place = (b: number): Place => ({ ...fixed, [axis]: b });
  const curves: { gm: Float64Array; id: Float64Array; f: Float64Array }[] = [];
  let vgs: ArrayLike<number> = [];
  for (const b of points) {
    const s = sliceAt(prep.grid, L, place(b));
    const extra = extraAxis(s, []);
    if (extra) return notShown({ kind: 'table-shape', device, axis: extra });
    const gm = s.quantities.get('gm');
    const id = s.quantities.get('id');
    const f = gmIdColumn(s, prep.scalars);
    if (!gm || !id || !f) return notShown({ kind: 'table-shape', device, axis: gm ? 'id' : 'gm' });
    vgs = s.axes.find((a) => a.name === 'vgs')!.values;
    curves.push({ gm, id, f });
  }

  // The nodes the engine keeps: a finite gm/ID. The same at every point, with id positive.
  const used: number[] = [];
  for (let j = 0; j < vgs.length; j++) {
    const kept = curves.map((c) => Number.isFinite(c.f[j]));
    const k = kept.indexOf(!kept[0]);
    if (k >= 0) {
      const [p, a] = kept[0] ? [0, k] : [k, 0];
      return notShown({
        kind: 'table-dropped',
        device,
        vgs: vgs[j],
        present: place(points[p]),
        absent: place(points[a]),
      });
    }
    if (!kept[0]) continue;
    for (let m = 0; m < points.length; m++)
      if (!(curves[m].id[j] > 0))
        return notShown({
          kind: 'table-id-not-positive',
          device,
          at: { ...place(points[m]), vgs: vgs[j] },
          value: curves[m].id[j],
        });
    used.push(j);
  }
  // A curve of fewer than two nodes holds no gm/ID range to find the root in.
  if (used.length < 2)
    return notShown({
      kind: 'table-reach',
      device,
      axis: 'gm_id',
      asked: [g, g],
      held: used.length ? [curves[0].f[used[0]], curves[0].f[used[0]]] : [NaN, NaN],
      at: place(points[0]),
    });

  // Strict order over vgs, one orientation everywhere: o = +1 where gm/ID falls as vgs rises.
  const o = curves[0].f[used[0]] > curves[0].f[used[1]] ? 1 : -1;
  for (let m = 0; m < points.length; m++) {
    const f = curves[m].f;
    for (let u = 0; u + 1 < used.length; u++) {
      const [i, j] = [used[u], used[u + 1]];
      if (!(o * (f[i] - f[j]) > 0))
        return notShown({
          kind: 'table-unordered',
          device,
          quantity: 'gm_id',
          at: place(points[m]),
          vgs: [vgs[i], vgs[j]],
          values: [f[i], f[j]],
        });
    }
  }

  // No exchange of order between neighbouring points.
  for (let m = 0; m + 1 < points.length; m++) {
    const [c0, c1] = [curves[m], curves[m + 1]];
    for (let u = 0; u + 1 < used.length; u++) {
      const [i, j] = [used[u], used[u + 1]];
      if (
        !keepsOrder(
          c0.gm[i],
          c1.gm[i],
          c0.id[i],
          c1.id[i],
          c0.gm[j],
          c1.gm[j],
          c0.id[j],
          c1.id[j],
          o,
        )
      )
        return notShown({
          kind: 'table-crossing',
          device,
          axis,
          between: [points[m], points[m + 1]],
          at: fixed,
          vgs: [vgs[i], vgs[j]],
        });
    }
  }

  // The segment the root lies in at each point: o·(f_k − g) ≥ 0 ≥ o·(f_k+1 − g).
  const segment: number[] = [];
  for (let m = 0; m < points.length; m++) {
    const f = curves[m].f;
    const first = f[used[0]];
    const last = f[used[used.length - 1]];
    if (o * (first - g) < 0 || o * (last - g) > 0)
      return notShown({
        kind: 'table-reach',
        device,
        axis: 'gm_id',
        asked: [g, g],
        held: [Math.min(first, last), Math.max(first, last)],
        at: place(points[m]),
      });
    let k = 0;
    while (k + 2 < used.length && o * (f[used[k + 1]] - g) >= 0) k++;
    segment.push(k);
  }

  // Inside the window each node moves one way from each point to the next. Between two points the
  // root stays within the nodes from the lower of their segments to the upper one's end node.
  let rising = 0;
  let falling = 0;
  let level = 0;
  let pairs = 0;
  let wlo = Infinity;
  let whi = -Infinity;
  let firstRise: TableReason | undefined;
  let firstFall: TableReason | undefined;
  for (let m = 0; m + 1 < points.length; m++) {
    const from = Math.min(segment[m], segment[m + 1]);
    const to = Math.max(segment[m], segment[m + 1]) + 1;
    wlo = Math.min(wlo, used[from]);
    whi = Math.max(whi, used[to]);
    for (let u = from; u <= to; u++) {
      const j = used[u];
      const a = curves[m].f[j];
      const b = curves[m + 1].f[j];
      pairs++;
      const example = (): TableReason => ({
        kind: 'table-mixed',
        device,
        quantity: 'gm_id',
        axis,
        rising: 0,
        falling: 0,
        example: {
          from: points[m],
          to: points[m + 1],
          at: { ...fixed, vgs: vgs[j] },
          values: [a, b],
        },
      });
      const step = stepWay(a, b);
      if (step > 0) {
        rising++;
        firstRise ??= example();
      } else if (step < 0) {
        falling++;
        firstFall ??= example();
      } else level++;
    }
  }
  if (points.length === 1) {
    wlo = used[segment[0]];
    whi = used[segment[0] + 1];
  }
  if (rising > 0 && falling > 0) {
    const ex = (falling <= rising ? firstFall : firstRise) as Extract<
      TableReason,
      { kind: 'table-mixed' }
    >;
    return notShown({ ...ex, rising, falling });
  }

  // A diode reads its table where vds = vgs: that diagonal must stay inside the stored vds.
  const reach = diagonalReach(inp, vgs[wlo], vgs[whi]);
  if (reach) return reach;

  // gm/ID falling in vgs (o = +1): a curve that moves up moves its root to a higher vgs.
  const nodeWay = rising > 0 ? 'rising' : falling > 0 ? 'falling' : 'constant';
  const shown =
    nodeWay === 'constant' ? shownWay('constant', false) : shownWay(nodeWay, level === 0);
  const way = o > 0 ? shown : reversed(shown);
  return {
    ...way,
    checks: [
      {
        check: 'gm/ID along one bias axis',
        device,
        quantity: 'vgs',
        moving: { [axis]: [lo, hi] },
        nodes: { [axis]: points.length, vgs: used.length },
        pairs,
      },
    ],
  };
}

/**
 * Whether gm_i/id_i − gm_j/id_j keeps the sign `o` across a stretch where every column is linear
 * in the position t ∈ [0, 1], with ids positive: the sign of gm_i·id_j − gm_j·id_i, a quadratic in
 * t, at both ends and at its vertex where that lies inside.
 */
function keepsOrder(
  gi0: number,
  gi1: number,
  ii0: number,
  ii1: number,
  gj0: number,
  gj1: number,
  ij0: number,
  ij1: number,
  o: number,
): boolean {
  const dgi = gi1 - gi0;
  const dii = ii1 - ii0;
  const dgj = gj1 - gj0;
  const dij = ij1 - ij0;
  const a = dgi * dij - dgj * dii;
  const b = gi0 * dij + dgi * ij0 - gj0 * dii - dgj * ii0;
  const c = gi0 * ij0 - gj0 * ii0;
  const q1 = gi1 * ij1 - gj1 * ii1;
  if (!(o * c > 0 && o * q1 > 0)) return false;
  if (a === 0) return true;
  const tv = -b / (2 * a);
  if (!(tv > 0 && tv < 1)) return true;
  return o * (c - (b * b) / (4 * a)) > 0;
}

// --- check B: the stored id column ----------------------------------------------------------------

/** A device read across a box: each bias axis at a value, or across a range. */
interface IdBox {
  readonly device: string;
  readonly table: DeviceTable;
  readonly L: number;
  readonly diode: boolean;
  /** Each bias axis the device is sized at: its range (equal ends where it does not move). */
  readonly bias: Readonly<Record<string, readonly [number, number]>>;
}

/** The ways the stored id column (or the gate voltage read from it) moves along each input that
 *  moves. */
export type IdWays =
  | (Shown & {
      readonly ways: Readonly<Record<string, Shown>>;
      readonly checks: readonly TableCheckRecord[];
    })
  | NotShown<TableReason>;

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
  | NotShown<TableReason> {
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
    const live = liveAxis(prep.grid, axis);
    if (!live) {
      if (hi > lo)
        return notShown({
          kind: 'table-reach',
          device,
          axis,
          asked: [lo, hi],
          held: ends(prep.grid.axes.find((a) => a.name === axis)?.values ?? [NaN]),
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
  const grid = sliceAt(prep.grid, L, fixed, { ...range, ...(vgs ? { vgs } : {}) });
  const extra = extraAxis(grid, moving);
  if (extra) return notShown({ kind: 'table-shape', device, axis: extra });
  const id = grid.quantities.get('id');
  const vgsAxis = grid.axes.find((a) => a.name === 'vgs');
  if (!id || !vgsAxis) return notShown({ kind: 'table-shape', device, axis: id ? 'vgs' : 'id' });
  return { prepared: prep.grid, grid, moving, range, vgs: vgsAxis.values, id };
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
): { way: Shown; pairs: number } | NotShown<TableReason> {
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
      quantity: 'id',
      axis,
      rising,
      falling,
      example: { from: values[idx[d]], to: values[idx[d] + 1], at, values: [a, b] },
    });
  }
  const way: Shown['way'] = rising > 0 ? 'rising' : falling > 0 ? 'falling' : 'constant';
  return { way: shownWay(way, level === 0), pairs: rising + falling + level };
}

/** The node-index box covering each moving axis's range. */
function coverBox(g: Grid, range: Readonly<Record<string, readonly [number, number]>>) {
  const box: Record<string, [number, number]> = {};
  for (const [axis, [lo, hi]] of Object.entries(range))
    box[axis] = cover(g.axes.find((a) => a.name === axis)!.values, lo, hi);
  return box;
}

/** The diode diagonal vds = vgs across [lo, hi] of vgs must stay inside the stored vds. */
function diagonalReach(
  inp: IdBox | GmIdAlongAxis,
  lo: number,
  hi: number,
): NotShown<TableReason> | undefined {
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
        at: placeOf(b.grid, idx),
        value: b.id[at],
      });
  const moving = vhi > vlo ? [...b.moving, 'vgs'] : b.moving;
  const ways: Record<string, Shown> = {};
  let pairs = 0;
  for (const axis of moving) {
    const w = wayAlong(inp.device, b.grid, b.id, axis, box);
    if ('shown' in w) return w;
    ways[axis] = w.way;
    pairs += w.pairs;
  }
  return {
    ...shownWay('constant', false),
    ways,
    checks: [record(inp.device, 'id', range, moving, box, pairs)],
  };
}

export interface IdInverse extends IdBox {
  /** The range of the id column value the gate voltage is read at: the current scaled to the
   *  table's characterization width (equal ends where it does not move). */
  readonly density: readonly [number, number];
}

/**
 * Which way the gate voltage of a device sized from a width and a current moves along the density
 * (`density`) and each moving bias axis. The engine inverts the whole id curve over vgs, so id must
 * be strictly ordered in vgs, the same way, at every bias node of the box. The density must lie
 * inside the curve at every corner of the box; then the root lies, everywhere in the box, between
 * the vgs nodes that cover the corners' roots, and inside that window id must move one way along
 * each moving bias axis. The gate voltage moves with the density where id rises in vgs, and
 * opposite to id along each bias axis.
 */
export function gateFromIdAcrossBox(inp: IdInverse): IdWays {
  const { device } = inp;
  const b = idBox(inp);
  if ('shown' in b) return b;
  const dlo = Math.min(inp.density[0], inp.density[1]);
  const dhi = Math.max(inp.density[0], inp.density[1]);
  const g = b.grid;
  const vd = g.axes.findIndex((a) => a.name === 'vgs');
  const vstep = strides(g.shape)[vd];
  const n = b.vgs.length;
  const biasBox = coverBox(g, b.range);

  // Strictly ordered in vgs at every bias node of the box, one orientation everywhere.
  let o = 0;
  for (const { idx, at } of cells(g, biasBox)) {
    for (let k = 0; k + 1 < n; k++) {
      const a = b.id[at + k * vstep];
      const c = b.id[at + (k + 1) * vstep];
      o ||= c > a ? 1 : c < a ? -1 : 0;
      if (!(o * (c - a) > 0)) {
        const at2 = placeOf(g, idx);
        delete (at2 as Record<string, number>).vgs;
        return notShown({
          kind: 'table-unordered',
          device,
          quantity: 'id',
          at: at2,
          vgs: [b.vgs[k], b.vgs[k + 1]],
          values: [a, c],
        });
      }
    }
  }

  // The root at each corner of the box: the density inside the curve there, and where.
  const corners: Place[] = [{}];
  for (const axis of b.moving)
    corners.splice(
      0,
      corners.length,
      ...corners.flatMap((c) => b.range[axis].map((v) => ({ ...c, [axis]: v }))),
    );
  const fixed = Object.fromEntries(
    Object.entries(inp.bias)
      .filter(([a]) => !(inp.diode && a === 'vds') && !b.moving.includes(a))
      .map(([a, r]) => [a, r[0]]),
  );
  let klo = Infinity;
  let khi = -Infinity;
  for (const corner of corners) {
    const s = sliceAt(b.prepared, inp.L, { ...fixed, ...corner });
    const id = s.quantities.get('id')!;
    const first = id[0];
    const last = id[n - 1];
    for (const d of dlo === dhi ? [dlo] : [dlo, dhi]) {
      if (o * (d - first) < 0 || o * (d - last) > 0)
        return notShown({
          kind: 'table-reach',
          device,
          axis: 'id',
          asked: [dlo, dhi],
          held: [Math.min(first, last), Math.max(first, last)],
          at: corner,
        });
      let k = 0;
      while (k + 2 < n && o * (id[k + 1] - d) <= 0) k++;
      klo = Math.min(klo, k);
      khi = Math.max(khi, k + 1);
    }
  }
  const reach = diagonalReach(inp, b.vgs[klo], b.vgs[khi]);
  if (reach) return reach;

  const box: Record<string, [number, number]> = { ...biasBox, vgs: [klo, khi] };
  const ways: Record<string, Shown> = { density: shownWay(o > 0 ? 'rising' : 'falling', true) };
  let pairs = 0;
  for (const axis of b.moving) {
    const w = wayAlong(device, g, b.id, axis, box);
    if ('shown' in w) return w;
    // id moving up along the axis moves the root the way that brings id back down.
    const vgsWay = w.way.way === 'constant' ? w.way : o > 0 ? reversed(w.way) : w.way;
    ways[axis] = vgsWay;
    pairs += w.pairs;
  }
  pairs += Object.values(biasBox).reduce((p, [i0, i1]) => p * (i1 - i0 + 1), 1) * (n - 1);
  return {
    ...shownWay('constant', false),
    ways,
    checks: [record(device, 'vgs', { ...b.range, id: [dlo, dhi] }, b.moving, box, pairs)],
  };
}

function record(
  device: string,
  quantity: 'vgs' | 'id',
  range: Readonly<Record<string, readonly [number, number]>>,
  moving: readonly string[],
  box: Readonly<Record<string, readonly [number, number]>>,
  pairs: number,
): TableCheckRecord {
  return {
    check: 'stored id',
    device,
    quantity,
    moving: Object.fromEntries(moving.map((a) => [a, range[a]])),
    nodes: Object.fromEntries(Object.entries(box).map(([a, [i0, i1]]) => [a, i1 - i0 + 1])),
    pairs,
  };
}

// --- the device rules -----------------------------------------------------------------------------

/** The two givens a device is sized from. */
export type SizedFrom = 'gm_id+id' | 'W+id' | 'vgs+W' | 'vgs+id';

/** One input's direction in the unknown and its value at the two ends of the search range. */
export interface InputMotion<R = TableReason> {
  readonly dir: Direction<R>;
  readonly ends: readonly [number, number];
}

export interface DeviceMotion<R = TableReason> {
  readonly device: string;
  readonly table: DeviceTable;
  readonly sizedFrom: SizedFrom;
  readonly diode: boolean;
  readonly L: InputMotion<R>;
  /** The two givens, by name: gm_id, id, W, vgs. */
  readonly givens: Readonly<Record<string, InputMotion<R>>>;
  /** Each bias axis the device is sized at (vds is absent for a diode). */
  readonly bias: Readonly<Record<string, InputMotion<R>>>;
}

/** The way a quantity moves when an input moves `input` and the quantity moves `along` with it. */
const through = (input: Shown, along: Shown): Shown =>
  input.way === 'constant' || along.way === 'constant'
    ? shownWay('constant', false)
    : shownWay(input.way === along.way ? 'rising' : 'falling', input.strict && along.strict);

const span = (m: InputMotion<unknown>): [number, number] => [
  Math.min(m.ends[0], m.ends[1]),
  Math.max(m.ends[0], m.ends[1]),
];

/**
 * The direction of a device quantity in the unknown, from the direction of each input and the
 * device's table:
 *
 * | sized from         | quantity     | rule                                                        |
 * | ------------------ | ------------ | ----------------------------------------------------------- |
 * | gm/ID and current  | gate voltage | does not read the current; along one moving bias axis by    |
 * |                    |              | gateAtGmIdAlongAxis; along two, not shown                   |
 * | gm/ID and current  | width        | follows the current when only the current moves             |
 * | width and current  | gate voltage | rises with the current, falls with the width, opposite to   |
 * |                    |              | id along each bias axis (gateFromIdAcrossBox)               |
 * | gate voltage, width| current      | follows the width, and id along each moving axis            |
 * | gate voltage, curr.| width        | follows the current, opposite to id along each moving axis  |
 * | diode              | vds          | the gate voltage's direction                                |
 * | all but width and  | current      | reads neither the current nor the width, and does not move  |
 * | current            | density      | while nothing else does                                     |
 * | any                | anything else, or anything while the length moves: not shown  |
 *
 * A given is its own direction. Directions are in the table's own coordinates, so a signed
 * p-channel table's gate voltage is the signed one.
 */
export function deviceDirection<R>(
  m: DeviceMotion<R>,
  quantity: string,
): (Shown & { readonly checks: readonly TableCheckRecord[] }) | NotShown<R | TableReason> {
  const { device, sizedFrom } = m;
  // A diode's vds is its gate voltage.
  const q = quantity === 'vds' && m.diode ? 'vgs' : quantity;
  const given = m.givens[q];
  if (given) return given.dir.shown ? { ...given.dir, checks: [] } : given.dir;
  // The gate voltage at a fixed gm/ID does not read the current. The current density reads a scale only
  // where the transistor is placed by its width and its current.
  const isAtBias = q === 'id_w' && sizedFrom !== 'W+id';
  const reads = ([k]: [string, unknown]): boolean =>
    !(sizedFrom === 'gm_id+id' && k === 'id' && q === 'vgs') &&
    !(isAtBias && (k === 'id' || k === 'W'));
  const all: [string, InputMotion<R>][] = [
    ['L', m.L],
    ...Object.entries(m.givens),
    ...Object.entries(m.bias),
  ];
  const inputs = all.filter(reads);
  const failed = inputs.find(([, i]) => !i.dir.shown);
  if (failed) return failed[1].dir as NotShown<R>;
  const missing = inputs.find(([, i]) => !i.ends.every(Number.isFinite));
  if (missing)
    return notShown({
      kind: 'input-not-finite',
      device,
      input: missing[0],
      values: missing[1].ends,
    });
  // An input whose two ends are equal does not move, whatever direction it is given.
  const way = (i: InputMotion<R>): Shown =>
    i.ends[0] === i.ends[1] ? shownWay('constant', false) : (i.dir as Shown);
  const movingNames = inputs.filter(([, i]) => way(i).way !== 'constant').map(([k]) => k);
  const noRule = notShown({ kind: 'no-rule', device, quantity, sizedFrom, moving: movingNames });
  if (way(m.L).way !== 'constant') return noRule;
  if (isAtBias && !movingNames.length) return { ...shownWay('constant', false), checks: [] };
  const movingBias = Object.entries(m.bias).filter(([, i]) => way(i).way !== 'constant');
  const biasRange = Object.fromEntries(Object.entries(m.bias).map(([a, i]) => [a, span(i)]));
  const L = m.L.ends[0];
  const g = m.givens;

  // A sum of contributions, each an input's way carried through the quantity's way along it.
  const combine = (
    parts: readonly [string, Shown][],
    checks: readonly TableCheckRecord[],
  ): (Shown & { checks: readonly TableCheckRecord[] }) | NotShown<TableReason> => {
    const common = commonWay(parts.map(([, w]) => w));
    if (common) return { ...common, checks };
    const i = parts.findIndex(([, w]) => w.way !== 'constant');
    const j = parts.findIndex(([, w]) => w.way !== 'constant' && w.way !== parts[i][1].way);
    return notShown({
      kind: 'opposed-inputs',
      device,
      quantity,
      parts: [
        { input: parts[i][0], way: parts[i][1].way },
        { input: parts[j][0], way: parts[j][1].way },
      ],
    });
  };

  // Every rule below scales by the current or the width, which it takes to be positive, as sizing
  // requires; an input that is not positive at both ends is refused rather than assumed.
  for (const k of ['id', 'W'])
    if (g[k] && inputs.some(([name]) => name === k) && !(g[k].ends[0] > 0 && g[k].ends[1] > 0))
      return notShown({ kind: 'input-sign', device, quantity, input: k, values: g[k].ends });

  if (sizedFrom === 'gm_id+id') {
    if (way(g.gm_id).way !== 'constant') return noRule;
    if (q === 'vgs') {
      if (movingBias.length === 0) return { ...shownWay('constant', false), checks: [] };
      if (movingBias.length > 1)
        return notShown({ kind: 'two-axes', device, quantity, axes: movingBias.map(([a]) => a) });
      const [axis, motion] = movingBias[0];
      const fixed = Object.fromEntries(
        Object.entries(m.bias)
          .filter(([a]) => a !== axis)
          .map(([a, i]) => [a, i.ends[0]]),
      );
      const r = gateAtGmIdAlongAxis({
        device,
        table: m.table,
        L,
        gmId: g.gm_id.ends[0],
        diode: m.diode,
        axis,
        range: span(motion),
        fixed,
      });
      if (!r.shown) return r;
      return { ...through(way(motion), r), checks: r.checks };
    }
    if (q === 'W' && movingBias.length === 0) return { ...way(g.id), checks: [] };
    return noRule;
  }

  if (sizedFrom === 'W+id' && q === 'vgs') {
    const density = combine(
      [
        ['id', way(g.id)],
        ['W', reversed(way(g.W))],
      ],
      [],
    );
    if (!density.shown) return density;
    if (movingBias.length === 0 && density.way === 'constant') return density;
    const wchar = m.table.meta.W;
    if (wchar === undefined) return notShown({ kind: 'table-shape', device, axis: 'W' });
    const d = [0, 1].map((e) => (g.id.ends[e] * wchar) / g.W.ends[e]);
    const r = gateFromIdAcrossBox({
      device,
      table: m.table,
      L,
      diode: m.diode,
      bias: biasRange,
      density: [d[0], d[1]],
    });
    if (!r.shown) return r;
    return combine(
      [
        ['id/W', through(density, r.ways.density)],
        ...movingBias.map(([a, i]): [string, Shown] => [a, through(way(i), r.ways[a])]),
      ],
      r.checks,
    );
  }

  if ((sizedFrom === 'vgs+W' && q === 'id') || (sizedFrom === 'vgs+id' && q === 'W')) {
    const movingVgs = way(g.vgs).way !== 'constant';
    if (movingBias.length === 0 && !movingVgs)
      return combine(
        [[sizedFrom === 'vgs+W' ? 'W' : 'id', way(sizedFrom === 'vgs+W' ? g.W : g.id)]],
        [],
      );
    const r = idAcrossBox({
      device,
      table: m.table,
      L,
      diode: m.diode,
      bias: biasRange,
      vgs: span(g.vgs),
    });
    if (!r.shown) return r;
    // The current is the id column times the width; the width is the current over it.
    const alongId = (w: Shown): Shown => (sizedFrom === 'vgs+W' ? w : reversed(w));
    const scale: [string, Shown] = sizedFrom === 'vgs+W' ? ['W', way(g.W)] : ['id', way(g.id)];
    return combine(
      [
        scale,
        ...(movingVgs
          ? [['vgs', through(way(g.vgs), alongId(r.ways.vgs))] as [string, Shown]]
          : []),
        ...movingBias.map(([a, i]): [string, Shown] => [a, through(way(i), alongId(r.ways[a]))]),
      ],
      r.checks,
    );
  }

  return noRule;
}
