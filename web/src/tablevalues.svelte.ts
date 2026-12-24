// The values of the loaded tables. The bench holds what each table says of itself (TableEntry), and
// the browser's store holds the values, up to 50 MB for each table. What needs the values reads them
// here when it needs them, so the page holds only the tables that it draws or sizes on.
//
// A table that the store does not hold stays in memory: one for this session only, and one whose save
// has not ended.

/* eslint svelte/prefer-svelte-reactivity: 'off' -- a Map or a Set here is replaced whole, or nothing
   that is rendered reads it. */

import { SvelteSet } from 'svelte/reactivity';
import type { AnyTable, DeviceTable } from '@gmid/mostab-core';
import { loadTable, saneTable } from './devstore';
import { tableName, tableUid } from './dashboard';

/** Why a table is not used, for a table in `unread`. */
export const UNREAD = 'this browser could not read the stored values of the table';

const inMemory = new Map<string, DeviceTable>();

/** The tables whose values could not be read, by uid, until they are read or loaded again. The bench
 *  leaves them out of every calculation, and names them. */
export const unread = new SvelteSet<string>();

/** Keep the values of a table in memory. */
export function keepValues(uid: string, table: DeviceTable): void {
  inMemory.set(uid, table);
  unread.delete(uid);
}

/** Let the values of a table go: the store holds them, or the table has left the bench. */
export const dropValues = (uid: string): boolean => inMemory.delete(uid);

export const clearValues = (): void => inMemory.clear();

/**
 * `t` with its values. With `kept`, memory holds these arrays too, so they cannot be handed to a worker
 * without a copy. Throws when the values cannot be read, for example because another tab deleted the
 * table, and lists it in `unread`.
 */
export async function readValues(t: AnyTable): Promise<{ table: DeviceTable; kept: boolean }> {
  const uid = tableUid(t);
  const memory = inMemory.get(uid);
  const held = memory ?? (await loadTable(uid).catch(() => undefined))?.table;
  const { grid, ...rest } = $state.snapshot(t) as AnyTable;
  const table = {
    ...rest,
    grid: { axes: grid.axes, shape: grid.shape, quantities: held?.grid?.quantities },
    facts: undefined,
  } as DeviceTable;
  if (!saneTable(table)) {
    unread.add(uid);
    throw new Error(`${UNREAD} ${tableName(t)}`);
  }
  unread.delete(uid);
  return { table, kept: memory !== undefined };
}

/**
 * The values of the tables that a view shows. `asked` gives the tables that need them now, and `shown`
 * those that keep them once read, for example while another view covers the charts. Call once during
 * component init (it registers $effect).
 */
export function shownTables(
  asked: () => readonly AnyTable[],
  shown: () => readonly AnyTable[],
): (t: AnyTable) => DeviceTable | undefined {
  let held = $state.raw<ReadonlyMap<AnyTable, DeviceTable>>(new Map());
  $effect(() => {
    const keep = new Set(shown());
    const left = [...held].filter(([t]) => keep.has(t));
    // One step for each run: a change of `held` runs this again for the next one.
    if (left.length < held.size) {
      held = new Map(left);
      return;
    }
    const next = asked().find((t) => !held.has(t) && !unread.has(tableUid(t)));
    if (!next) return;
    let wanted = true;
    readValues(next).then(
      ({ table }) => {
        if (wanted) held = new Map([...held, [next, table]]);
      },
      () => {}, // `unread` names it
    );
    return () => (wanted = false);
  });
  return (t) => held.get(t);
}
