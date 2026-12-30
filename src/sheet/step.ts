// Finds the solution of a set of relations again after they changed by very little, from the solution before
// the change. The table error of a design needs this: the design is known, and each table is then read a
// little differently (tableshift.ts).
//
// Each value has one relation, and moving a value also changes the relations of the others. An example is the
// tail node and the mirror node of an OTA, whose voltages set the same current. What the relations miss at the
// known values, with all their slopes there, says how far the values have to move together. The slopes change
// a little on the way, so what is left is read again. This never searches for a solution: it takes only one
// that is beside the known one, and gives up otherwise. Pure; zero DOM.

import { Matrix } from '../smallsignal/matrix';

/** What the relation of each value misses, or undefined where one of them has no number. */
export type Misses = (values: readonly number[]) => readonly number[] | undefined;

/** How far each value may be off its solution. */
export type Tolerance = (value: number, index: number) => number;

/** The slopes of all relations at one point. */
export interface Slopes {
  /** By how much the relation of each value changes with that value alone. */
  readonly own: readonly number[];
  /** The moves of all values together that take what the relations miss to zero along the slopes. */
  readonly movesFor: (misses: readonly number[]) => readonly number[];
  /** The sign of their determinant. */
  readonly isNegative: boolean;
}

/** The most that a value moves, in tolerances. The tolerance is 1e-6 of the size of a value, or of its range where
 *  that reaches zero. A value then moves by up to 2 % of that, for example 36 mV in a range from 0 to 1.8 V. */
const FAR = 20_000;

/** The move that a slope is read over, in tolerances: 0.1 % of that size. */
export const SLOPE_OVER = 1000;

/** The most that a slope is read over, as a part of the distance from the value to the end of its range. */
const SLOPE_WITHIN = 0.001;

/** The largest move of a step is at most this part of the one before, so what is left after a step is at most
 *  as large as the step. The move of FAR is then used up after 15 steps. Where the slopes change so much that
 *  the steps shrink more slowly, the caller searches. */
const SHRINKS = 0.5;

/** The steps go on to this part of the tolerance, as long as they shrink. A table error is the difference of
 *  two solutions that lie close together. For example, an error of 10 µV in an offset needs voltages that are
 *  exact to much less than the tolerance of 1 µV. */
const FINE = 1e-3;

/** The tolerance to read a slope with, for a value in a range (slopesAt). It is negative at the upper end, because a
 *  circuit gives no number past its supply. A node can also sit a few nV from its supply, where the ratio of its
 *  currents doubles when that distance halves. So the slope there is read over much less than the distance. */
export function slopeTolerance(
  value: number,
  [lo, hi]: readonly [number, number],
  tolerance: number,
): number {
  if (value >= hi) return -tolerance;
  const room = Math.min(value - lo, hi - value);
  return room > 0 ? Math.min(tolerance, (SLOPE_WITHIN * room) / SLOPE_OVER) : tolerance;
}

/** The slopes of the relations at `values`. Undefined where a relation has no number, or where the slopes give no
 *  single answer. It reads the relations at `values` first, and then with each value moved alone, in their order. */
export function slopesAt(
  values: readonly number[],
  misses: Misses,
  tolerance: Tolerance,
): Slopes | undefined {
  const here = misses(values);
  if (!here) return undefined;
  const rows = values.map((): number[] => []);
  for (const [i, value] of values.entries()) {
    const by = SLOPE_OVER * tolerance(value, i);
    const moved = misses(values.map((x, j) => (j === i ? x + by : x)));
    const slopes = moved?.map((miss, row) => (miss - here[row]) / by);
    if (!slopes?.every(Number.isFinite)) return undefined;
    slopes.forEach((slope, row) => rows[row].push(slope));
  }
  return slopesOf(rows);
}

/** The slopes of some relations, from how much each one changes with each value. Undefined where they give no single
 *  answer. */
export function slopesOf(rows: readonly ArrayLike<number>[]): Slopes | undefined {
  const matrix = new Matrix(rows.length);
  rows.forEach((row, i) => rows.forEach((_, j) => matrix.add(i, j, row[j], 0)));
  if (matrix.factor() !== undefined) return undefined;
  const movesFor = (missed: readonly number[]): readonly number[] => {
    const x = matrix.vector();
    x.re.set(missed.map((miss) => -miss));
    matrix.solve(x);
    return [...x.re];
  };
  return { own: rows.map((row, i) => row[i]), movesFor, isNegative: matrix.isNegative() };
}

/**
 * The values beside `known` at which every relation holds, or undefined where steps along the slopes don't
 * reach them, or where a relation doesn't change with its own value. The last read is the one at these values.
 *
 * Two solutions can lie closer together than about 14 mV, in a circuit that is about to lose its operating
 * point. The steps can then end at the other one, and the table error reads too small.
 */
export function stepped(
  known: readonly number[],
  misses: Misses,
  { own, movesFor }: Slopes,
  tolerance: Tolerance,
  far = FAR,
): readonly number[] | undefined {
  /** The largest of some moves from `values`, in tolerances. */
  const size = (moves: readonly number[], values: readonly number[]): number =>
    Math.max(...moves.map((d, i) => Math.abs(d) / tolerance(values[i], i)));
  if (own.includes(0)) return undefined;
  let values = known;
  for (let last = Infinity; ;) {
    const missed = misses(values);
    if (!missed) return undefined;
    const step = movesFor(missed);
    const now = size(step, values);
    // The check of the result reads each relation by itself (holdsAt), so each has to hold by itself too.
    const alone = missed.map((miss, i) => miss / own[i]);
    const left = Math.max(now, size(alone, values));
    const shrinks = now <= SHRINKS * last;
    if (last < Infinity && left <= (shrinks ? FINE : 1)) return values;
    if (!shrinks) return undefined;
    last = now;
    values = values.map((x, i) => x + step[i]);
    const moved = values.map((x, i) => x - known[i]);
    if (!(size(moved, known) <= far)) return undefined;
  }
}

/** A circuit that is calculated again beside a known solution. `P` is one calculation of it. */
export interface Stepped<P> {
  /** The circuit with these values. */
  readonly at: (values: readonly number[]) => P;
  /** What the relation of each value misses there. */
  readonly missesIn: (at: P) => readonly number[] | undefined;
  /** Whether the relation of each value holds there. */
  readonly holdsIn: (at: P) => boolean;
  /** The range that each value stays in. */
  readonly ranges: readonly (readonly [number, number])[];
  readonly tolerance: Tolerance;
}

const missesOf =
  <P>({ at, missesIn }: Stepped<P>): Misses =>
  (values) =>
    missesIn(at(values));

/** The slopes of the relations of a circuit at a known solution, for each change beside it (foundBeside). */
export const slopesBeside = <P>(
  known: readonly number[],
  circuit: Stepped<P>,
): Slopes | undefined => {
  const { ranges, tolerance } = circuit;
  return slopesAt(known, missesOf(circuit), (x, i) =>
    slopeTolerance(x, ranges[i], tolerance(x, i)),
  );
};

/** The solution of a circuit beside the one that is known of almost the same circuit, with the calculation there,
 *  which is the last one. Undefined where the steps don't reach a solution that lies in the ranges. */
export function foundBeside<P>(
  known: readonly number[],
  circuit: Stepped<P>,
  slopes: Slopes,
): { readonly values: readonly number[]; readonly at: P } | undefined {
  const { ranges, tolerance, missesIn, holdsIn } = circuit;
  let at: P | undefined;
  const misses: Misses = (values) => missesIn((at = circuit.at(values)));
  /** The last calculation, where it is a solution at `values`. */
  const solution = (values: readonly number[]) =>
    at !== undefined &&
    values.every((x, i) => x >= ranges[i][0] && x <= ranges[i][1]) &&
    missesIn(at) &&
    holdsIn(at)
      ? { values, at }
      : undefined;
  const values = stepped(known, misses, slopes, tolerance);
  const found = values && solution(values);
  if (found) return found;
  // Where a relation is far steeper than its slope says, a step can lead away from values that solve it already.
  misses(known);
  return solution(known);
}
