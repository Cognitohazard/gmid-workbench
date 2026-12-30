// The margin that a proof needs for the error of the tables.
//
// A proof that no design exists says that a sum of voltages or of currents fits at no value of its unknown.
// The devices in it are read between the stored points of their tables, so the sum can be off. The proof
// counts where it holds on every table that the stored points allow, as far as the shifted tables stand for
// those (read/shift.ts). Between two stored lengths, the tables hold nothing that settles it: this is an
// estimate, and wide enough for a kink at a stored length. Pure; zero DOM.

import type { CircuitGraph } from './graph';
import { partsOf } from './meaning';
import { reach, relationsOf } from './graph';
import { type SheetTree } from './structure';
import { blockPath, PATH_SEP } from './types';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import type { TableErrorReason } from './proof';
import { lengthSource } from './setters';
import {
  errorOver,
  movedTogether,
  readAt,
  shifted,
  shiftsOf,
  sourceOf,
  type AxisRuns,
  type AxisShifts,
  type DeviceSpan,
  type ErrorSource,
  type ShiftedRun,
  type TableShift,
} from './tableshift';

/** What the error of the tables says of a proof. */
export interface ProofMargin {
  /** Why it leaves the proof open. Absent where the proof holds with it. */
  readonly open?: TableErrorReason;
  /** Where most of the error comes from, where a transistor behind the proof is read between two stored
   *  lengths. */
  readonly source?: ErrorSource;
  /** How far the error moves the relation where it was read, where the shifted tables give a number. */
  readonly error?: number;
}

/**
 * Whether a proof holds with the error of the tables. `miss` is how far its relation is from zero, with the
 * sign, where it is closest to it. `again` gives that number in the same proof with one table shifted. It gives
 * 'unproved' where the proof does not hold there, and undefined where the relation has no number. With
 * `onlyMiss`, it does not have to say whether the proof holds. The proof holds where both of these do:
 *  - it holds on each shifted table, with the devices at every voltage moved together;
 *  - the relation misses zero by more than the error of that number, to which the devices at each voltage add
 *    their own part.
 * `ownLength` picks the transistor whose length the sheet writes, among several with one length.
 */
export function withinTableError(
  miss: number,
  devices: readonly DeviceSpan[],
  again: (shift: TableShift, onlyMiss?: boolean) => number | 'unproved' | undefined,
  ownLength: (devices: readonly string[]) => string = ([first]) => first,
): ProofMargin {
  const { axes, reads, gaps } = shiftsOf(devices, true);
  const lengths = reads.filter((r) => r.axis === 'l');
  const open = { kind: 'table-error', miss: Math.abs(miss), lengths } as const;
  const [gap] = gaps.verdict;
  if (gap) return { open: { ...open, gap } };
  let isUnproved = false;
  let lost: string | undefined;
  const changesBy = ({ axis, verdict, devices: on }: AxisShifts, onlyMiss: boolean) =>
    [...verdict].map((by): ShiftedRun<number> => {
      const moved = again({ shift: { axis, by }, devices: on }, onlyMiss);
      if (moved === 'unproved') isUnproved = true;
      if (moved === undefined) lost ??= axis;
      // A relation that the shift takes across zero moves by more than its miss.
      const change = moved === 'unproved' ? 2 * miss : (moved ?? NaN) - miss;
      return { by, numbers: change };
    });
  const together = movedTogether(axes);
  for (const of of together) if (!axes.includes(of)) changesBy(of, false);
  const runs = axes.map((of): AxisRuns<number> => {
    const { table, axis, devices: on } = of;
    return { table, axis, devices: on, runs: changesBy(of, !together.includes(of)) };
  });
  if (lost && !isUnproved) return { open: { ...open, gap: { why: 'no-result', axis: lost } } };
  const { error, most } = errorOver(runs, (change) => change, Math.abs(miss));
  if (!most) return { error };
  const source = sourceOf(most, reads, ownLength);
  if (isUnproved) return { open: { ...open, source } };
  if (error >= Math.abs(miss)) return { open: { ...open, error, source } };
  return { error, ...(lengths.length ? { source } : {}) };
}

/** The transistor whose own line gives its length, among several with one length, and the first of them by
 *  name where none does: a transistor can take the length of another one, or of a value of the sheet. The
 *  order of the entries in the sheet does not count. */
export const withOwnLength = (tree: SheetTree, devices: readonly string[]): string => {
  const byName = [...devices].sort();
  const own = byName.find((device) => {
    const lv = tree.levels.get(device + PATH_SEP);
    const source = lv && lengthSource(tree, lv);
    return source && source.at === lv.parent && source.param === `${lv.line!.name}.L`;
  });
  return own ?? byName[0];
};

/** Where the device at `path` is read along an axis of its table, if it has a result in `pass`. A device
 *  that waits for its current has an operating point and no size. */
export const coordinateOf = (
  { sized, points }: Pass,
  path: string,
  axis: string,
): number | undefined =>
  [sized, points]
    .flatMap((of) => of.get(path)?.report ?? [])
    .map((report) => readAt(report, axis))
    .find(Number.isFinite);

/** What the unknowns `of` and the devices at the paths `also` rest on, they themselves among it, and every
 *  device that a quantity of it belongs to. */
export function behindOf(
  graph: CircuitGraph,
  of: readonly string[],
  also: readonly string[] = [],
): { readonly ids: ReadonlySet<string>; readonly devices: ReadonlySet<string> } {
  const relations = relationsOf(graph);
  const ofDevices = [...relations.keys()].filter((x) => {
    const { kind, path } = partsOf(x);
    return kind === 'device' && also.includes(path);
  });
  const ids = reach([...of, ...ofDevices], (x) => relations.get(x)?.reads);
  const parts = [...ids].map(partsOf);
  return {
    ids,
    devices: new Set(parts.flatMap(({ kind, path }) => (kind === 'device' ? [path] : []))),
  };
}

/** The devices that the unknowns `of` rest on, between a calculation at the end of the
 *  searched range where the relation is `closest` to zero and one at the `other` end. */
export const devicesBehind = (
  { graph, levels }: Circuit,
  of: readonly string[],
  closest: Pass,
  other: Pass,
): DeviceSpan[] =>
  [...behindOf(graph, of).devices].flatMap((path) => {
    const table = levels.get(path)?.table;
    const at = (pass: Pass) => (axis: string) => coordinateOf(pass, path, axis);
    return table
      ? [{ device: blockPath(path), table, closest: at(closest), other: at(other) }]
      : [];
  });

/** A circuit with the table of the devices of a shift shifted. */
export function onShiftedTable(circuit: Circuit, { shift, devices }: TableShift): Circuit {
  const levels = new Map(
    [...circuit.levels].map(([path, level]) => [
      path,
      level.table && devices.includes(blockPath(path))
        ? { ...level, table: shifted(level.table, shift) }
        : level,
    ]),
  );
  return { ...circuit, levels, top: levels.get('') ?? circuit.top };
}
