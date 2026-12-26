// Local persistence for loaded device tables — IndexedDB, because a characterization
// grid (megabytes of Float64Array) is far past localStorage budgets and structured
// clone stores Maps and typed arrays natively. Client-only like everything else: the
// data never leaves the machine. Only a table the user chose to keep across reloads is
// written here; a session-only table lives in memory and is never passed to putTable.
// The values of a table are stored as a file, which the browser gives back without reading it. So a calculation
// can read a part of them without the rest. A second, small record holds everything else that the bench says of
// the table, so the app starts without opening a file (TableEntry). Both are written and deleted
// together. A table that the app reads from a file of the designer has only the small record, and a third one
// holds the folder or the file (places.ts).
// Every stored table is listed in Settings > Stored data (marked stored, with its size and
// import date, a keep box that turns it session-only and deletes the stored copy, and a
// Delete), "Remove every table" there wipes the store, and the gear carries a dot while
// anything is stored — so what is retained is always inspectable and deletable. Storage
// failures never throw: blocked or unavailable storage (private mode, some file://
// contexts) degrades to in-memory only, and the write and delete calls report whether they
// took effect so the page can say so instead of showing a table as stored when it is not.

import { isBlockList, type AnyTable, type TableHeader } from '@gmid/mostab-core';
import type { Place } from './places';

const DB = 'gmid';
/** The values of each table. */
const TABLES = 'tables';
/** What the app keeps of each table without its values (TableEntry), under the same key. */
const ENTRIES = 'entries';
/** The folders and files of the designer that entries name, by their id. */
const PLACES = 'places';
const STORES = [TABLES, ENTRIES, PLACES] as const;
/** The index of ENTRIES by the place that an entry names. */
const BY_PLACE = 'place';

/** The most that the browser keeps of all tables together [bytes]. All 99 tables of the open processes in one
 *  finger width take 0.6 GB, and a set that doesn't fit is one of which a second copy takes too much room. */
export const BROWSER_LIMIT = 1e9;

/** Where the file of a table is. */
export interface FilePlace {
  /** The id of its folder, or of the file itself (Place). */
  readonly place: string;
  /** Where the file is in the folder, or its name. */
  readonly path: string;
  /** What tells the table in the file from every other one (fileKey). The designer can have given the table
   *  another condition on the bench. */
  readonly key: string;
}

/** What the bench holds of a loaded table, and what the browser stores beside its values. The app
 *  starts from these entries and reads the values of a table when something asks for them. */
export interface TableEntry {
  readonly table: TableHeader;
  /** The size of its values. */
  readonly bytes: number;
  /** When it was imported (ms since the epoch); absent for a record stored before the date was
   *  recorded. */
  readonly importedAt?: number;
  /** The name of the file that it was imported from. */
  readonly fileName?: string;
  /** The file of the designer that has its values. The browser keeps none of them then. */
  readonly from?: FilePlace;
}

/** A table on the bench. */
export interface LoadedTable extends TableEntry {
  /** Kept in this browser across reloads, with its values or with the place of its file; false for a table of
   *  this session only. */
  stored: boolean;
  /** It is for this session only because this browser has no room for it. */
  noRoom?: true;
}

/** What one record of TABLES holds. The records of earlier builds hold the whole table (earliertables.ts). */
interface StoredValues {
  v: 2;
  /** One block. It never stands on a file of the designer (putTable). */
  values: Blob;
}

interface StoredEntry {
  v: 2;
  entry: TableEntry;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Version 1 had no entries, and the records of versions 1 and 2 hold whole tables. They stay as they are,
    // and the next start stores them again.
    const req = indexedDB.open(DB, 4);
    req.onupgradeneeded = () => {
      for (const store of STORES)
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      const entries = req.transaction!.objectStore(ENTRIES);
      if (!entries.indexNames.contains(BY_PLACE)) entries.createIndex(BY_PLACE, 'entry.from.place');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Promisify one IndexedDB request. */
function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Settles when the transaction commits; rejects when it aborts. A write is only on disk once
 *  its transaction completes — a request can succeed and its transaction still abort (a quota
 *  error is reported that way). */
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

type Stores = [tables: IDBObjectStore, entries: IDBObjectStore, places: IDBObjectStore];

/** One transaction over a table, its entry and its place, so none is ever stored or deleted alone. */
async function txn<T>(
  mode: IDBTransactionMode,
  run: (...stores: Stores) => Promise<T>,
): Promise<T> {
  const db = await open();
  try {
    const tx = db.transaction([...STORES], mode);
    // Both are awaited together so neither rejection goes unhandled.
    const [result] = await Promise.all([
      run(...(STORES.map((s) => tx.objectStore(s)) as Stores)),
      committed(tx),
    ]);
    return result;
  } finally {
    db.close();
  }
}

// Writes run one after another in the order they were asked for. Each opens its own
// connection, and without this a delete asked for after a put (a table imported, then
// turned session-only at once) could commit first and leave the stored copy behind.
let writes: Promise<unknown> = Promise.resolve();
function inOrder(op: () => Promise<boolean>): Promise<boolean> {
  const next = writes.then(op, op);
  writes = next;
  return next;
}

/** Run a write; true when it committed, false when storage refused or is unavailable. `run` gets what `first`
 *  gives, which runs when it is the turn of the write. */
const attempt = <T = void>(
  run: (stores: Stores, given: T) => Promise<unknown>,
  first?: () => Promise<T>,
): Promise<boolean> =>
  inOrder(async () => {
    try {
      const given = (await first?.()) as T;
      await txn('readwrite', (...stores) => run(stores, given));
      return true;
    } catch {
      return false;
    }
  });

/**
 * Store the values of one table with its entry under its uid; re-storing the same uid replaces the old copy.
 * `before` is the key of the record of the same table that goes then, where it has another one.
 * Resolves false when the write did not commit (storage blocked, full or unavailable), and then every record
 * is as it was. The entry must be a plain object: structured clone refuses a reactive proxy.
 */
export function putTable(
  uid: string,
  values: Blob | Uint8Array<ArrayBuffer>,
  entry: TableEntry,
  before = uid,
): Promise<boolean> {
  savesRunning++;
  return attempt(
    async (stores, bytes) => {
      const [tables, entries] = stores;
      const record: StoredValues = { v: 2, values: new Blob([bytes]) };
      await Promise.all([
        req(tables.put(record, uid)),
        putIn(entries, uid, entry),
        ...(before === uid ? [] : [tables, entries].map((s) => req(s.delete(before)))),
      ]);
      await forgetPlaces(stores);
    },
    // WebKit stores the whole file where it is asked to store a part of a file of the designer. So the part is
    // read first, for one table at a time.
    async () => (values instanceof Blob ? values.arrayBuffer() : values),
  ).finally(() => savesRunning--);
}

const putIn = (entries: IDBObjectStore, uid: string, entry: TableEntry): Promise<unknown> =>
  req(entries.put({ v: 2, entry } satisfies StoredEntry, uid));

/** Store a new entry of a table. A table that is no longer stored gets none. */
export function putEntry(uid: string, entry: TableEntry): Promise<boolean> {
  return attempt(async ([, entries]) => {
    if (await req(entries.count(uid))) await putIn(entries, uid, entry);
  });
}

/** Store the entry of a table that the app reads from `place`. The browser then keeps no values of it. `before`
 *  is the key of the record of the same table that goes then, where it has another one. */
export function putFileEntry(
  uid: string,
  entry: TableEntry,
  place: Place,
  before = uid,
): Promise<boolean> {
  return attempt(async (stores) => {
    const [tables, entries, places] = stores;
    await Promise.all([
      req(places.put(place, place.id)),
      putIn(entries, uid, entry),
      req(tables.delete(before)),
      ...(before === uid ? [] : [req(entries.delete(before))]),
    ]);
    await forgetPlaces(stores);
  });
}

/** Store what changed of a place. A place that no entry names is not stored. */
export function putPlace(place: Place): Promise<boolean> {
  return attempt(async ([, , places]) => {
    if (await req(places.count(place.id))) await req(places.put(place, place.id));
  });
}

/** Deletes each place that no entry names. */
async function forgetPlaces([, entries, places]: Stores): Promise<void> {
  const by = entries.index(BY_PLACE);
  for (const id of await req(places.getAllKeys()))
    if (!(await req(by.count(id)))) await req(places.delete(id));
}

// Saves asked for that have not yet committed or failed. A page that closes while one runs loses
// that table, so the page asks before it unloads.
let savesRunning = 0;
/** True while a table's save to the store has not yet finished. */
export const savesPending = (): boolean => savesRunning > 0;

/** Store a table under another uid with its new entry, and delete the record under the old one. A write
 *  that does not commit leaves the table stored as it was, and resolves false. */
export function moveTable(from: string, uid: string, entry: TableEntry): Promise<boolean> {
  return attempt(async ([tables, entries]) => {
    const record: unknown = await req(tables.get(from));
    if (record === undefined) throw new Error('no stored table to move');
    await Promise.all([
      req(tables.put(record, uid)),
      putIn(entries, uid, entry),
      req(tables.delete(from)),
      req(entries.delete(from)),
    ]);
  });
}

/** Delete one stored table; resolves false when the delete did not commit. */
export function deleteTable(uid: string): Promise<boolean> {
  return attempt(async (stores) => {
    const [tables, entries] = stores;
    await Promise.all([tables, entries].map((s) => req(s.delete(uid))));
    await forgetPlaces(stores);
  });
}

export function clearTables(): Promise<boolean> {
  return attempt((stores) => Promise.all(stores.map((s) => req(s.clear()))));
}

/** What the browser holds at the start of the app. */
export interface Stored {
  /** The key of every stored table with its entry, which a table that an earlier build stored is without. */
  readonly tables: readonly { readonly key: string; readonly entry?: TableEntry }[];
  /** The places that entries name, by their id. */
  readonly places: ReadonlyMap<string, Place>;
}

/**
 * Every stored table and place; null when the store is unavailable, so a caller never reads an
 * unreadable store as an empty one. The key matters: it is the uid of the algorithm that stored the
 * record, and deletion must target it — a uid recomputed by a newer algorithm can differ, and
 * deleting by the recomputed value would strand the record invisibly.
 */
export async function loadStored(): Promise<Stored | null> {
  try {
    return await txn('readonly', async (tables, entries, places) => {
      const [keys, held, records, found] = await Promise.all([
        req(tables.getAllKeys()),
        req(entries.getAllKeys()),
        req(entries.getAll()),
        req(places.getAll() as IDBRequest<Place[]>),
      ]);
      const of = new Map(held.map((k, i) => [String(k), records[i] as StoredEntry]));
      const known = new Map(found.map((p) => [p.id, p]));
      const inFiles = [...of].filter(([, e]) => known.has(e.entry?.from?.place ?? ''));
      const all = new Set([...keys.map(String), ...inFiles.map(([k]) => k)]);
      const entryOf = (key: string): TableEntry | undefined => {
        const held = of.get(key);
        return held?.v === 2 && saneEntry(held.entry) ? held.entry : undefined;
      };
      return { tables: [...all].map((key) => ({ key, entry: entryOf(key) })), places: known };
    });
  } catch {
    return null;
  }
}

/** What one record of TABLES holds, once every write asked for before has ended: the values of a table, or
 *  the record of an earlier build (earliertables.ts). Undefined when there is none under the key. Throws when
 *  the store cannot be read. */
export async function loadTable(key: string): Promise<Blob | { earlier: unknown } | undefined> {
  await writes;
  const raw = await txn('readonly', (tables) => req<unknown>(tables.get(key)));
  if (raw === undefined) return undefined;
  const { v, values } = raw as Partial<StoredValues>;
  return v === 2 && values instanceof Blob ? values : { earlier: raw };
}

/** Whether a stored entry is sound. IndexedDB contents are untrusted input, so a corrupt or hand-edited record
 *  must be skipped, not handed to interpolation. */
const saneEntry = ({ table }: Partial<TableEntry> = {}): boolean =>
  !!table?.id?.device &&
  saneHeader(table) &&
  table.grid.quantities instanceof Set &&
  isBlockList(table.parts ?? {}, table.grid.axes, table.grid.quantities.size) &&
  !!table.facts;

/** Whether what a restored table says of itself is sound: real, finite, strictly ascending axis vectors, and a
 *  `shape` that agrees with them. */
export function saneHeader(dt: AnyTable): boolean {
  // The record of filled-in identity is read with `includes` everywhere a label or a nominal is
  // decided, so a stored one has to be the list the importer writes.
  const filled: unknown = dt.meta?.filled;
  if (
    filled !== undefined &&
    !(Array.isArray(filled) && filled.every((f) => typeof f === 'string'))
  )
    return false;
  // The condition is read as a record of text and number values everywhere it is compared or
  // labelled, in either stored identity shape.
  const id: unknown = dt.id;
  const cond: unknown =
    typeof id === 'object' && id !== null && 'condition' in id
      ? id.condition
      : { corner: (id as { corner?: unknown }).corner, temp: (id as { temp?: unknown }).temp };
  if (
    typeof cond !== 'object' ||
    cond === null ||
    !Object.values(cond).every((v) => typeof v === 'string' || typeof v === 'number')
  )
    return false;
  const { axes, shape } = dt.grid ?? {};
  if (!Array.isArray(axes) || axes.length === 0) return false;
  if (!Array.isArray(shape) || shape.length !== axes.length) return false;
  for (let i = 0; i < axes.length; i++) {
    const a = axes[i];
    if (typeof a?.name !== 'string' || !(a.values instanceof Float64Array)) return false;
    if (a.values.length === 0 || shape[i] !== a.values.length) return false;
    for (let j = 0; j < a.values.length; j++) {
      if (!Number.isFinite(a.values[j])) return false;
      if (j > 0 && a.values[j] <= a.values[j - 1]) return false;
    }
  }
  return true;
}
