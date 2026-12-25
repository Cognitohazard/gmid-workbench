// A sized design at every corner, as one table: a row for each condition, a column for each point of
// the operating range, and in each cell what decides the corner. The verdicts, the misses and the
// margins are those of the runs, read by the rules in ./index. Nothing is calculated here except the
// full result at one corner (resultAt).
//
// Pure; zero DOM.

import type { ConditionKey } from '../types';
import type { SheetDoc, SheetRefIndex, SheetResult } from '../sheet';
import type { LinedSheet } from '../sheet/lines';
import type { SizedVerdict } from '../sheet/states';
import { marginOf, rangePoints, type NamedMargin } from '../sheet/types';
import { evaluateHeld } from '../sheet/held';
import { heldAt, type HeldOptions } from './held';
import {
  missedChecks,
  pointCheck,
  pointTightest,
  uniqueRuns,
  type CharacterizedDevice,
  type ConditionRun,
  type DeviceLookup,
  type PointAt,
} from './index';

/** The value of one axis in a column: its low end, its high end, or its value at the design point. */
export interface ColumnAxis {
  readonly param: string;
  /** Absent in the column of the design point. */
  readonly end?: 'lo' | 'hi';
  /** Absent where no run gives the axis a value. */
  readonly value?: number;
}

/** One point of the operating range. */
export interface CornerColumn {
  /** The name of the range end. The column of the design point has none. */
  readonly rangeEnd?: string;
  /** Each axis in document order. Empty where the sheet has no axes, and at a named range end, which
   *  is no corner of the axes. */
  readonly axes: readonly ColumnAxis[];
}

/** One corner: a condition, at one point of the operating range. */
export interface CornerCell extends PointAt {
  /** The place of the point in the `points` of its run. */
  readonly index: number;
  /** What the design is at the corner. Absent where the engine did not calculate it. */
  readonly verdict?: SizedVerdict;
  /** The check that the cell names, with its margin. At a corner that does not comply, it is the
   *  critical check that fails worst. At one that complies, it is the tightest requirement, or the
   *  tightest physical check where no requirement has a margin. Absent where there is none. */
  readonly check?: NamedMargin;
  /** The number of critical checks that fail at the corner. */
  readonly fails: number;
}

/** One condition, with a cell for each column. */
export interface CornerRow {
  readonly key: ConditionKey;
  /** `sized` at the condition where the design is sized. */
  readonly design: ConditionRun['design'];
  readonly cells: readonly CornerCell[];
}

/** A design at every corner that its runs checked. */
export interface CornerTable {
  readonly columns: readonly CornerColumn[];
  readonly rows: readonly CornerRow[];
}

/** The critical checks that fail at one point of a run, the one to name first. A width is as small at
 *  every corner, so pointCheck names another check before it where the design is not sized. */
function failsAt(run: ConditionRun, index: number): NamedMargin[] {
  const fails = missedChecks([{ ...run, points: [run.points[index]] }]).flatMap((m) =>
    m.critical && m.fails
      ? [{ id: [...m.ref.path, m.ref.name].join('.'), ...marginOf(m.fails) }]
      : [],
  );
  const first = pointCheck(run, index)?.id;
  return fails.sort((a, b) => Number(b.id === first) - Number(a.id === first));
}

function cellOf(run: ConditionRun, index: number): CornerCell {
  const { rangeEnd, verdict } = run.points[index];
  const fails = failsAt(run, index);
  const check = fails[0] ?? pointTightest(run, index) ?? pointCheck(run, index);
  return {
    key: run.key,
    ...(rangeEnd === undefined ? {} : { rangeEnd }),
    index,
    ...(verdict ? { verdict: verdict.verdict } : {}),
    ...(check ? { check } : {}),
    fails: fails.length,
  };
}

/** The columns of a set of runs, each with its place in the points of a run. The ends of the first
 *  axis are slowest (rangePoints), so the first half of the corners has its low end and the second half
 *  its high end. The design point stands between them. A named range end is no corner of the axes, so
 *  it comes last. */
function columnsOf(runs: readonly ConditionRun[]): (CornerColumn & { index: number })[] {
  // The designer types the value of an axis and its two ends, so each condition has the same ones. A
  // condition that was not run gives none.
  const typed = (read: (run: ConditionRun) => number | undefined): { value?: number } => {
    const value = runs.map(read).find((v) => Number.isFinite(v));
    return value === undefined ? {} : { value };
  };
  const [centre, ...ends] = runs[0].points.map(({ rangeEnd, corner = [] }, index) => ({
    index,
    ...(rangeEnd === undefined ? {} : { rangeEnd }),
    axes: corner.map(({ param, end }, k): ColumnAxis => ({
      param,
      end,
      ...typed((run) => run.points[index]?.corner?.[k]?.value),
    })),
  }));
  const corners = ends.filter((c) => c.axes.length);
  const design = (corners[0]?.axes ?? []).map(({ param }): ColumnAxis => ({
    param,
    ...typed((run) => run.result?.values[param]),
  }));
  const half = corners.length / 2;
  return [
    ...corners.slice(0, half),
    { ...centre, axes: design },
    ...corners.slice(half),
    ...ends.filter((c) => !c.axes.length),
  ];
}

/**
 * A sized design at every corner of its runs: what a screen or a script shows as one table. `runs` is
 * what runConditions returns. A row stands for a condition, in the order of the runs, and a column for a
 * point of the operating range, from the low end to the high end with the design point between them.
 * The number of compliant cells is `checkedPoints.compliant` of aggregateConditionRuns.
 */
export function cornerTable(runs: readonly ConditionRun[]): CornerTable {
  const unique = uniqueRuns(runs);
  if (!unique.length) return { columns: [], rows: [] };
  const columns = columnsOf(unique);
  return {
    columns: columns.map(({ index: _, ...column }) => column),
    rows: unique.map((run) => ({
      key: run.key,
      design: run.design,
      cells: columns.map(({ index }) => cellOf(run, index)),
    })),
  };
}

/**
 * The full result of a sized design at one corner: every value, device and check of the sheet there,
 * with the sizes of the design. A run keeps the full result of each condition and only the checks and
 * the found values of each range end. So a range end is evaluated once more, as its run evaluated it.
 *
 * Undefined where the engine did not calculate the corner. pointReason says why.
 */
export function resultAt(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  { key, rangeEnd }: PointAt,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base: ConditionKey = key,
  options: HeldOptions = {},
): SheetResult | undefined {
  const { run, design } = heldAt(doc, primaryDevice, key, deviceOf, refs, base, options);
  if (rangeEnd === undefined) return run.points[0].verdict && run.result;
  const end = run.result?.rangeEnds?.find((e) => e.name === rangeEnd);
  // An end whose own entry gives no value has a verdict and was not evaluated.
  const sets = Object.keys(rangePoints(doc).find((p) => p.name === rangeEnd)?.set ?? {});
  const isEvaluated = end?.verdict && sets.every((param) => Object.hasOwn(end.set, param));
  return design && isEvaluated ? evaluateHeld(design, end.set) : undefined;
}
