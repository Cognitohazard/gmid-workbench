// How far a read between two stored points of an axis can be off, estimated from the table alone.
//
// Leave a stored point out, read it back from the points around it, and compare with what the table
// holds there: the difference is the miss of that point. The read between two stored points spans a
// shorter gap than the one the missing point left, so its error is taken as a share of the miss. Along a
// voltage, a point near one end of its gap misses by little, because a read is exact at both ends, so the
// share is larger there. A shifted read moves every curve along one axis by that share of its own miss, and
// by nothing at a stored point. The change of a design evaluated on the shifted table estimates the error of its
// results. It is an estimate and not a bound: the error can be larger.
//
// That says how smooth a curve is at the stored points. Along the length, a compact model can have a
// kink at a stored length, and then its bend between two of them leaves no trace at either. So a verdict
// takes further shifts, which go as far as the curves on both sides of the interval allow.
//
// This file says which point is left out and which share of its miss counts. The curves are drawn,
// and moved, in index.ts.

import type { Axis } from '../types';
import { axisRead, locate, type AxisRead } from './axis';

/** What moves the curve inside an interval: the miss of the end of the interval nearer to zero
 *  (`near`) or of the other end (`far`), or the straight line between the two ends in place of the
 *  curve (`straight`). Near and far count from zero, so a table stored with signs and the same table
 *  stored as magnitudes are shifted alike. */
export type MarkShift = 'near' | 'far' | 'straight';

/** What a verdict takes besides. Along the length, the straight line through the two stored points below
 *  the interval (`below`) or above it (`above`) goes on into it, or the curve keeps the value of the
 *  stored point at its `lower` or its `upper` end. Those two also show the error between the only two
 *  stored points of vsb, because a quantity moves one way along it. */
export type VerdictShift = 'below' | 'above' | 'lower' | 'upper';

export type ShiftBy = MarkShift | VerdictShift;

/** One shift of a table: every curve along `axis`, moved in the same way. */
export interface Shift {
  readonly axis: string;
  readonly by: ShiftBy;
}

/** The axes along which a compact model is smooth, so the error of a read falls with the square of
 *  the step. Along the length a model has a kink at each edge of its length bins, and the error of a
 *  read across one falls in proportion to the step. */
const SMOOTH: ReadonlySet<string> = new Set(['vds', 'vsb', 'vgs']);

/** The widest step of vgs [V] whose reads need no estimate: up to it they are within 1 % on the
 *  tables this was measured on. */
const VGS_STEP = 0.04;

/** A stored point left out of its axis. */
export interface LeftOut {
  readonly j: number;
  /** The read of the point from the stored points around it. */
  readonly read: AxisRead;
  /** The share of the miss that moves the middle of the interval. */
  readonly share: number;
}

/** The error of a read a part `t` of the way from one stored point to the next one, as a part of the error in the
 *  middle. It is zero at both points. */
export const acrossGap = (t: number): number => 4 * t * (1 - t);

/** Whether the interval from stored point `i` has vds = 0 at one end. The current falls to zero there.
 *  Where the table has nothing to start its curve from (`fromZero`, see zerovds.ts), the miss of the
 *  other end says little about the read. */
const noStart = ({ name, values }: Axis, i: number, fromZero: boolean): boolean =>
  name === 'vds' && !fromZero && (values[i] === 0 || values[i + 1] === 0);

/**
 * The stored point that a shift by `by` leaves out in the interval from stored point `i`, or
 * undefined where it gives no shift: the first and the last point of an axis can't be read from
 * points on both sides.
 */
export function leftOut(
  axis: Axis,
  i: number,
  by: 'near' | 'far',
  fromZero: boolean,
): LeftOut | undefined {
  const { name, values } = axis;
  const last = values.length - 1;
  const h = values[i + 1] - values[i];
  // The allowance keeps the rounding of a step such as 0.36 - 0.32 from counting as wider.
  if (noStart(axis, i, fromZero) || (name === 'vgs' && h <= VGS_STEP * (1 + 1e-6)))
    return undefined;
  const j = (by === 'near') === values[0] + values[last] >= 0 ? i : i + 1;
  if (j === 0 || j === last) return undefined;
  const w = values[j + 1] - values[j - 1];
  const others = values.filter((_, k) => k !== j);
  // In the first and the last interval the curve has a neighbour on one side only, and is less
  // accurate there.
  const inside = i > 0 && i + 1 < last;
  const t = (values[j] - values[j - 1]) / w;
  const isSmooth = SMOOTH.has(name);
  return {
    j,
    read: axisRead(others, j - 1, t),
    share: (isSmooth && inside ? (h / w) ** 2 : h / w) / (isSmooth ? acrossGap(t) : 1),
  };
}

/** A coordinate that lies between two stored points of its axis. */
export interface Between {
  /** The two stored points around it. */
  readonly points: readonly [number, number];
  /** The shifts that move the read there. */
  readonly shifts: readonly MarkShift[];
  /** The further shifts that a verdict takes. */
  readonly forVerdict: readonly VerdictShift[];
  /** Why `shifts` is empty: the axis has only two points, or the coordinate is below the first step of
   *  vds and no shift estimates its error (`fromZero`). */
  readonly without?: 'two-points' | 'first-step';
}

/**
 * Where `x` lies between two stored points of `axis`, or undefined where its read needs no estimate:
 * at a stored point, at or past an end of the axis, and on a step of vgs that is small enough
 * (VGS_STEP). `fromZero` says whether a shift of the first step of vds is an estimate of its error, which
 * takes a table that holds what the curves across it start from (stepFromZero).
 */
export function betweenPoints(axis: Axis, x: number, fromZero = false): Between | undefined {
  const { name, values } = axis;
  const { i, w } = locate(values, x);
  if (w < 1e-9 || w > 1 - 1e-9) return undefined;
  const points = [values[i], values[i + 1]] as const;
  if (values.length === 2)
    return {
      points,
      shifts: [],
      forVerdict: name === 'vsb' ? ['lower', 'upper'] : [],
      without: 'two-points',
    };
  if (noStart(axis, i, fromZero))
    return { points, shifts: [], forVerdict: [], without: 'first-step' };
  const shifts: MarkShift[] = (['near', 'far'] as const).filter((by) =>
    leftOut(axis, i, by, fromZero),
  );
  if (SMOOTH.has(name)) return shifts.length ? { points, shifts, forVerdict: [] } : undefined;
  const beside: VerdictShift[] = [
    ...(i > 0 ? (['below'] as const) : []),
    ...(i + 2 < values.length ? (['above'] as const) : []),
  ];
  return { points, shifts: [...shifts, 'straight'], forVerdict: [...beside, 'lower', 'upper'] };
}

/** Each interval of `axis` that the coordinates from `a` to `b` go through, as betweenPoints reads it. */
export function betweenAlong(axis: Axis, a: number, b: number, fromZero: boolean): Between[] {
  const at = a === b ? [a] : middlesOf(axis.values, Math.min(a, b), Math.max(a, b));
  return at.flatMap((x) => betweenPoints(axis, x, fromZero) ?? []);
}

/** The middle of each interval between stored points that holds a part of the range from `lo` to `hi`. */
const middlesOf = (values: Float64Array, lo: number, hi: number): number[] =>
  Array.from(values.subarray(1), (v, i) => [values[i], v] as const)
    .filter(([from, to]) => from < hi && to > lo)
    .map(([from, to]) => (from + to) / 2);
