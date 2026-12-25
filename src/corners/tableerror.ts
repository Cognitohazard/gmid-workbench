// The table error: how far the results of a sheet can be off because its devices are read between
// the stored points of their tables.
//
// The sized design is held, as a corner check holds it, and evaluated on tables whose reads are
// shifted (sheet/tableshift.ts).
//
// The estimate only adds to a result. It never changes a number, a check or a verdict.
//
// Pure; zero DOM.

import type { ConditionKey, DeviceTable } from '../types';
import {
  OWN_DEVICE,
  devicesIn,
  rangeEndFinished,
  treeCheckResults,
  type CheckResult,
  type LinedSheet,
  type SheetBlockReport,
  type SheetDoc,
  type SheetRefIndex,
  type SheetResult,
} from '../sheet';
import { sizeDevice, type SizeQuery, type SizeResult } from '../device';
import { fixTable } from '../series';
import {
  errorOver,
  readAt,
  readsOf,
  runShifts,
  shifted,
  type DeviceRead,
  type ReadBetween,
  type ShiftedRun,
  type TableError,
  type TableErrorGap,
} from '../sheet/tableshift';
import { childPath } from '../sheet/types';
import {
  answered,
  evaluateHeld,
  heldAt,
  type HeldDesign,
  type HeldOptions,
  type Tables,
} from './held';
import type { CharacterizedDevice, ConditionRun, DeviceLookup } from './index';

/** The table error of a check: of each side, and of the margin between them. The margin has its own
 *  error, because the errors of the two sides can cancel or add. */
export interface CheckTableError {
  readonly lhs: TableError;
  readonly rhs: TableError;
  readonly margin: TableError;
}

/** The table errors at one point of a condition: its centre, or one end of the operating range. */
export interface PointTableErrors {
  /** The name of the range end. Absent at the centre. */
  readonly rangeEnd?: string;
  /** By name, and by block path and name for what a block reports: its outputs, its solved values
   *  and the operating point of its device (`tail.id`). */
  readonly values: Readonly<Record<string, TableError>>;
  /** By check id, and by block path and id for a check of a block. */
  readonly checks: Readonly<Record<string, CheckTableError>>;
  readonly reads: readonly ReadBetween[];
  readonly gaps: readonly TableErrorGap[];
}

/** What an estimate takes besides the sheet, its devices and the condition. */
export interface TableErrorOptions extends HeldOptions {
  /** Which points of the condition to estimate: its centre, or the ends of the operating range.
   *  Absent: all of them. A caller that shows the centre first asks for it alone. */
  readonly points?: 'centre' | 'ends';
}

// --- the shifted design ---------------------------------------------------------------------------

/** Every number of one evaluation that can carry an error, by the names PointTableErrors uses. */
function numbersOf(res: SheetResult): Map<string, number> {
  const out = new Map<string, number>();
  const put = (name: string, v: number): void => {
    if (Number.isFinite(v)) out.set(name, v);
  };
  for (const [name, v] of Object.entries(res.values)) put(name, v);
  const walk = (blocks: readonly SheetBlockReport[] | undefined, path: string): void => {
    for (const b of blocks ?? []) {
      const at = childPath(path, b.name);
      for (const from of [b.point, b.provides, b.solved])
        for (const [name, v] of Object.entries(from ?? {})) put(childPath(at, name), v);
      walk(b.blocks, at);
    }
  };
  walk(res.blocks, '');
  return out;
}

/** The two sides and the margin of every check of one evaluation that gave numbers. */
const marginsOf = (res: SheetResult): Map<string, CheckResult> =>
  new Map([...treeCheckResults(res)].filter(([, c]) => Number.isFinite(c.rawMargin)));

/** The error of each value, by name. */
const valueErrors = (
  axes: readonly (readonly ShiftedRun[])[],
  values: ReadonlyMap<string, number>,
): Record<string, TableError> =>
  Object.fromEntries(
    [...values].map(([name, v]) => [
      name,
      errorOver(axes, (r) => r.values.get(name)! - v, Math.abs(v)),
    ]),
  );

/** The table errors of the design at one point. */
function errorsAt(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  rangeEnd?: string,
): PointTableErrors {
  const at = rangeEnd === undefined ? {} : { rangeEnd };
  const stored = answered(evaluateHeld(design, set));
  if (!stored) return { ...at, ...nothing('no-answer') };
  const devices: DeviceRead[] = [];
  devicesIn(stored, (sizing, device) => {
    const table = design.tables.get(device);
    devices.push({ device, table, at: (axis) => readAt(sizing, axis) });
    return [];
  });
  const { reads, shifts, gaps: unmoved } = readsOf(devices);
  const values = numbersOf(stored);
  const checks = marginsOf(stored);
  const { axes, gaps } = runShifts(shifts, { values, checks }, (shift) => {
    const res = answered(evaluateHeld(design, set, (_, table) => shifted(table, shift)));
    return res && { values: numbersOf(res), checks: marginsOf(res) };
  });
  const checkError = ([id, c]: [string, CheckResult]): [string, CheckTableError] => {
    const [l, r] = [Math.abs(c.lhsValue), Math.abs(c.rhsValue)];
    const of = (key: 'lhsValue' | 'rhsValue' | 'rawMargin', scale: number): TableError =>
      errorOver(axes, (run) => run.checks.get(id)![key] - c[key], scale);
    return [
      id,
      { lhs: of('lhsValue', l), rhs: of('rhsValue', r), margin: of('rawMargin', Math.max(l, r)) },
    ];
  };
  return {
    ...at,
    values: valueErrors(axes, values),
    checks: Object.fromEntries([...checks].map(checkError)),
    reads,
    gaps: [...unmoved, ...gaps],
  };
}

const nothing = (why: 'no-design' | 'no-answer'): PointTableErrors => ({
  values: {},
  checks: {},
  reads: [],
  gaps: [{ why }],
});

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
 * that voltage moves. Pure.
 */
export function tableErrors(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base: ConditionKey = key,
  options: TableErrorOptions = {},
): PointTableErrors[] {
  const { run, design } = heldAt(doc, primaryDevice, key, deviceOf, refs, base, options);
  const asked = run.points.filter(
    ({ rangeEnd }) =>
      options.points === undefined || (options.points === 'centre') === (rangeEnd === undefined),
  );
  return asked.map(({ rangeEnd }): PointTableErrors => {
    const at = rangeEnd === undefined ? {} : { rangeEnd };
    if (!design) return { ...at, ...nothing('no-design') };
    const set = setAt(run, rangeEnd);
    return set ? errorsAt(design, set, rangeEnd) : { ...at, ...nothing('no-answer') };
  });
}

/** The values a point of a run is evaluated with: none at the centre, those of the range end at
 *  one. Undefined where the engine did not calculate the end, or calculated it only in part. */
function setAt(
  run: ConditionRun,
  rangeEnd: string | undefined,
): Readonly<Record<string, number>> | undefined {
  if (!run.result) return undefined;
  if (rangeEnd === undefined) return {};
  const end = run.result.rangeEnds?.find((e) => e.name === rangeEnd);
  return end && rangeEndFinished(end) ? end.set : undefined;
}

/** One number of a point, by its name in PointTableErrors. */
export type TableErrorOf =
  { readonly value: string } | { readonly check: string; readonly side: 'lhs' | 'rhs' | 'margin' };

/**
 * The device that causes most of one table error: the only one read between stored points of the
 * axis that gives most of it, or the one without which the least of the error remains, where that is
 * less than half. Undefined where there is no such device, for example where the errors of a matched pair cancel.
 *
 * It shifts one device at a time, so it costs one evaluation of the sized design for each device
 * read between stored points of the axis. `errors` is what tableErrors returned for the point.
 */
export function tableErrorDevice(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs: SheetRefIndex | undefined,
  base: ConditionKey,
  errors: PointTableErrors,
  of: TableErrorOf,
  options: TableErrorOptions = {},
): ReadBetween | undefined {
  const { most } = 'value' in of ? errors.values[of.value] : errors.checks[of.check][of.side];
  if (!most) return undefined;
  const reads = errors.reads.filter((r) => r.axis === most.axis);
  if (reads.length === 1) return reads[0];
  const { run, design } = heldAt(doc, primaryDevice, key, deviceOf, refs, base, options);
  const set = setAt(run, errors.rangeEnd);
  if (!design || !set) return undefined;
  const number = (tables?: Tables): number => {
    const res = answered(evaluateHeld(design, set, tables));
    if (!res) return NaN;
    if ('value' in of) return numbersOf(res).get(of.value) ?? NaN;
    const c = marginsOf(res).get(of.check);
    return c ? { lhs: c.lhsValue, rhs: c.rhsValue, margin: c.rawMargin }[of.side] : NaN;
  };
  const stored = number();
  const net = number((_, table) => shifted(table, most)) - stored;
  /** What remains of the error without the device: less than half of it, or it is not the cause. */
  let remains = Math.abs(net) / 2;
  let cause: ReadBetween | undefined;
  for (const r of reads) {
    const alone = number((d, table) => (d === r.device ? shifted(table, most) : table)) - stored;
    const without = Math.abs(net - alone);
    if (without < remains) [remains, cause] = [without, r];
  }
  return cause;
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
  const size = (
    table: DeviceTable,
  ): (Pick<ShiftedRun, 'values' | 'checks'> & { vgs: number }) | undefined => {
    try {
      const r = sizeDevice({ ...query, table: fixTable(table, { ...bias }) });
      const { gm, gm_id, id, W, vgs } = r;
      const all = Object.entries({ ...r.quantities, gm, gm_id, id, W, vgs, ...more?.(r) });
      return {
        vgs,
        values: new Map(all.filter(([, v]) => Number.isFinite(v))),
        checks: new Map(),
      };
    } catch {
      return undefined; // sizeDevice throws where the pair can't be met
    }
  };
  const { table, L } = query;
  const stored = size(table);
  if (!stored) return undefined;
  const at = (axis: string): number | undefined =>
    axis === 'l' ? L : axis === 'vgs' ? stored.vgs : bias[axis];
  const { reads, shifts, gaps: unmoved } = readsOf([{ device: OWN_DEVICE, table, at }]);
  const { axes, gaps } = runShifts(shifts, stored, (shift) => size(shifted(table, shift)));
  return { values: valueErrors(axes, stored.values), reads, gaps: [...unmoved, ...gaps] };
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
  const within = Math.abs(check.rawMargin) < errors.margin.error;
  if (!within || lhs || rhs) return { lhs, rhs, within };
  const left = errors.lhs.error >= errors.rhs.error;
  return { lhs: left, rhs: !left, within };
}
