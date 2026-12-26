// The slopes of gm along vgs at the stored points of a table. Pure.
//
// A parabola through gm/ID at a stored point and at one stored point on each side gives its first and
// its second slope there. SLOPES_OF_GM turns them into the slopes of gm.

import { SLOPES_OF_GM } from '../namespace';
import { strides, valueAt } from '../grid';
import type { Grid, GridColumns, GridHeader } from '../types';

/** How far the point on each side is meant to be [V]. A table holds about six digits, so points much
 *  closer than this show its rounding in the second slope. Points much further off miss the curve. */
const REACH = 0.025;
/** The least distance of a point at the end of the table, as a share of REACH. */
const LEAST = 0.6;
/** The widest step of vgs [V] on which the slopes count as exact. */
export const WIDEST_SLOPE_STEP = 0.05;
/** The allowance for the rounding of a step such as 0.35 - 0.325, as a share of it. */
const ROUNDING = 1e-6;

/** The stored points on the two sides of a point, by their index along vgs. */
interface Sides {
  readonly below: number;
  readonly above: number;
}

/** The point on one side of point `k`, in the direction `way`: the one whose distance is nearest to
 *  REACH, and of two that are equally near the closer one. Undefined where the table ends before. */
function side(vgs: Float64Array, k: number, way: 1 | -1): number | undefined {
  const held = (i: number): boolean => i >= 0 && i < vgs.length;
  const far = (i: number): number => Math.abs(vgs[i] - vgs[k]);
  const off = (i: number): number => Math.abs(far(i) - REACH);
  let i = k + way;
  if (!held(i)) return undefined;
  while (held(i + way) && off(i + way) < off(i) - ROUNDING * REACH) i += way;
  return held(i + way) || far(i) >= LEAST * REACH * (1 - ROUNDING) ? i : undefined;
}

/** The sides of each point of `vgs`, undefined for a point too close to an end of it. */
const sidesOf = (vgs: Float64Array): readonly (Sides | undefined)[] =>
  Array.from(vgs, (_, k) => {
    const [below, above] = [side(vgs, k, -1), side(vgs, k, 1)];
    return below === undefined || above === undefined ? undefined : { below, above };
  });

/** The slopes of gm that a read of a stored grid gives beside its columns. An axis whose values are not
 *  read yet counts as swept. */
export function slopesGiven({ axes, quantities }: GridColumns): string[] {
  const swept = axes.some((a) => a.name === 'vgs' && (a.values?.length ?? Infinity) > 2);
  if (!swept || !quantities.has('gm') || !quantities.has('id')) return [];
  return [...SLOPES_OF_GM.keys()].filter((key) => !quantities.has(key));
}

/** Whether the read calculates `key` on a stored grid, as a slope of gm. */
export const isSlopeOf = (grid: GridColumns, key: string): boolean =>
  SLOPES_OF_GM.has(key) && slopesGiven(grid).includes(key);

/** The widest step of vgs [V] of a stored grid whose slopes of gm the read calculates, where it is too
 *  wide for them. */
export function wideStep(grid: GridHeader): number | undefined {
  if (!slopesGiven(grid).length) return undefined;
  const { values } = grid.axes.find((a) => a.name === 'vgs')!;
  const widest = values.reduce((w, v, i) => (i ? Math.max(w, v - values[i - 1]) : w), 0);
  return widest > WIDEST_SLOPE_STEP * (1 + ROUNDING) ? widest : undefined;
}

/** The end of the vgs sweep that leaves a point without a slope of gm. */
export interface SlopeEnd {
  readonly end: 'low' | 'high';
  /** The gate voltage at that end [V]. */
  readonly at: number;
}

/** The end of the vgs sweep of a stored grid to which `vgs` is too close for a slope of gm that the
 *  read calculates. */
export function slopeEnd(grid: Grid, vgs: number): SlopeEnd | undefined {
  if (!slopesGiven(grid).length) return undefined;
  const { values } = grid.axes.find((a) => a.name === 'vgs')!;
  const sides = sidesOf(values);
  const inside = values.filter((_, k) => sides[k]);
  if (vgs >= inside[0] && vgs <= inside[inside.length - 1]) return undefined;
  const [low, high] = [values[0], values[values.length - 1]];
  return vgs - low < high - vgs ? { end: 'low', at: low } : { end: 'high', at: high };
}

/** The parabola through three points that are `ha` and `hb` apart: its slope at the middle one, and its second
 *  slope, which is the same everywhere. */
export function parabolaThrough(
  [a, b, c]: readonly [number, number, number],
  ha: number,
  hb: number,
): { readonly slope: number; readonly second: number } {
  const [da, db] = [(b - a) / ha, (c - b) / hb];
  return { slope: (hb * da + ha * db) / (ha + hb), second: (2 * (db - da)) / (ha + hb) };
}

/** The direction in which the magnitude of vgs grows along a sweep of it, from the current at its first and at
 *  its last point. A table of a PMOS with signs has its strong inversion at the lowest vgs. */
export const towardsInversion = (first: number, last: number): 1 | -1 => (first > last ? -1 : 1);

/** A slope of gm, `key`, at the stored point `at` of a grid, for each siemens of gm. NaN where the
 *  table gives none. */
export type SlopeAt = (key: string, at: number) => number;

export function slopesAt(grid: Grid): SlopeAt {
  const d = grid.axes.findIndex((a) => a.name === 'vgs');
  const vgs = grid.axes[d].values;
  const step = strides(grid.shape)[d];
  const sides = sidesOf(vgs);
  const id = grid.quantities.get('id')!;
  const gm = grid.quantities.get('gm')!;
  // One line of vgs, kept from one call to the next: where it starts, gm per ampere at each point,
  // and which way vgs goes toward strong inversion.
  let line = -1;
  const q = new Float64Array(vgs.length);
  let way = 1;
  return (key, at) => {
    const k = Math.floor(at / step) % vgs.length;
    const s = sides[k];
    if (!s) return NaN;
    const first = at - k * step;
    if (first !== line) {
      line = first;
      for (let i = 0; i < q.length; i++)
        q[i] = valueAt(gm, first + i * step) / valueAt(id, first + i * step);
      // gm is a magnitude, so its slope is along the magnitude of vgs.
      way = towardsInversion(valueAt(id, first), valueAt(id, first + (vgs.length - 1) * step));
    }
    const { slope, second } = parabolaThrough(
      [q[s.below], q[k], q[s.above]],
      vgs[k] - vgs[s.below],
      vgs[s.above] - vgs[k],
    );
    return SLOPES_OF_GM.get(key)!(q[k], way * slope, second);
  };
}
