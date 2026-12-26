// The tables that an earlier build of the app stored: whole ones, with a number for each value and, in the first
// builds, the coordinates of every point. The next start stores each of them again in the present form
// (devstore.ts).

import {
  DEFAULT_TEMP_C,
  conditionOf,
  withGateCapacitance,
  type DeviceTable,
} from '@gmid/mostab-core';
import { saneHeader } from './devstore';

/** A table as an earlier build stored it. Nothing of it is checked yet (saneTable). */
export interface EarlierRecord {
  readonly table: DeviceTable | undefined;
  readonly importedAt?: number;
}

/** The table that a record of an earlier build holds. The first ones are the bare table without the date of its
 *  import. */
export function earlierTable(raw: unknown): EarlierRecord {
  if (!raw || typeof raw !== 'object') return { table: undefined };
  const isBare = !('table' in raw) || 'grid' in raw;
  const { table, importedAt } = (isBare ? { table: raw } : raw) as Record<string, unknown>;
  return {
    table: table as DeviceTable,
    ...(typeof importedAt === 'number' && Number.isFinite(importedAt) ? { importedAt } : {}),
  };
}

/** Whether a table of an earlier build is sound: each of its columns has a number for each point. */
export function saneTable(dt: DeviceTable | undefined): dt is DeviceTable {
  if (!dt?.id?.device || !(dt.grid?.quantities instanceof Map) || !saneHeader(dt)) return false;
  const n = dt.grid.shape.reduce((a, b) => a * b, 1);
  return (
    dt.grid.quantities.size > 0 &&
    [...dt.grid.quantities].every(
      ([k, col]) => typeof k === 'string' && col instanceof Float64Array && col.length === n,
    )
  );
}

/**
 * The table as this build reads it. The axes give the coordinates of every point, so their columns go. A
 * table without a record of what the importer filled in (TableMeta.filled) gets the one part of it that can be
 * read back: the importer sets `meta.temp` from a `# temp:` header and from nothing else, so a stored
 * table without one was read at the default temperature, which is said like any other default. Its
 * corner and device name cannot be told apart from declared ones and are left as stored.
 */
export function broughtUpToDate(t: DeviceTable): DeviceTable {
  const { axes } = t.grid;
  const quantities = new Map(
    [...t.grid.quantities].filter(([k]) => !axes.some((a) => a.name === k)),
  );
  // A stored identity at any temperature other than the default was declared: the default is
  // the only value the importer ever fills in.
  const isAssumed =
    t.meta.filled === undefined &&
    t.meta.temp === undefined &&
    conditionOf(t.id).temp === DEFAULT_TEMP_C;
  return withGateCapacitance({
    ...t,
    grid: { ...t.grid, quantities },
    ...(isAssumed ? { meta: { ...t.meta, filled: ['temp'] } } : {}),
  });
}
