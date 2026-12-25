// How far a number of a sheet can be off because its transistors are read between the stored points of
// their tables. The design is calculated again on tables whose reads are shifted along one axis at a
// time (read/shift.ts). The change of a number is its error from that axis, and the axes add. One shift
// moves every quantity of every transistor together, so errors that cancel in the circuit cancel here
// too. It is an estimate: the real error can be smaller or larger.
//
// A mark beside a number takes the shifts that say how smooth the table is at its stored points. A proof
// that no design exists takes more (ProofShift), because it has to hold on every table that the stored
// points allow. Pure; zero DOM.

import { MARGIN_SNAP_REL } from '../constants';
import {
  betweenAlong,
  betweenPoints,
  shiftedGrid,
  stepFromZero,
  type Between,
  type Shift,
  type ShiftBy,
} from '../read';
import type { DeviceTable } from '../types';
import type { CheckResult, SizingReport } from './types';

/** The table error of one number. */
export interface TableError {
  /** The estimate, in the unit of the number, at least 0. A change that is rounding noise
   *  (MARGIN_SNAP_REL) counts as 0. */
  readonly error: number;
  /** The axis that gives most of it, and the shift of that axis that does. Absent where the error
   *  is 0. */
  readonly most?: Shift;
}

/** A device read between two stored points of an axis of its table. */
export interface ReadBetween {
  /** The block path of the device, or `givens` for the sheet's own. */
  readonly device: string;
  readonly axis: string;
  readonly at: number;
  /** The two stored points around it. */
  readonly points: readonly [number, number];
}

/** What the table error of a point leaves out, and why. */
export type TableErrorGap =
  /** The sheet has no sized design, so there is no number to estimate the error of. */
  | { readonly why: 'no-design' }
  /** The point has no answer: the sized design was not evaluated there, or gave no result. */
  | { readonly why: 'no-answer' }
  /** The axis of this table has two stored points, and the estimate needs three. */
  | {
      readonly why: 'two-points';
      readonly axis: string;
      readonly table: string;
      readonly devices: readonly string[];
    }
  /** These devices are read between vds = 0 and the first stored point after it, `step`. The
   *  estimate was not tested there. */
  | {
      readonly why: 'first-step';
      readonly axis: string;
      readonly step: number;
      readonly devices: readonly string[];
    }
  /** The sized design gives no result on a table shifted along this axis. */
  | { readonly why: 'no-result'; readonly axis: string };

/** The coordinate a sized device is read at along each axis of its table. */
export function readAt(s: SizingReport, axis: string): number | undefined {
  if (axis === 'l') return s.L;
  if (axis === 'vgs') return s.vgs;
  // A diode-connected device is read where its drain voltage is its gate voltage.
  return s.bias?.[axis] ?? (axis === 'vds' ? s.vgs : undefined);
}

/** A table with each shift it has been read with. One table object per shift, so that what the
 *  engine keeps for a table serves every estimate that reads it. */
const SHIFTED = new WeakMap<DeviceTable, Map<string, DeviceTable>>();
export function shifted(table: DeviceTable, shift: Shift): DeviceTable {
  let by = SHIFTED.get(table);
  if (!by) SHIFTED.set(table, (by = new Map()));
  const name = `${shift.axis} ${shift.by}`;
  let out = by.get(name);
  if (!out) by.set(name, (out = { ...table, grid: shiftedGrid(table.grid, shift) }));
  return out;
}

/** The numbers of the design on tables with one shift. */
export interface ShiftedRun {
  readonly shift: Shift;
  readonly values: ReadonlyMap<string, number>;
  readonly checks: ReadonlyMap<string, CheckResult>;
}

/** The error of one number, from its change in each run: its largest change along each axis, and the
 *  axes add. `axes` has the runs of each axis, and `scale` is the size the number is taken from. */
export function errorOver<R extends { readonly shift: Shift }>(
  axes: readonly (readonly R[])[],
  change: (run: R) => number,
  scale: number,
): TableError {
  let error = 0;
  let most: { readonly shift: Shift; readonly by: number } | undefined;
  for (const runs of axes) {
    const [first, ...rest] = runs.map((r) => ({ shift: r.shift, by: Math.abs(change(r)) }));
    const largest = rest.reduce((a, b) => (b.by > a.by ? b : a), first);
    error += largest.by;
    if (!most || largest.by > most.by) most = largest;
  }
  return most && error > MARGIN_SNAP_REL * scale ? { error, most: most.shift } : { error: 0 };
}

/** A device that is read from its table: its block path, and its coordinate along each axis. */
export interface DeviceRead {
  readonly device: string;
  readonly table: DeviceTable | undefined;
  readonly at: (axis: string) => number | undefined;
}

/** Where devices are read between stored points, the shifts that move those reads, by axis, and the
 *  reads that no shift moves. */
export function readsOf(devices: readonly DeviceRead[]): {
  readonly reads: readonly ReadBetween[];
  readonly shifts: ReadonlyMap<string, ReadonlySet<ShiftBy>>;
  readonly gaps: readonly TableErrorGap[];
} {
  const reads: ReadBetween[] = [];
  const shifts = new Map<string, Set<ShiftBy>>();
  // One gap for each table and axis, or each first step, with every device it is about.
  const gaps = new Map<string, TableErrorGap & { devices: string[] }>();
  const add = (name: string, gap: TableErrorGap & { devices: string[] }): void => {
    const known = gaps.get(name);
    if (known) known.devices.push(...gap.devices);
    else gaps.set(name, gap);
  };
  for (const { device, table, at: coordinate } of devices) {
    for (const { name: axis, values } of table?.grid.axes ?? []) {
      const at = coordinate(axis);
      const between =
        at === undefined
          ? undefined
          : betweenPoints({ name: axis, values }, at, stepFromZero(table!.grid) !== undefined);
      if (!between) continue;
      const { points, without } = between;
      reads.push({ device, axis, at: at!, points });
      if (between.shifts.length)
        shifts.set(axis, new Set([...(shifts.get(axis) ?? []), ...between.shifts]));
      const id = table!.id.device;
      if (without === 'two-points')
        add(`${axis} ${id}`, { why: without, axis, table: id, devices: [device] });
      if (without === 'first-step') {
        const step = stepOf(between);
        add(`${axis} ${step}`, { why: without, axis, step, devices: [device] });
      }
    }
  }
  return { reads, shifts, gaps: [...gaps.values()] };
}

/** The numbers of each shift, by axis, and the axes along which a shifted table lacks some of them.
 *  `run` evaluates the design with one shift. */
export function runShifts(
  shifts: ReadonlyMap<string, ReadonlySet<ShiftBy>>,
  stored: Pick<ShiftedRun, 'values' | 'checks'>,
  run: (shift: Shift) => Pick<ShiftedRun, 'values' | 'checks'> | undefined,
): { readonly axes: readonly (readonly ShiftedRun[])[]; readonly gaps: readonly TableErrorGap[] } {
  const axes: ShiftedRun[][] = [];
  const gaps: TableErrorGap[] = [];
  for (const [axis, moves] of shifts) {
    const runs = [...moves].flatMap((by): ShiftedRun[] => {
      const shift = { axis, by };
      const numbers = run(shift);
      return numbers ? [{ shift, ...numbers }] : [];
    });
    // A run that lacks one of the numbers gives no change for it, and the axis is then left out as
    // a whole: a part of its error would read as all of it.
    const whole =
      runs.length === moves.size &&
      runs.every(
        (r) =>
          [...stored.values.keys()].every((name) => r.values.has(name)) &&
          [...stored.checks.keys()].every((id) => r.checks.has(id)),
      );
    if (whole) axes.push(runs);
    else gaps.push({ why: 'no-result', axis });
  }
  return { axes, gaps };
}

/** A device behind a proof, over the range that the proof is about: its coordinate along each axis at the
 *  end where the proof is closest to failing, and at the other end. It has none where the device has no
 *  result there. */
export interface DeviceSpan {
  readonly device: string;
  readonly table: DeviceTable;
  readonly closest: (axis: string) => number | undefined;
  readonly other: (axis: string) => number | undefined;
}

/** A shift of one table, with the others as they are. */
export interface TableShift {
  readonly table: DeviceTable;
  readonly shift: Shift;
}

/** What a proof about these devices has to hold with. */
export interface ProofShifts {
  /** The shifts by table and axis, of each interval that a device is read in. Each table moves by itself:
   *  the errors of an NMOS table and a PMOS table are not alike, and one shift of both can cancel. */
  readonly axes: readonly (readonly TableShift[])[];
  /** The devices between two stored lengths. */
  readonly lengths: readonly ReadBetween[];
  /** A read that no shift moves, so that nothing shows how far it can be off. */
  readonly gap?: TableErrorGap;
}

export function shiftsOfProof(devices: readonly DeviceSpan[]): ProofShifts {
  const moves = new Map<DeviceTable, Map<string, Set<ShiftBy>>>();
  const lengths: ReadBetween[] = [];
  let gap: TableErrorGap | undefined;
  for (const { device, table, closest, other } of devices) {
    let ofTable = moves.get(table);
    if (!ofTable) moves.set(table, (ofTable = new Map()));
    const fromZero = (stepFromZero(table.grid) ?? Infinity) <= PROOF_STEP;
    for (const axis of table.grid.axes) {
      const { name, values } = axis;
      const at = closest(name);
      // Away from the closest end, V_DS moves the relation by more than the error of the first step does.
      const near = at === undefined ? undefined : betweenPoints(axis, at, fromZero);
      if (near?.without === 'first-step' && Math.abs(at!) > AT_ZERO)
        gap ??= { why: 'first-step', axis: name, step: stepOf(near), devices: [device] };
      // A length stays, and a device with no result at an end can be anywhere in its table on the way.
      const to = name === 'l' ? at : other(name);
      const [a, b] =
        at === undefined || to === undefined ? [values[0], values[values.length - 1]] : [at, to];
      for (const { points, shifts, forProof, without } of betweenAlong(axis, a, b, fromZero)) {
        if (without === 'two-points')
          gap ??= { why: without, axis: name, table: table.id.device, devices: [device] };
        if (name === 'l') lengths.push({ device, axis: name, at: a, points });
        ofTable.set(name, new Set([...(ofTable.get(name) ?? []), ...shifts, ...forProof]));
      }
    }
  }
  return {
    axes: [...moves].flatMap(([table, ofTable]) =>
      [...ofTable].map(([axis, by]) => [...by].map((b) => ({ table, shift: { axis, by: b } }))),
    ),
    lengths,
    ...(gap ? { gap } : {}),
  };
}

/** The widest step from vds = 0 to the next stored vds [V] that a proof may read across. With 25 mV, the
 *  estimate of a gate-source voltage there is at most 1 mV less than its error, as above the first step.
 *  With 50 mV, it can be 9 mV less. */
const PROOF_STEP = 0.03;

/** Up to here [V], vds counts as 0: a search that comes to the edge of a table stops within its tolerance
 *  of it. */
const AT_ZERO = 1e-4;

/** The first stored vds after 0, for a read below it. */
const stepOf = ({ points: [a, b] }: Between): number => (a === 0 ? b : a);
