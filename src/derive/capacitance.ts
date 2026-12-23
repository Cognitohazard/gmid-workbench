// What a table's gate capacitance columns hold: the total at the gate, or only the channel part
// that BSIM prints as `cgg`, `cgs` and `cgd`, without the overlap at the edges of the gate. The
// columns look alike, and fT read from the channel part alone is too high. Pure, DOM-free.

import type { DeviceTable, TableMeta } from '../types';
import { strides } from '../grid';
import { expressionReads, derivedFrom } from './index';

/** The columns that the overlap belongs in. */
const GATE_CAPACITANCES = ['cgg', 'cgs', 'cgd'] as const;

/**
 * |cgd| per width [F/m] below which the column holds the channel part alone, read where the channel
 * does not reach the drain (see gateCapacitance). On the generated sky130 and gf180mcu devices the
 * channel part is 0.0001 fF/µm or less there at the length where it is smallest, and the overlap of
 * every device holds the total above 0.02 fF/µm.
 */
const CHANNEL_ONLY_BELOW = 2e-12;

/** What gateCapacitance finds: the total, the channel part, or a table that cannot show which,
 *  with the column or the header it lacks. */
export type GateCapacitance =
  | { readonly holds: 'total' | 'channel' }
  | { readonly holds: 'unknown'; readonly column: string; readonly why: string };

/**
 * Whether the gate capacitance columns of `table` hold the total or the channel part alone. It
 * reads `cgd` at the smallest gate voltage and the largest drain voltage. The channel is off or
 * pinched off at the drain there, so its part of `cgd` is almost zero and what is left is the
 * overlap. Undefined for a table with none of the columns, and for one whose `cgd` is zero
 * everywhere, which is no data (QA says so as `zero-column`).
 */
export function gateCapacitance(table: DeviceTable): GateCapacitance | undefined {
  const { grid, meta } = table;
  if (!GATE_CAPACITANCES.some((k) => grid.quantities.has(k))) return undefined;
  const unknown = (column: string, why: string): GateCapacitance => ({
    holds: 'unknown',
    column,
    why,
  });
  const cgd = grid.quantities.get('cgd');
  if (!cgd) return unknown('cgd', 'the table has no cgd column');
  if (cgd.every((c) => c === 0)) return undefined;
  if (meta.W === undefined || !(meta.W > 0)) return unknown('w', 'the table has no # W: header');
  const axis = (name: string): number => grid.axes.findIndex((a) => a.name === name);
  const at = { vgs: axis('vgs'), vds: axis('vds') };
  if (at.vgs < 0) return unknown('vgs', 'the table has no vgs axis');
  if (at.vds < 0) return unknown('vds', 'the table has no vds axis');
  const gates = grid.axes[at.vgs].values;
  const drains = grid.axes[at.vds].values;
  const off = indexOfLeast(gates, Math.abs);
  // A p device saturates toward negative drain voltages, except in a table that holds only
  // magnitudes. A table that sweeps only negative ones is read toward them whatever it declares.
  const last = drains.length - 1;
  const down = drains[last] <= 0 || (drains[0] < 0 && meta.polarity?.device === 'p');
  const far = down ? 0 : last;
  if (!(Math.abs(drains[far]) >= Math.abs(gates[off])))
    return unknown('vds', 'the table holds no point where the channel is off or saturated');
  const step = strides(grid.shape);
  let least = Infinity;
  for (let i = 0; i < cgd.length; i++) {
    const on = (d: number): number => Math.floor(i / step[d]) % grid.shape[d];
    if (on(at.vgs) === off && on(at.vds) === far && Number.isFinite(cgd[i]))
      least = Math.min(least, Math.abs(cgd[i]) / meta.W);
  }
  if (least === Infinity) return unknown('cgd', 'cgd has no finite value where it is read');
  return { holds: least < CHANNEL_ONLY_BELOW ? 'channel' : 'total' };
}

/** The index of the value whose `size` is least. */
const indexOfLeast = (xs: Float64Array, size: (x: number) => number): number =>
  xs.reduce((best, x, i) => (size(x) < size(xs[best]) ? i : best), 0);

/** `table` with what its gate capacitance columns hold recorded in its metadata
 *  (TableMeta.gateCapacitance), which every slice of it keeps. The importer records it, and so
 *  does a bench that restores a table stored before the record existed. */
export function withGateCapacitance(table: DeviceTable): DeviceTable {
  const { gateCapacitance: was, ...meta } = table.meta;
  const channel = gateCapacitance(table)?.holds === 'channel';
  if ((was === 'channel') === channel) return table;
  return { ...table, meta: channel ? { ...meta, gateCapacitance: 'channel' } : meta };
}

/** What a figure read from the gate capacitance of a table that holds only the channel part owes
 *  its reader. `table` names the table in the sentence. Undefined where the table owes nothing. */
export const capacitanceNote = (meta: TableMeta, table = 'the table'): string | undefined =>
  meta.gateCapacitance === 'channel'
    ? `${table} has no overlap capacitance, so cgg, cgs and cgd read low and fT reads high`
    : undefined;

/** The fix that goes with capacitanceNote. */
export const CAPACITANCE_FIX = 'Load a table that holds the total gate capacitance.';

const throughCapacitance = derivedFrom(GATE_CAPACITANCES);

/** Whether a name is a gate capacitance or a derived quantity defined through one, such as fT. */
export const isCapacitanceReader = (name: string): boolean => throughCapacitance(name);

/** Whether an expression reads a gate capacitance, itself or through a derived quantity. */
export const readsCapacitance = (src: string): boolean => expressionReads(src, throughCapacitance);
