// Which operating point the line under the title speaks of: the first one that has others beside it, and the first
// one that the circuit leaves by itself.

import { pointsText, type ConditionRun, type PointsText } from '@gmid/mostab-core';
import type { ErrorPoint } from './errorHost.svelte';

/** What the line and its list say of the operating points of the design. */
export interface PointsShown {
  /** The points that KCL permits at one condition, in words, with where that is. */
  readonly several?: {
    readonly at: ErrorPoint;
    readonly isShown: boolean;
    readonly text: PointsText;
  };
  /** Where the circuit leaves the point that the sheet shows. */
  readonly leftAt?: ErrorPoint;
  /** That is the point whose others the list has. */
  readonly isSame: boolean;
}

export function pointsShown(runs: readonly ConditionRun[]): PointsShown {
  const all = runs.flatMap(({ key, result }) =>
    result
      ? [
          { at: { key }, of: result },
          ...(result.rangeEnds ?? []).map((e) => ({ at: { key, rangeEnd: e.name }, of: e })),
        ]
      : [],
  );
  const has = all.filter(({ of }) => of.operatingPoints);
  // A point that nothing chooses leaves the verdict open, so the line speaks of it first.
  const several = has.find(({ of }) => of.operatingPoints!.shown === undefined) ?? has[0];
  const left = all.find(({ of }) => of.leavesPoint === true);
  return {
    ...(several
      ? {
          several: {
            at: several.at,
            isShown: several.of.operatingPoints!.shown !== undefined,
            text: pointsText(several.of.operatingPoints!, several.of.leavesPoint === true),
          },
        }
      : {}),
    ...(left ? { leftAt: left.at } : {}),
    isSame: !!left && left === several,
  };
}
