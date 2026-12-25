// How far the current of a table can be off between its stored points, at one length. A cell lies between two
// stored points of each axis. The current in it is read again on each shifted table that a verdict takes
// (tableshift.ts). Its error is the largest change along each axis, and these add.
//
// A shift along an axis moves the current between the stored points of this axis, and the most near the middle.
// Along the other axes, its change follows a smooth curve through their stored points. So one read for each
// shift and corner of the cell gives the change: at the middle along the axis of the shift, and at a stored
// point along the others.
//
// The change can be larger away from these reads, or in the table itself. Leaving stored points out of 12 real
// tables shows where, and by how much:
//  - A cell beside this one can have more, so the error over a range takes one cell more on each side.
//  - Near V_DS = 0 V, the current goes to zero. There, a shift along V_DS moves it by up to 1.93 times its change in
//    the middle of the first cell, so this cell takes twice that change.
//  - The first wide step of V_DS after narrow ones can be off by more than its shifts say. So each other cell
//    takes 1.5 times their change.
//  - The error along V_SB changes its sign along V_GS, and the estimate is far too small near that place. So a
//    shift along V_SB counts with its largest change within 100 mV of V_GS on each side.
//
// It is an estimate, as every error of a table. Pure; zero DOM.

import type { Shift } from '../read';

/** An axis of a table: the voltages of the finer table, and the places of the stored ones among them. An axis
 *  that the table does not have is one point. */
interface Axis {
  readonly values: ArrayLike<number>;
  readonly stored: ArrayLike<number>;
}

/** The points of a table at one length at which the error of the current is estimated. */
export interface ErrorShape {
  readonly vds: Axis;
  readonly vsb: Axis;
  readonly vgs: Axis;
  /** The shifts that a verdict takes, for each axis along which the table is read between its stored points. */
  readonly shifts: readonly (readonly Shift[])[];
  /** The logarithms of the current at the stored points of V_GS. A length between two points of its axis gives
   *  one row for each of them. */
  readonly logs: (vds: number, vsb: number, by?: Shift) => readonly Float64Array[];
  /** The current at one point of V_GS. */
  readonly value: (vds: number, vsb: number, vgs: number, by?: Shift) => number;
}

/** The first and the last place in a range of places. */
type Places = readonly [number, number];

export interface CurrentError {
  /** The largest error in the cells of V_DS and V_SB, and from the first to the last stored point of V_GS, with
   *  one more on each side. It is a change of the logarithm of the current. */
  readonly over: (vds: Places, vsb: Places, vgs: Places) => number;
  /** How many numbers it keeps. */
  readonly numbers: number;
}

/** A shift along V_SB counts with its largest change within this V_GS on each side, in volts. */
const VGS_BESIDE = 0.1;

/** How many times its change a shift along V_DS counts, in the first cell from 0 V and in the others. */
const VDS_TIMES = { first: 2, other: 1.5 };

/** The place in the middle between each two stored points. */
const middlesOf = ({ stored }: Axis): number[] =>
  Array.from({ length: stored.length - 1 }, (_, i) => (stored[i] + stored[i + 1]) >> 1);

/** The number of cells along an axis. One point alone counts as a cell. */
const cellsOf = ({ stored }: Axis): number => Math.max(stored.length - 1, 1);

export function errorOf(shape: ErrorShape): CurrentError {
  const { vds, vsb, vgs, shifts } = shape;
  const [cellsI, cellsJ, points] = [cellsOf(vds), cellsOf(vsb), vgs.stored.length];
  const error = new Float64Array(cellsI * cellsJ * points);
  for (const along of shifts) {
    const { axis } = along[0];
    /** Where the shift is read along an axis, and the first and the last of these places beside a cell. */
    const readsOf = (name: string, of: Axis) =>
      name === axis
        ? { places: middlesOf(of), beside: (cell: number) => [cell, cell] }
        : {
            places: Array.from(of.stored),
            beside: (cell: number) => [cell, Math.min(cell + 1, of.stored.length - 1)],
          };
    const [D, B] = [readsOf('vds', vds), readsOf('vsb', vsb)];
    const changes = D.places.map((f) =>
      B.places.map((g) => {
        const change = changeBy(shape, along, f, g);
        return axis === 'vsb' ? largestWithin(VGS_BESIDE, vgs, change) : change;
      }),
    );
    const timesIn = (i: number): number =>
      axis !== 'vds' ? 1 : i === 0 && vds.values[0] === 0 ? VDS_TIMES.first : VDS_TIMES.other;
    for (let i = 0; i < cellsI; i++)
      for (let j = 0; j < cellsJ; j++) {
        const at = (i * cellsJ + j) * points;
        const corners = D.beside(i).flatMap((f) => B.beside(j).map((g) => changes[f][g]));
        for (let k = 0; k < points; k++)
          error[at + k] += timesIn(i) * Math.max(...corners.map((row) => row[k]));
      }
  }

  // The largest error from each point of V_GS over the next 1, 2, 4 and so on, so that two reads give that of
  // any range.
  const levels = [error];
  for (let n = 1; n < points; n *= 2) {
    const last = levels[levels.length - 1];
    levels.push(last.map((x, at) => ((at % points) + n < points ? Math.max(x, last[at + n]) : x)));
  }
  const over = (d: Places, b: Places, g: Places): number => {
    const [from, to] = [Math.max(g[0] - 1, 0), Math.min(g[1] + 1, points - 1)];
    const n = 31 - Math.clz32(to - from + 1);
    const level = levels[n];
    const second = to + 1 - (1 << n);
    let most = 0;
    for (let i = Math.max(d[0] - 1, 0); i <= Math.min(d[1] + 1, cellsI - 1); i++)
      for (let j = Math.max(b[0] - 1, 0); j <= Math.min(b[1] + 1, cellsJ - 1); j++) {
        const at = (i * cellsJ + j) * points;
        most = Math.max(most, level[at + from], level[at + second]);
      }
    return most;
  };
  return { over, numbers: error.length * levels.length };
}

/** The largest number within a distance of each stored point of an axis. */
const largestWithin = (volts: number, { values, stored }: Axis, of: Float64Array): Float64Array =>
  of.map((_, k) => {
    let most = 0;
    for (const step of [-1, 1])
      for (let i = k; i >= 0 && i < of.length; i += step) {
        if (Math.abs(values[stored[i]] - values[stored[k]]) > volts) break;
        most = Math.max(most, of[i]);
      }
    return most;
  });

/** The largest change of the logarithm of the current that a few shifts along one axis make at one place of V_DS
 *  and V_SB: at each stored point of V_GS, or between it and the next one for a shift along V_GS. */
function changeBy(
  { vgs, logs, value }: ErrorShape,
  along: readonly Shift[],
  f: number,
  g: number,
): Float64Array {
  const largest = new Float64Array(vgs.stored.length);
  const take = (k: number, change: number): void => {
    // A change that is no number is at a point without current.
    if (Math.abs(change) > largest[k]) largest[k] = Math.abs(change);
  };
  if (along[0].axis === 'vgs') {
    const places = middlesOf(vgs);
    const own = places.map((k) => Math.log(value(f, g, k)));
    for (const by of along)
      places.forEach((place, k) => take(k, Math.log(value(f, g, place, by)) - own[k]));
    return largest;
  }
  const own = logs(f, g);
  for (const by of along)
    logs(f, g, by).forEach((row, n) => row.forEach((y, k) => take(k, y - own[n][k])));
  return largest;
}
