// How far a number of a sheet can be off because its transistors are read between the stored points of
// their tables. The design is calculated again on tables whose reads are shifted, one table at a time and
// along one axis at a time (read/shift.ts). A number takes its largest change along each axis of each
// table, and these add. One shift moves every quantity of every transistor on that table together, so
// errors that cancel in the circuit cancel here too. An NMOS table and a PMOS table move by themselves,
// because their errors are not alike. It is an estimate: the real error can be smaller or larger.
//
// A mark beside a number takes the shifts that say how smooth the table is at its stored points. What sets
// a verdict takes more (VerdictShift): a proof that no design exists, and a requirement that fails. The
// caller calculates the design again, so this file is the one estimate for both. Pure; zero DOM.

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
import type { SizingReport } from './types';

/** The table error of one number. */
export interface TableError {
  /** The estimate, in the unit of the number, at least 0. A change that is rounding noise
   *  (MARGIN_SNAP_REL) counts as 0. */
  readonly error: number;
  /** The shift that gives most of it. Absent where the error is 0. */
  readonly most?: MostShift;
  /** What the estimate leaves out. With `no-result` among it, the error is at least this large. Absent where
   *  it leaves out nothing. */
  readonly gaps?: readonly TableErrorGap[];
  /** The estimate has the shifts that only a verdict takes among its shifts. */
  readonly isWide?: true;
}

/** The shift that gives most of an error, with the devices that it moves: those on one table that are read
 *  between two stored points of its axis. */
export interface MostShift extends Shift {
  readonly devices: readonly string[];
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

/** A shift of one table, with the others as they are. With `devices`, it moves the table of those alone. */
export interface TableShift {
  readonly table: DeviceTable;
  readonly shift: Shift;
  readonly devices?: readonly string[];
}

/** A device that is read from its table, over the range that a proof is about: its coordinate along each
 *  axis at the end where the proof is closest to failing, and at the other end. It has none where the device
 *  has no result there. For a design at one point, both are the same. */
export interface DeviceSpan {
  readonly device: string;
  readonly table: DeviceTable;
  readonly closest: (axis: string) => number | undefined;
  readonly other: (axis: string) => number | undefined;
}

/** The shifts of one table along one axis. */
export interface AxisShifts {
  readonly table: DeviceTable;
  readonly axis: string;
  /** Those that a mark takes. */
  readonly marks: ReadonlySet<ShiftBy>;
  /** Those that a verdict takes: the same ones, and more between two stored lengths. */
  readonly verdict: ReadonlySet<ShiftBy>;
  /** The devices on the table that are read between two stored points of the axis. */
  readonly devices: readonly string[];
}

/** The shifts that move the reads of some devices, and what no shift moves. */
export interface ErrorShifts {
  readonly axes: readonly AxisShifts[];
  /** Where each device is read between two stored points. */
  readonly reads: readonly ReadBetween[];
  /** The reads that no shift moves, so that nothing shows how far they can be off: for a mark, and for a
   *  verdict. */
  readonly gaps: {
    readonly marks: readonly TableErrorGap[];
    readonly verdict: readonly TableErrorGap[];
  };
}

/** `isProof` says that the devices are those behind a proof. It has to hold with every error that the table
 *  allows, so it counts below the first step of vds only where that step is small (PROOF_STEP). */
export function shiftsOf(devices: readonly DeviceSpan[], isProof: boolean): ErrorShifts {
  const axes = new Map<DeviceTable, Map<string, MutableShifts>>();
  const reads: ReadBetween[] = [];
  const marks = new GapList();
  const verdict = new GapList();
  for (const { device, table, closest, other } of devices) {
    const fromZero = isProof ? readsBelowFirstStep(table) : stepFromZero(table.grid) !== undefined;
    for (const axis of table.grid.axes) {
      const { name, values } = axis;
      const at = closest(name);
      // A design at one point has a coordinate along each axis that its device is read on.
      if (at === undefined && !isProof) continue;
      const near = at === undefined ? undefined : betweenPoints(axis, at, fromZero);
      if (near) reads.push({ device, axis: name, at: at!, points: near.points });
      // Away from the closest end of a proof, V_DS moves the relation by more than the error of the first step
      // does. A search that comes to the edge of a table stops within its tolerance of it.
      if (near?.without === 'first-step' && !(isProof && Math.abs(at!) <= AT_ZERO)) {
        const gap = { why: 'first-step', axis: name, step: stepOf(near) } as const;
        for (const list of [marks, verdict]) list.add(`${name} ${gap.step}`, gap, device);
      }
      // A length stays, and a device with no result at an end can be anywhere in its table on the way.
      const to = name === 'l' ? at : other(name);
      const [a, b] =
        at === undefined || to === undefined ? [values[0], values[values.length - 1]] : [at, to];
      const between = betweenAlong(axis, a, b, fromZero);
      if (!between.length) continue;
      const of = shiftsAlong(axes, table, name);
      of.devices.add(device);
      for (const { shifts, forVerdict, without } of between) {
        for (const by of shifts) of.marks.add(by);
        for (const by of [...shifts, ...forVerdict]) of.verdict.add(by);
        if (without !== 'two-points') continue;
        const gap = { why: without, axis: name, table: table.id.device } as const;
        marks.add(`${name} ${gap.table}`, gap, device);
        if (!forVerdict.length) verdict.add(`${name} ${gap.table}`, gap, device);
      }
    }
  }
  return {
    axes: [...axes].flatMap(([table, of]) =>
      [...of]
        .filter(([, { verdict: by }]) => by.size)
        .map(([axis, { devices: on, ...by }]) => ({ table, axis, ...by, devices: [...on] })),
    ),
    reads,
    gaps: { marks: marks.all(), verdict: verdict.all() },
  };
}

/** The shifts behind a proof about devices of known length that can be at any voltage of their tables. */
export const shiftsOfSized = (
  devices: readonly { readonly device: string; readonly table: DeviceTable; readonly L: number }[],
): ErrorShifts =>
  shiftsOf(
    devices.map(({ L, ...of }) => {
      const at = (axis: string): number | undefined => (axis === 'l' ? L : undefined);
      return { ...of, closest: at, other: at };
    }),
    true,
  );

/** The shifts that a verdict takes, for each axis, where a device of length `L` can be at any voltage of its table.
 *  Undefined where nothing shows how far its reads can be off along one of the axes. */
export function shiftsAnywhere(table: DeviceTable, L: number): readonly Shift[][] | undefined {
  const { axes, gaps } = shiftsOfSized([{ device: '', table, L }]);
  if (gaps.verdict.length) return undefined;
  return axes.map(({ axis, verdict }) => [...verdict].map((by) => ({ axis, by })));
}

/** Whether a shift estimates the error of a read between vds = 0 and the first stored vds well enough for a
 *  proof. */
export function readsBelowFirstStep({ grid }: DeviceTable): boolean {
  const step = stepFromZero(grid);
  return step !== undefined && step <= PROOF_STEP;
}

interface MutableShifts {
  readonly marks: Set<ShiftBy>;
  readonly verdict: Set<ShiftBy>;
  readonly devices: Set<string>;
}

function shiftsAlong(
  axes: Map<DeviceTable, Map<string, MutableShifts>>,
  table: DeviceTable,
  axis: string,
): MutableShifts {
  let of = axes.get(table);
  if (!of) axes.set(table, (of = new Map()));
  let by = of.get(axis);
  if (!by) of.set(axis, (by = { marks: new Set(), verdict: new Set(), devices: new Set() }));
  return by;
}

/** One gap for each table and axis, or each first step, with every device that it is about. */
class GapList {
  readonly #by = new Map<string, TableErrorGap & { devices: string[] }>();
  add(
    name: string,
    gap: DistributiveOmit<Extract<TableErrorGap, { devices: readonly string[] }>, 'devices'>,
    device: string,
  ): void {
    const known = this.#by.get(name);
    if (!known) this.#by.set(name, { ...gap, devices: [device] });
    else if (!known.devices.includes(device)) known.devices.push(device);
  }
  all(): TableErrorGap[] {
    return [...this.#by.values()];
  }
}
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** The design calculated with one shift, and the shifts it stands for. */
export interface ShiftedRun<N> {
  readonly by: ShiftBy;
  readonly numbers: N;
}
/** The runs of one axis of one table. */
export interface AxisRuns<N> extends Pick<AxisShifts, 'axis' | 'devices'> {
  readonly runs: readonly ShiftedRun<N>[];
}

/** The error of one number, from its change in each run: its largest change along each axis of each table,
 *  and these add. `change` gives no number where the run has none, and the error is then at least the largest
 *  of the others. `scale` is the size the number is taken from, and `gaps` what no shift moves. */
export function errorOver<N>(
  axes: readonly AxisRuns<N>[],
  change: (numbers: N) => number | undefined,
  scale: number,
  gaps: readonly TableErrorGap[] = [],
): TableError {
  let error = 0;
  let most: { readonly shift: MostShift; readonly by: number } | undefined;
  const lost = new Set<string>();
  for (const { axis, devices, runs } of axes) {
    let largest: typeof most;
    for (const { by, numbers } of runs) {
      const moved = Math.abs(change(numbers) ?? NaN);
      if (Number.isNaN(moved)) lost.add(axis);
      else if (!largest || moved > largest.by)
        largest = { shift: { axis, by, devices }, by: moved };
    }
    if (!largest) continue;
    error += largest.by;
    if (!most || largest.by > most.by) most = largest;
  }
  const out = [...gaps, ...[...lost].map((axis) => ({ why: 'no-result', axis }) as const)];
  return {
    ...(most && error > MARGIN_SNAP_REL * scale ? { error, most: most.shift } : { error: 0 }),
    ...(out.length ? { gaps: out } : {}),
  };
}

/** Where most of an error comes from: the devices that the shift behind it moves, and the axis along which
 *  they are read between two stored points. */
interface MostlyFrom {
  readonly axis: string;
  readonly reads: readonly ReadBetween[];
  /** What a designer can simulate to settle a miss that the tables leave open: the transistor to simulate at its
   *  length, where transistors of one length give most of the error, or else the design. Absent where the
   *  design has no sizes yet, so that only a larger table helps. */
  readonly simulate?: ReadBetween | 'design';
}

/** Where most of an error comes from. Only a simulation of the whole design settles one that is not split among
 *  the shifts. */
export type ErrorSource =
  | MostlyFrom
  | { readonly axis?: undefined; readonly reads?: undefined; readonly simulate: 'design' };

/** Where most of an error comes from. `alone` gives the change of the number where that shift moves the table
 *  of some devices alone, and `typed` picks the one of several transistors with one length whose length the
 *  sheet writes. */
export function sourceOf(
  most: MostShift,
  reads: readonly ReadBetween[],
  change: () => number,
  alone: (devices: readonly string[]) => number,
  typed: (devices: readonly string[]) => string,
): MostlyFrom {
  const moved = reads.filter((r) => r.axis === most.axis && most.devices.includes(r.device));
  const source = { axis: most.axis, reads: moved };
  if (most.axis !== 'l') return source;
  const lengths = [...new Set(moved.map((r) => r.at))].map((l) => moved.filter((r) => r.at === l));
  const group =
    lengths.length === 1
      ? lengths[0]
      : causeOf(change(), lengths, (of) => alone(of.map((r) => r.device)));
  if (!group) return source;
  const device = typed(group.map((r) => r.device));
  return { ...source, simulate: group.find((r) => r.device === device) };
}

/** The part of a design that gives most of a change: the one without which the least of it remains, where
 *  that is less than half. `alone` gives the change by one part. */
export function causeOf<P>(
  change: number,
  parts: readonly P[],
  alone: (part: P) => number,
): P | undefined {
  let remains = Math.abs(change) / 2;
  let cause: P | undefined;
  for (const part of parts) {
    const without = Math.abs(change - alone(part));
    if (without < remains) [remains, cause] = [without, part];
  }
  return cause;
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
