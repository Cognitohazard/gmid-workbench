// The read beside vds = 0. Pure.
//
// The current, gm and gmb are zero at vds = 0. A curve through that zero can be off by a small current,
// and beside zero a small current is a large part of the whole. The table says more there: the current
// starts with the slope gds. So its curve takes that slope. gm is drawn through gm/ID, which is not zero:
// it starts at the slope of ln(gds) along vgs, because the current is gds times vds there. gmb and the
// slopes of gm keep the ratio to gm that they have at the next stored point.

import { UT } from '../constants';
import { lengthOf, sourceOf, strides, valueAt } from '../grid';
import { parabolaThrough, towardsInversion } from './slopes';
import type { Grid } from '../types';

/** Each quantity whose curve along vds is drawn beside vds = 0 through its value per unit of another
 *  quantity. The current starts with the slope gds, and gds is not zero there, so both are drawn through
 *  their own values. */
export const PER_BESIDE_ZERO: ReadonlyMap<string, string> = new Map([
  ['gm', 'id'],
  ['gmb', 'gm'],
  ['dgm', 'gm'],
  ['d2gm', 'gm'],
]);

/** How the axes of a stored grid lie around vds = 0, or undefined where it has no such point. */
function besideZero({ axes, shape }: Grid) {
  const step = strides(shape);
  const [dVds, dVgs] = ['vds', 'vgs'].map((name) => axes.findIndex((a) => a.name === name));
  const vds = axes[dVds]?.values;
  const vgs = axes[dVgs]?.values;
  const zero = vds?.indexOf(0) ?? -1;
  if (zero < 0 || vds.length < 2 || !vgs || vgs.length < 3) return undefined;
  const toNext = zero + 1 < vds.length ? 1 : -1;
  return {
    vgs,
    stepVgs: step[dVgs],
    /** Whether the stored point `at` is at vds = 0. */
    isZero: (at: number): boolean => Math.floor(at / step[dVds]) % vds.length === zero,
    /** From a point at vds = 0 to the same point at the next stored vds, and that vds [V]. */
    toNext: toNext * step[dVds],
    next: vds[zero + toNext],
  };
}

/** What the stored gds at vds = 0 says of the current at the next stored vds. */
export interface GdsAtZero {
  /** The next stored vds [V], as the table has it. */
  readonly next: number;
  /** From a point at vds = 0 to the same point at the next vds. */
  readonly toNext: number;
  /** The number of points at vds = 0 that carry a current at the next vds. */
  readonly points: number;
  /** Those of them whose gds does not fit that current. */
  readonly misfits: readonly number[];
}

const GDS_AT_ZERO = new WeakMap<Grid, GdsAtZero | null>();

/**
 * How the gds of a stored grid at vds = 0 fits its current at the next stored vds. Undefined for a grid with no
 * such points, no gds or no sweep of vgs. The channel conducts less as vds grows, so the current there is at
 * most gds times vds. It is least in weak inversion, where it is gds·UT·(1 - exp(-vds/UT)). A gds in another
 * unit, or a model with a current at vds = 0, is far outside of the two limits.
 */
export function gdsAtZero(grid: Grid): GdsAtZero | undefined {
  let known = GDS_AT_ZERO.get(grid);
  if (known === undefined) GDS_AT_ZERO.set(grid, (known = fitOf(grid) ?? null));
  return known ?? undefined;
}

function fitOf(grid: Grid): GdsAtZero | undefined {
  const beside = besideZero(grid);
  const id = grid.quantities.get('id');
  const gds = grid.quantities.get('gds');
  if (!beside || !id || !gds) return undefined;
  const { isZero, toNext, next } = beside;
  const v = Math.abs(next);
  const [least, most] = [(UT * (1 - Math.exp(-v / UT))) / 2, v * 1.1];
  let points = 0;
  const misfits: number[] = [];
  for (let at = 0; at < lengthOf(gds); at++) {
    if (!isZero(at)) continue;
    const current = Math.abs(valueAt(id, at + toNext));
    if (current === 0) continue;
    points++;
    const followed = current / valueAt(gds, at);
    if (!(followed >= least && followed <= most)) misfits.push(at);
  }
  return { next, toNext, points, misfits };
}

/** The step from vds = 0 to the next stored vds [V], where a stored grid holds what the curves across it start
 *  from: a gds at vds = 0 that fits the current at each point. Undefined where it does not. */
export function stepFromZero(grid: Grid): number | undefined {
  const known = sourceOf(grid)?.facts;
  if (known) return known.gdsFits.every(Boolean) ? nextToZero(grid) : undefined;
  const fit = gdsAtZero(grid);
  return fit && !fit.misfits.length ? Math.abs(fit.next) : undefined;
}

/** The size of the stored vds beside vds = 0 [V]. */
const nextToZero = (grid: Grid): number => Math.abs(besideZero(grid)!.next);

/** What the ratio of a quantity to its unit in PER_BESIDE_ZERO comes to at vds = 0, at the stored point
 *  `at` there. `next` is the same point at the next stored vds, where it comes to no value of its own. */
export type RatioAtZero = (key: string, at: number) => number | { readonly next: number };

/** The ratios at vds = 0 of a grid that holds what they need (stepFromZero). */
export function ratiosAtZero(grid: Grid): RatioAtZero {
  const { vgs, stepVgs, toNext } = besideZero(grid)!;
  const id = grid.quantities.get('id')!;
  const gds = grid.quantities.get('gds')!;
  return (key, at) => {
    const next = at + toNext;
    if (key !== 'gm') return { next };
    // The parabola through ln(gds) at three stored points of vgs: the one at `at` between its two
    // neighbours, or the last three at an end of the sweep.
    const k = Math.floor(at / stepVgs) % vgs.length;
    const mid = Math.min(Math.max(k, 1), vgs.length - 2);
    const y = (i: number): number => Math.log(valueAt(gds, at + (i - k) * stepVgs));
    const { slope, second } = parabolaThrough(
      [y(mid - 1), y(mid), y(mid + 1)],
      vgs[mid] - vgs[mid - 1],
      vgs[mid + 1] - vgs[mid],
    );
    // gm is a magnitude, so the slope is along the magnitude of vgs.
    const first = next - k * stepVgs;
    const way = towardsInversion(
      valueAt(id, first),
      valueAt(id, first + (vgs.length - 1) * stepVgs),
    );
    return way * (slope + second * (vgs[k] - vgs[mid]));
  };
}
