// The margin that a proof needs for the error of the tables.
//
// A proof that no design exists says that a sum of voltages or of currents fits at no value of its unknown.
// The devices in it are read between the stored points of their tables, so the sum can be off. The proof
// counts where it holds on every table that the stored points allow, as far as the shifted tables stand for
// those (read/shift.ts). Between two stored lengths, the tables hold nothing that settles it: this is an
// estimate, and wide enough for a kink at a stored length. Pure; zero DOM.

import type { CircuitGraph } from './structure';
import { partsOf, reach, relationsOf } from './structure';
import { OWN_DEVICE, PATH_SEP } from './types';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import type { ProofReason } from './proof';
import {
  errorOver,
  readAt,
  shifted,
  shiftsOfProof,
  type DeviceSpan,
  type TableShift,
} from './tableshift';

/**
 * Why the error of the tables leaves a proof open, if it does. `miss` is how far its relation is from zero,
 * with the sign, where it is closest to it. `again` gives that number in the same proof with one table
 * shifted. It gives 'unproved' where the proof does not hold there, and undefined where the relation has no
 * number. The proof holds where both of these do:
 *  - it holds on each shifted table;
 *  - the relation misses zero by more than the error of that number.
 */
export function withinTableError(
  miss: number,
  devices: readonly DeviceSpan[],
  again: (shift: TableShift) => number | 'unproved' | undefined,
): ProofReason | undefined {
  const { axes, lengths, gap } = shiftsOfProof(devices);
  const open = { kind: 'table-error', miss: Math.abs(miss), lengths } as const;
  if (gap) return { ...open, gap };
  const runs: (TableShift & { readonly miss: number })[][] = [];
  for (const shifts of axes) {
    const along: (TableShift & { readonly miss: number })[] = [];
    for (const shift of shifts) {
      const moved = again(shift);
      if (moved === 'unproved') return open;
      if (moved === undefined)
        return { ...open, gap: { why: 'no-result', axis: shift.shift.axis } };
      along.push({ ...shift, miss: moved });
    }
    runs.push(along);
  }
  const { error } = errorOver(runs, (run) => run.miss - miss, Math.abs(miss));
  return error < Math.abs(miss) ? undefined : { ...open, error };
}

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

/** What the unknown `id` and the devices at the paths `also` rest on, they themselves among it, and every
 *  device that a quantity of it belongs to. */
export function behindOf(
  graph: CircuitGraph,
  id: string,
  also: readonly string[] = [],
): { readonly ids: ReadonlySet<string>; readonly devices: ReadonlySet<string> } {
  const relations = relationsOf(graph);
  const ofDevices = [...relations.keys()].filter((x) => {
    const { kind, path } = partsOf(x);
    return kind === 'device' && also.includes(path);
  });
  const ids = reach([id, ...ofDevices], (x) => relations.get(x)?.reads);
  const parts = [...ids].map(partsOf);
  return {
    ids,
    devices: new Set(parts.flatMap(({ kind, path }) => (kind === 'device' ? [path] : []))),
  };
}

/** The devices that the relation of the unknown `id` rests on, between a calculation at the end of the
 *  searched range where the relation is `closest` to zero and one at the `other` end. */
export const devicesBehind = (
  { graph, levels }: Circuit,
  id: string,
  closest: Pass,
  other: Pass,
): DeviceSpan[] =>
  [...behindOf(graph, id).devices].flatMap((path) => {
    const table = levels.get(path)?.table;
    const at = (pass: Pass) => (axis: string) => coordinateOf(pass, path, axis);
    const device = path.slice(0, -PATH_SEP.length) || OWN_DEVICE;
    return table ? [{ device, table, closest: at(closest), other: at(other) }] : [];
  });

/** A circuit with one of its tables shifted. */
export function onShiftedTable(circuit: Circuit, { table, shift }: TableShift): Circuit {
  const levels = new Map(
    [...circuit.levels].map(([path, level]) => [
      path,
      level.table === table ? { ...level, table: shifted(table, shift) } : level,
    ]),
  );
  return { ...circuit, levels, top: levels.get('') ?? circuit.top };
}
