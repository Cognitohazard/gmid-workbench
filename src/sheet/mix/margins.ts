// How far a real design is inside each of its limits, at every place where it is checked, and how this moves with each
// value of the design. Pure; zero DOM.

import { CUT, type Conditions } from '../conditions';
import type { Ranges } from '../divide';
import { apartBy } from '../quantity';
import { WIDE_TOLERANCE, type Aim, type Places } from './places';

/** The margin that the small steps give to a target, as a part of it. The normal calculation of a sheet finds its voltages
 *  by itself, so its numbers differ a little. */
const TARGET_MARGIN = 1e-3;
/** The same for what only has to hold, in volts where it is compared with zero. */
const LIMIT_MARGIN = 1e-4;
/** The end of a typed range is where a choice has its whole margin. The common search finds a value only to CUT.narrow, so
 *  a value at the end still counts. */
const RANGE_MARGIN = 2 * CUT.narrow;
/** A size that the sheet doesn't limit stays this far inside the range that is searched for it. So it is still found there
 *  after the next step. */
const INSIDE = 0.02;
/** The range of such a size is at least this wide, which is a factor of 5e8. */
const UNLIMITED = 1;

/** What is missing at a limit that has to hold first counts this many times as much as at the others. */
export const STRICT = 100;

/** Half of the margin that a limit should have is enough. */
const ENOUGH = 0.5;

/** How far a design is inside one limit. */
export interface Margin {
  /** What is limited, for a message: the place and the limit, or the place of a value with a range. */
  readonly of: { readonly place: number; readonly aim: Aim } | { readonly value: number };
  /** In logarithms where both sides are above zero, as a part of the limit otherwise, and in volts for a region. It is
   *  below zero where the design misses the limit. */
  readonly by: number;
  /** What it should be. */
  readonly whole: number;
  /** What is enough of it. */
  readonly enough: number;
  /** How much a part that is missing here counts beside the same part at another limit. */
  readonly weight: number;
  /** How far the design is from a limit that it misses, as a part of the larger side. Zero where it is met. */
  readonly apart: number;
  /** How it moves with each value. */
  readonly slopes: Float64Array;
}

/** The margins of a design to all its limits. `ranges` are those of the choices. Undefined where a limit can't be read at
 *  the design. */
export function marginsAt(
  places: Places,
  ranges: Ranges,
  design: Float64Array,
): readonly Margin[] | undefined {
  const { all, starts, problem } = places;
  const count = design.length;
  const out: Margin[] = [];
  for (const [place, { conditions, targets, limits, regions }] of all.entries()) {
    const own = conditions.names.length;
    const read = conditions.expressionsAt(design.subarray(starts[place], starts[place] + own));
    for (const [aims, most, isVolts] of [
      [targets, TARGET_MARGIN, false],
      [limits, LIMIT_MARGIN, false],
      [regions, LIMIT_MARGIN, true],
    ] as const)
      for (const aim of aims) {
        const sides = [read(aim.left), read(aim.right)];
        const [left, right] = sides.map((side) => ('why' in side ? undefined : side));
        if (!left || !right) return undefined;
        const [a, b] = [left, right].map(({ value: [low, high] }) => (low + high) / 2);
        const isLog = a > 0 && b > 0 && !isVolts;
        const way = aim.op === '>=' ? 1 : -1;
        const size = isVolts ? 1 : Math.abs(b) || 1;
        const [perA, perB] = isLog ? [1 / a, 1 / b] : [1 / size, 1 / size];
        const slopes = new Float64Array(count);
        for (let i = 0; i < own; i++) {
          const along = ({ slope }: typeof left): number =>
            ((slope[2 * i] ?? 0) + (slope[2 * i + 1] ?? 0)) / 2;
          slopes[starts[place] + i] = way * (along(left) * perA - along(right) * perB);
        }
        const by = way * (isLog ? Math.log(a / b) : (a - b) * perA);
        const whole = Math.min(most, (aim.share * WIDE_TOLERANCE) / 2);
        const apart = way * (b - a) > 0 ? apartBy(a, b) : 0;
        out.push({
          ...{ of: { place, aim }, by, whole, enough: ENOUGH * whole },
          ...{ weight: 1, apart, slopes },
        });
      }
  }
  const sizes = new Set(all.flatMap(({ conditions }, place) => sizesIn(conditions, starts[place])));
  for (const [i, { low, high }] of problem.values.entries())
    for (const [way, end, most] of [
      [1, ranges.low[i], low],
      [-1, ranges.high[i], high],
    ]) {
      const isTyped = end !== most;
      if (!isTyped && !(sizes.has(i) && high - low >= UNLIMITED)) continue;
      const slopes = new Float64Array(count);
      slopes[i] = way;
      const whole = isTyped ? RANGE_MARGIN : INSIDE;
      const by = way * (design[i] - end) + (isTyped ? RANGE_MARGIN : 0);
      out.push({
        ...{ of: { value: i }, by, whole, enough: ENOUGH * whole },
        ...{ weight: isTyped ? 1 : STRICT, apart: Math.max(-by, 0), slopes },
      });
    }
  return out;
}

/** The values that stand for a positive number, such as a width or a current. `start` is the place of the first value. */
const sizesIn = ({ names, written }: Conditions, start: number): readonly number[] =>
  names.flatMap((id, i) => {
    const by = written.unknowns.standsFor(id);
    return 'isLog' in by && by.isLog ? [start + i] : [];
  });

/** What the goal of the sheet makes small, at a design. */
export interface Goal {
  /** The logarithm of it. */
  readonly ln: number;
  /** How it moves with each value. */
  readonly slopes: Float64Array;
}

/** The goal at a design. Undefined where it can't be read there, or isn't above zero. */
export function goalAt({ all, small }: Places, design: Float64Array): Goal | undefined {
  const [{ conditions }] = all;
  const own = conditions.names.length;
  const read = conditions.expressionsAt(design.subarray(0, own));
  const slopes = new Float64Array(design.length);
  let ln = 0;
  for (const said of small) {
    const at = read(said);
    if ('why' in at) return undefined;
    const size = (at.value[0] + at.value[1]) / 2;
    if (!(size > 0)) return undefined;
    ln += Math.log(size);
    for (let i = 0; i < own; i++)
      slopes[i] += ((at.slope[2 * i] ?? 0) + (at.slope[2 * i + 1] ?? 0)) / 2 / size;
  }
  return { ln, slopes };
}

/** Whether a limit is a requirement of the sheet. The others are what the circuit has to keep, and the typed ranges. */
export const isRequirement = ({ of }: Margin, { all }: Places): boolean =>
  'aim' in of && all[of.place].targets.includes(of.aim);

/** By how much a design misses what is enough. */
export const lackOf = ({ by, enough, weight }: Margin): number => weight * (enough - by);

/** By how much a design misses what is enough, at the limit that it misses most. */
export const missOf = (margins: readonly Margin[]): number =>
  margins.reduce((most, margin) => Math.max(most, lackOf(margin)), 0);

/** The limit that a design misses most beside some others, by its number. Undefined where it misses no other one. */
export const worstBeside = (
  margins: readonly Margin[],
  others: ReadonlyMap<number, unknown>,
): number | undefined =>
  margins.reduce<number | undefined>((at, margin, i) => {
    const most = at === undefined ? 0 : lackOf(margins[at]);
    return !others.has(i) && lackOf(margin) > most ? i : at;
  }, undefined);
