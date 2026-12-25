// Finds the solution of a set of relations again after they changed by very little, from the solution before
// the change. The table error of a design needs this: the design is known, and each table is then read a
// little differently (tableshift.ts).
//
// Each value has one relation. What the relation misses at the known values, over its slope there, says how far
// its own value has to move. Moving one value changes the relations of the others a little, so what is left is
// read again. This never searches for a solution: it takes only one that is beside the known one, and gives up
// otherwise. Pure; zero DOM.

/** What the relation of each value misses, or undefined where one of them has no number. */
export type Misses = (values: readonly number[]) => readonly number[] | undefined;

/** How far each value may be off its solution. */
export type Tolerance = (value: number, index: number) => number;

/** The most that a value moves, and the move that its slope is read over, in tolerances. The tolerance is 1e-6
 *  of the size of a value, or of its range where that reaches zero. A value then moves by up to 2 % of that,
 *  for example 36 mV in a range from 0 to 1.8 V, and its slope is read over 0.1 %. */
const [FAR, SLOPE_OVER] = [20_000, 1000];

/** The largest move of a step is at most this part of the one before, so what is left after a step is at most
 *  as large as the step. The move of FAR is then used up after 15 steps. Two steps are almost always enough.
 *  Two voltages that carry the same current, as the tail and the mirror node of an OTA, can each change the
 *  relation of the other by as much as its own. The steps then shrink too slowly, and the caller searches. */
const SHRINKS = 0.5;

/** By how much the relation of each value changes with that value alone, at `values`. Undefined where one of
 *  them has no slope. */
export function slopesAt(
  values: readonly number[],
  misses: Misses,
  tolerance: Tolerance,
): readonly number[] | undefined {
  const here = misses(values);
  const slopes = values.map((value, i) => {
    const by = SLOPE_OVER * tolerance(value, i);
    const moved = here && misses(values.map((x, j) => (j === i ? x + by : x)));
    return moved ? (moved[i] - here[i]) / by : NaN;
  });
  return slopes.every((s) => Number.isFinite(s) && s !== 0) ? slopes : undefined;
}

/** The values beside `known` at which every relation holds, or undefined where steps along the slopes don't
 *  reach them. The last read is the one at these values. */
export function stepped(
  known: readonly number[],
  misses: Misses,
  slopes: readonly number[],
  tolerance: Tolerance,
): readonly number[] | undefined {
  /** The largest of some moves from `values`, in tolerances. */
  const size = (moves: readonly number[], values: readonly number[]): number =>
    Math.max(...moves.map((d, i) => Math.abs(d) / tolerance(values[i], i)));
  let values = known;
  for (let last = Infinity; ;) {
    const step = misses(values)?.map((miss, i) => -miss / slopes[i]);
    if (!step) return undefined;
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
