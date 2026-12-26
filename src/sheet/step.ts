// Finds the solution of a set of relations again after they changed by very little, from the solution before
// the change. The table error of a design needs this: the design is known, and each table is then read a
// little differently (tableshift.ts).
//
// Each value has one relation. The slopes of all relations at the known values are one set of linear equations,
// as in a small-signal circuit. It says how far the values have to move together to take away what the relations
// miss. What is left is read again. This never searches for a solution: it takes only one that is beside the known
// one, and gives up otherwise. Pure; zero DOM.

import { Matrix } from '../smallsignal/matrix';

/** What the relation of each value misses, or undefined where one of them has no number. */
export type Misses = (values: readonly number[]) => readonly number[] | undefined;

/** How far each value may be off its solution. */
export type Tolerance = (value: number, index: number) => number;

/** The most that a value moves, and the move that its slope is read over, in tolerances. The tolerance is 1e-6
 *  of the size of a value, or of its range where that reaches zero. A value then moves by up to 2 % of that,
 *  for example 36 mV in a range from 0 to 1.8 V, and its slope is read over 0.1 %. */
const [FAR, SLOPE_OVER] = [20_000, 1000];

/** The largest move of a step is at most this part of the one before, so what is left after a step is at most
 *  as large as the step. The move of FAR is then used up after 15 steps. Two steps are almost always enough. */
const SHRINKS = 0.5;

/** The slopes of the relations at known values. */
export interface Slopes {
  /** By how much each relation changes, for each unit of its own tolerance, where every value moves by its
   *  tolerance. */
  readonly within: readonly number[];
  /** How far each value moves to take away what the relations miss. */
  moves(misses: readonly number[]): readonly number[];
}

/** The slopes of the relations at `values`. Undefined where a relation has no number beside them, or where the
 *  slopes don't tell the values apart. */
export function slopesAt(
  values: readonly number[],
  misses: Misses,
  tolerance: Tolerance,
): Slopes | undefined {
  const here = misses(values);
  if (!here) return undefined;
  const within = values.map(() => 0);
  const matrix = new Matrix(values.length);
  for (const [j, value] of values.entries()) {
    const by = SLOPE_OVER * tolerance(value, j);
    const moved = misses(values.map((x, i) => (i === j ? x + by : x)));
    if (!moved) return undefined;
    moved.forEach((miss, i) => {
      const slope = (miss - here[i]) / by;
      matrix.add(i, j, slope, 0);
      within[i] += (Math.abs(slope) * tolerance(value, j)) / tolerance(values[i], i);
    });
  }
  if (matrix.factor() !== undefined) return undefined;
  return {
    within,
    moves: (now) => {
      const x = matrix.vector();
      x.re.set(now.map((miss) => -miss));
      matrix.solve(x);
      return [...x.re];
    },
  };
}

/** The values beside `known` at which every relation holds, or undefined where steps along the slopes don't
 *  reach them. The last read is the one at these values. */
export function stepped(
  known: readonly number[],
  misses: Misses,
  slopes: Slopes,
  tolerance: Tolerance,
): readonly number[] | undefined {
  /** The largest of some moves from `values`, in tolerances. */
  const size = (moves: readonly number[], values: readonly number[]): number =>
    Math.max(...moves.map((d, i) => Math.abs(d) / tolerance(values[i], i)));
  let values = known;
  for (let last = Infinity; ;) {
    const missed = misses(values);
    if (!missed) return undefined;
    const step = slopes.moves(missed);
    const now = size(step, values);
    if (last < Infinity && now <= 1) return values;
    if (!(now <= SHRINKS * last)) return undefined;
    last = now;
    values = values.map((x, i) => x + step[i]);
    if (
      !(
        size(
          values.map((x, i) => x - known[i]),
          known,
        ) <= FAR
      )
    )
      return undefined;
  }
}
