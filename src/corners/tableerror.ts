// The table error: how far the results of a sheet can be off because its devices are read between
// the stored points of their tables.
//
// The sized design is held at one condition, as a corner check holds it, and evaluated on tables whose reads
// are shifted (sheet/tableerror.ts).
//
// Pure; zero DOM.

import { sameCondition } from '../condition';
import type { ConditionKey, DeviceTable } from '../types';
import {
  hasDesign,
  isBelowError,
  rangeEndFinished,
  type CheckResult,
  type LinedSheet,
} from '../sheet';
import { sizeDevice, type SizeQuery, type SizeResult } from '../device';
import { fixTable } from '../series';
import { heldNodes, movedNodes } from '../sheet/loose';
import { inputMoves } from '../sheet/limithint';
import { weakValues } from '../sheet/weak';
import {
  changeWith,
  errorOf,
  atListed,
  errorsAt,
  noErrors,
  type CheckTableError,
  type PointRun,
  type PointTableErrors,
  type TableErrorOf,
} from '../sheet/tableerror';
import {
  causeOf,
  errorOver,
  shifted,
  shiftsOf,
  type DeviceSpan,
  type ReadBetween,
  type TableError,
} from '../sheet/tableshift';
import type { HeldDesign } from '../sheet/held';
import { heldAt, type HeldOptions } from './held';
import {
  designAt,
  solvedAgain,
  type CharacterizedDevice,
  type ConditionRun,
  type DeviceLookup,
} from './index';

export { noErrors } from '../sheet/tableerror';
export type { CheckTableError, PointTableErrors, TableErrorOf } from '../sheet/tableerror';

/** What an estimate takes besides the sheet, its devices and the condition. */
export interface TableErrorOptions extends HeldOptions {
  /** Which points of the condition to estimate: its centre, or the ends of the operating range.
   *  Absent: all of them. A caller that shows the centre first asks for it alone. */
  readonly points?: 'centre' | 'ends';
}

// --- the estimate ---------------------------------------------------------------------------------

/**
 * The table errors of a sheet at one condition: the design sized at `base` (at `key` itself, where
 * no base is given), as runConditions sizes it, and held at `key`. One entry for each point of that
 * condition's run, in the same order: the centre, then each end of the operating range.
 *
 * Widths and lengths are held, so they have no error of their own. The design's currents, node
 * voltages and results have one. An entry says in `gaps` what its errors leave out. Every error is
 * returned, however small; tableErrorMarks says which ones a reader is shown.
 *
 * It costs up to seven evaluations of the sized design for each point, beside one on the table as
 * stored. A design under an assumed voltage has its errors at the centre too, because nothing around
 * that voltage moves. Where the design has values without an answer, only a point whose verdict waits for
 * its errors (Compared.notCompared) has some. Pure.
 */
export function tableErrors(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  base: ConditionKey = key,
  options: TableErrorOptions = {},
): PointTableErrors[] {
  const { run, sized, design } = heldAt(doc, primaryDevice, key, deviceOf, base, {
    ...options,
    partly: true,
  });
  const isWhole = hasDesign(sized.result?.items ?? []);
  const { settings } = options;
  // A bias that follows would hide an error of its own transistor.
  const heldStill = ({ written, sized }: HeldDesign): HeldDesign =>
    designAt(written, sized, primaryDevice, key, deviceOf, settings, { gatesStay: true });
  /** The hints about the typed values of the design. */
  const typedHints = (
    { written, sized }: HeldDesign,
    except: ReadonlySet<string>,
  ): Pick<PointTableErrors, 'weak' | 'inputs'> => {
    const solved = solvedAgain(written, sized, primaryDevice, key, deviceOf, settings);
    const own = solved();
    const weak = own.solution ? weakValues(written, own.solution, except) : [];
    const inputs = inputMoves(written, own, (typed) => solved(typed).res);
    return { ...(weak.length ? { weak } : {}), ...(inputs.length ? { inputs } : {}) };
  };
  const asked = run.points.filter(
    ({ rangeEnd }) =>
      options.points === undefined || (options.points === 'centre') === (rangeEnd === undefined),
  );
  return asked.map(({ rangeEnd, verdict }): PointTableErrors => {
    const at = rangeEnd === undefined ? {} : { rangeEnd };
    if (!design || !(isWhole || verdict?.notCompared)) return { ...at, ...noErrors('no-design') };
    const point = pointOf(run, rangeEnd);
    if (!point) return { ...at, ...noErrors('no-answer') };
    const isDesignPoint = rangeEnd === undefined && sameCondition(key, base);
    const held = isDesignPoint ? heldNodes(heldStill(design)) : undefined;
    const noted = new Set(held?.loose.map(({ node }) => node));
    const moved = movedNodes(design, point);
    return {
      ...at,
      ...errorsAt(design, point),
      ...(held && { held }),
      ...(isDesignPoint ? typedHints(design, noted) : {}),
      ...(moved.length ? { moved } : {}),
    };
  });
}

/** What a run gave at a point. Undefined where the engine did not calculate the end. One that it calculated
 *  only in part counts where its verdict waits for the errors. */
function pointOf({ result }: ConditionRun, rangeEnd: string | undefined): PointRun | undefined {
  if (!result) return undefined;
  if (rangeEnd === undefined) return { ...result, set: {} };
  const end = result.rangeEnds?.find((e) => e.name === rangeEnd);
  return end && (rangeEndFinished(end) || end.verdict?.notCompared) ? end : undefined;
}

/**
 * The device that causes most of one table error, along the axis that gives most of it. Where several devices
 * that move together cause it, it is the one without which the least of the error remains, where that is less
 * than half. Undefined where there is no such device, for example where the errors of a matched pair cancel.
 *
 * It shifts one of these devices at a time, so it costs one evaluation of the sized design for each of them.
 * `errors` is what tableErrors returned for the point.
 */
export function tableErrorDevice(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  base: ConditionKey,
  errors: PointTableErrors,
  of: TableErrorOf,
  options: TableErrorOptions = {},
): ReadBetween | undefined {
  const { most } = errorOf(errors, of);
  if (!most?.mostly) return undefined;
  const { axis, mostly } = most;
  const reads = errors.reads.filter((r) => r.axis === axis && mostly.devices.includes(r.device));
  if (reads.length === 1) return reads[0];
  const { run, design } = heldAt(doc, primaryDevice, key, deviceOf, base, {
    ...options,
    partly: true,
  });
  const shown = pointOf(run, errors.rangeEnd);
  if (!design || !shown) return undefined;
  const point = errors.listed === undefined ? shown : atListed(shown, errors.listed);
  const change = changeWith(design, point, of, { axis, by: mostly.by });
  return causeOf(change(mostly.devices), reads, ({ device }) => change([device]));
}

/**
 * The table errors of one transistor sized by itself (sizeDevice): of each quantity it reports, and
 * of `W`. The two quantities that size it and its length are held, so the width has an error here,
 * where a sheet holds the width and its current has one. `query.table` is the whole table, and
 * `bias` is the coordinate of each axis that the sizing takes as given, for example vds and vsb.
 * `more` gives each number that the caller calculates from a sized transistor, by its name, for
 * example its noise, and those get an error too. Undefined where the transistor can't be sized.
 */
export function sizingTableErrors(
  query: SizeQuery,
  bias: Readonly<Record<string, number>>,
  more?: (sized: SizeResult) => Readonly<Record<string, number>>,
): Pick<PointTableErrors, 'values' | 'reads' | 'gaps'> | undefined {
  const size = (table: DeviceTable): { vgs: number; values: Map<string, number> } | undefined => {
    try {
      const r = sizeDevice({ ...query, table: fixTable(table, { ...bias }) });
      const { gm, gm_id, id, W, vgs } = r;
      const all = Object.entries({ ...r.quantities, gm, gm_id, id, W, vgs, ...more?.(r) });
      return { vgs, values: new Map(all.filter(([, v]) => Number.isFinite(v))) };
    } catch {
      return undefined; // sizeDevice throws where the pair can't be met
    }
  };
  const { table, L } = query;
  const stored = size(table);
  if (!stored) return undefined;
  const at = (axis: string): number | undefined =>
    axis === 'l' ? L : axis === 'vgs' ? stored.vgs : bias[axis];
  const device: DeviceSpan = { device: '', table, closest: at, other: at };
  const { axes, reads, gaps } = shiftsOf([device], false);
  const runs = axes.map(({ table: of, axis, marks, devices }) => ({
    table: of,
    axis,
    devices,
    runs: [...marks].map((by) => ({ by, numbers: size(shifted(table, { axis, by }))?.values })),
  }));
  const error = (name: string, v: number): TableError =>
    errorOver(runs, (moved) => (moved?.get(name) ?? NaN) - v, Math.abs(v), gaps.marks);
  const errors = [...stored.values].map(([name, v]) => [name, error(name, v)] as const);
  const lost = runs.filter((a) => a.runs.some(({ numbers }) => !numbers));
  return {
    values: Object.fromEntries(errors),
    reads,
    gaps: [...gaps.marks, ...lost.map(({ axis }) => ({ why: 'no-result', axis }) as const)],
  };
}

// --- the marks ------------------------------------------------------------------------------------

/** A number is marked where its table error is over this share of it. */
export const TABLE_ERROR_LIMIT = 0.01;

/** A table error as a share of its number. The error of a number in dB is a ratio: 0.1 dB is 1.2 %,
 *  whatever the number. */
export const tableErrorShare = (value: number, { error }: TableError, unit?: string): number =>
  unit === 'dB' ? 10 ** (error / 20) - 1 : error === 0 ? 0 : error / Math.abs(value);

/** Whether a number is marked with its table error. `unit` is the unit the number is in. */
export const tableErrorMarked = (value: number, error: TableError, unit?: string): boolean =>
  tableErrorShare(value, error, unit) > TABLE_ERROR_LIMIT;

/** Where a check is marked with its table error. */
export interface TableErrorMarks {
  readonly lhs: boolean;
  readonly rhs: boolean;
  /** The margin is smaller than its own table error, so the table can't decide the check. */
  readonly within: boolean;
}

/**
 * Where a check is marked: each side by its own error, as any number is, and, where the margin is
 * smaller than its table error, at least the side with the larger error. The status of the check
 * and the verdict stay as they are.
 */
export function tableErrorMarks(
  check: Pick<CheckResult, 'lhsValue' | 'rhsValue' | 'rawMargin'>,
  errors: CheckTableError,
  unit?: string,
): TableErrorMarks {
  const lhs = tableErrorMarked(check.lhsValue, errors.lhs, unit);
  const rhs = tableErrorMarked(check.rhsValue, errors.rhs, unit);
  const within = isBelowError(check.rawMargin, errors.margin);
  if (!within || lhs || rhs) return { lhs, rhs, within };
  const left = errors.lhs.error >= errors.rhs.error;
  return { lhs: left, rhs: !left, within };
}
