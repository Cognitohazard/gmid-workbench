// Where the values of the loaded tables are. The bench holds what each table says of itself (TableEntry), and the
// browser's store holds the values as one block for each table. A worker reads the parts of a block that a
// calculation needs. The page reads whole blocks, for the tables that it draws or sizes on.
//
// A table that the store does not hold stays in memory: one for this session only, and one whose save
// has not ended.

/* eslint svelte/prefer-svelte-reactivity: 'off' -- a Map or a Set here is replaced whole, or nothing
   that is rendered reads it. */

import { SvelteSet } from 'svelte/reactivity';
import {
  headerOf,
  inMemory,
  isIntact,
  sourceOf,
  tableIn,
  type AnyTable,
  type DeviceTable,
  type TableHeader,
} from '@gmid/mostab-core';
import { loadTable } from './devstore';
import { tableName, tableUid } from './dashboard';
import type { Bytes, Values } from './filereading';

/** Why a table is not used, for a table in `unread`. */
export const UNREAD = 'this browser could not read the stored values of the table';

const kept = new Map<string, Bytes>();

/** The tables whose values could not be read, by uid, until they are read or loaded again. The bench
 *  leaves them out of every calculation, and names them. */
export const unread = new SvelteSet<string>();

/** Keep the values of a table in memory. */
export function keepValues(uid: string, values: Bytes): void {
  kept.set(uid, values);
  unread.delete(uid);
}

/** Let the values of a table go: the store holds them, or the table has left the bench. */
export const dropValues = (uid: string): boolean => kept.delete(uid);

export const clearValues = (): void => kept.clear();

/** The values of `t` where they are. Memory keeps the ones that it holds, so they cannot be handed over to a
 *  worker without a copy. Throws when the store does not give them, for example because another tab
 *  deleted the table, and lists the table in `unread`. */
export async function storedValues(t: AnyTable): Promise<Values> {
  const uid = tableUid(t);
  const found = kept.get(uid) ?? (await loadTable(uid).catch(() => undefined));
  if (found instanceof Uint8Array || found instanceof Blob) return found;
  throw notRead(t);
}

function notRead(t: AnyTable): Error {
  unread.add(tableUid(t));
  return new Error(`${UNREAD} ${tableName(t)}`);
}

/** The bytes of the values of `t`. Throws as `storedValues`. */
export async function blockBytes(t: AnyTable): Promise<Bytes> {
  const values = await storedValues(t);
  if (values instanceof Uint8Array) return values;
  try {
    return new Uint8Array(await values.arrayBuffer());
  } catch {
    throw notRead(t);
  }
}

/** What `t` says of itself, as an object that a worker can get. */
export const plainHeader = (t: AnyTable): TableHeader =>
  $state.snapshot(headerOf(t)) as TableHeader;

/** `t` with its values in memory. Throws as `storedValues`, and where the values are damaged. */
export async function readValues(t: AnyTable): Promise<DeviceTable> {
  const table = tableIn(plainHeader(t), inMemory(await blockBytes(t)));
  if (!isIntact(sourceOf(table.grid)!.block)) throw notRead(t);
  unread.delete(tableUid(t));
  return table;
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
      (table) => {
        if (wanted) held = new Map([...held, [next, table]]);
      },
      () => {}, // `unread` names it
    );
    return () => (wanted = false);
  });
  return (t) => held.get(t);
}
