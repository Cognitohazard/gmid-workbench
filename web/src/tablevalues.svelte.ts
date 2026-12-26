// Where the values of the loaded tables are. The bench holds what each table says of itself (TableEntry). The
// values are one block for each table, in a file of the designer or in the browser's store. A worker reads the
// parts of a block that a calculation needs. The page reads whole blocks, for the tables that it draws or sizes
// on.
//
// A table that is in neither place stays in memory: one from a CSV for this session only, and one whose save has
// not ended.

/* eslint svelte/prefer-svelte-reactivity: 'off' -- a Map or a Set here is replaced whole, or nothing
   that is rendered reads it. */

import { SvelteMap } from 'svelte/reactivity';
import {
  headerOf,
  inMemory,
  isIntact,
  sourceOf,
  tableIn,
  type AnyTable,
  type BlockList,
  type DeviceTable,
  type TableHeader,
} from '@gmid/mostab-core';
import { loadTable } from './devstore';
import { tableName, tableUid } from './dashboard';
import type { Bytes, HeldTable, Values } from './filereading';

/** Why a table is not used, for a table in `unread`: the browser's store does not give its values, or its file is
 *  not open yet, is not where it was, holds another table now, or is damaged. */
export type Unread = 'lost' | 'closed' | 'missing' | 'replaced' | 'damaged';

export const WHY_UNREAD: Record<Unread, string> = {
  lost: 'this browser could not read the stored values of the table',
  closed: 'the file of the table is not open',
  missing: 'the file of the table is not where it was',
  replaced: 'the file of the table now holds another one',
  damaged: 'the file of the table is damaged',
};

/** The values of a table that are in memory, or in a file of the designer that is open. */
interface Held {
  readonly values: Values;
  /** Where each part of the values stands in the file. Another version of the app can have written the same
   *  numbers in other parts, so this list comes before the one on the bench. Absent for values that no file of
   *  the designer has. */
  readonly parts?: BlockList;
}
const held = new Map<string, Held>();

/** The tables whose values can't be read, by uid, until they are read or loaded again. The bench leaves them out
 *  of every calculation, and names them. */
export const unread = new SvelteMap<string, Unread>();

/** Hold the values of a table: its bytes, or the file that has them, with where that file has each part. */
export function holdValues(uid: string, values: Values, parts?: BlockList): void {
  held.set(uid, { values, parts });
  unread.delete(uid);
}

/** Let the values of a table go: the store holds them, or the table has left the bench. */
export function dropValues(uid: string): void {
  held.delete(uid);
  unread.delete(uid);
}

/** Hold what is held of the table `uid` under its new uid `to`. */
export function renameValues(uid: string, to: string): void {
  const [values, why] = [held.get(uid), unread.get(uid)];
  dropValues(uid);
  if (values) held.set(to, values);
  if (why) unread.set(to, why);
}

/** Leave a table out of every calculation. */
export function closeValues(uid: string, why: Unread): void {
  held.delete(uid);
  unread.set(uid, why);
}

export function clearValues(): void {
  held.clear();
  unread.clear();
}

/** Opens the file of a table again after a read of it failed, and gives whether the same table is there
 *  (TablePlaces). */
export const files: { again: (uid: string) => Promise<boolean> } = {
  again: () => Promise.resolve(false),
};

/** What `t` says of itself, as an object that a worker can get. */
export const plainHeader = (t: AnyTable): TableHeader =>
  $state.snapshot(headerOf(t)) as TableHeader;

/** `t` with its values where they are. Memory keeps the ones that it holds, so they cannot be handed over to a
 *  worker without a copy. Throws when nothing gives them, for example because another tab deleted the table,
 *  and lists the table in `unread`. */
export async function heldTable(t: AnyTable): Promise<HeldTable> {
  const [uid, table] = [tableUid(t), plainHeader(t)];
  const { values, parts = table.parts } = held.get(uid) ?? {
    values: await loadTable(uid).catch(() => undefined),
  };
  if (values instanceof Uint8Array || values instanceof Blob)
    return { table: { ...table, parts }, values };
  throw notRead(t);
}

function notRead(t: AnyTable): Error {
  const uid = tableUid(t);
  const why = unread.get(uid) ?? 'lost';
  unread.set(uid, why);
  return new Error(`${WHY_UNREAD[why]} ${tableName(t)}`);
}

/** The bytes of `values`. Throws as `heldTable`. */
async function bytesOf({ table, values }: HeldTable): Promise<Bytes> {
  if (values instanceof Uint8Array) return values;
  try {
    return new Uint8Array(await values.arrayBuffer());
  } catch {
    throw notRead(table);
  }
}
/** The bytes of the values of `t`. Throws as `heldTable`. */
export const blockBytes = async (t: AnyTable): Promise<Bytes> => bytesOf(await heldTable(t));

/** `t` with its values in memory. Throws as `heldTable`, and where the values are damaged. */
export async function readValues(t: AnyTable): Promise<DeviceTable> {
  const uid = tableUid(t);
  const read = async (): Promise<DeviceTable | undefined> => {
    const stored = await heldTable(t);
    const table = tableIn(stored.table, inMemory(await bytesOf(stored)));
    return isIntact(sourceOf(table.grid)!.block) ? table : undefined;
  };
  const isInFile = held.get(uid)?.values instanceof Blob;
  const table = await read().catch((e: unknown) => {
    if (isInFile) return undefined;
    throw e;
  });
  if (table) {
    unread.delete(uid);
    return table;
  }
  if (isInFile && (await files.again(uid))) {
    const again = await read();
    if (again) return again;
    closeValues(uid, 'damaged');
  }
  throw notRead(t);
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
