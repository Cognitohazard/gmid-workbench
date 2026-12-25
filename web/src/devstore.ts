// Local persistence for loaded device tables — IndexedDB, because a characterization
// grid (megabytes of Float64Array) is far past localStorage budgets and structured
// clone stores Maps and typed arrays natively. Client-only like everything else: the
// data never leaves the machine. Only a table the user chose to keep across reloads is
// written here; a session-only table lives in memory and is never passed to putTable.
// Each stored table has a second, small record, which holds everything but its values, so the app
// starts without reading a table (TableEntry). Both are written and deleted together.
// Every stored table is listed in Settings > Stored data (marked stored, with its size and
// import date, a keep box that turns it session-only and deletes the stored copy, and a
// Delete), "Remove every table" there wipes the store, and the gear carries a dot while
// anything is stored — so what is retained is always inspectable and deletable. Storage
// failures never throw: blocked or unavailable storage (private mode, some file://
// contexts) degrades to in-memory only, and the write and delete calls report whether they
// took effect so the page can say so instead of showing a table as stored when it is not.

import {
  DEFAULT_TEMP_C,
  arrayOf,
  conditionOf,
  headerOf,
  lengthOf,
  type AnyTable,
  type Column,
  type DeviceTable,
  type QAWarning,
  type TableHeader,
} from '@gmid/mostab-core';

const DB = 'gmid';
/** The tables with their values. */
const TABLES = 'tables';
/** What the app keeps of each table without its values (TableEntry), under the same key. */
const ENTRIES = 'entries';

/** What the bench holds of a loaded table, and what the browser stores beside its values. The app
 *  starts from these entries and reads the values of a table when something asks for them. */
export interface TableEntry {
  readonly table: TableHeader;
  /** The size of its values (tableBytes). */
  readonly bytes: number;
  /** When it was imported (ms since the epoch); absent for a record stored before the date was
   *  recorded. */
  readonly importedAt?: number;
  /** What the data checks found, and the build of the app whose checks they were. */
  readonly warnings: readonly QAWarning[];
  readonly checkedBy: string;
}

/**
 * What one record of TABLES holds: the table and when it was imported. Records written before the date
 * was kept are the bare DeviceTable; both shapes are read back (see unwrap), and a bare one simply has
 * no import date.
 */
interface StoredRecord {
  v: 1;
  table: DeviceTable;
  importedAt?: number;
}

/** A build that changes the content hash of a table (tableContentHash) raises the version, so that the
 *  next start makes every entry again. */
interface StoredEntry {
  v: 1;
  entry: TableEntry;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Version 1 had no entries. The tables stay as they are, and the next start writes their entries.
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      for (const store of [TABLES, ENTRIES])
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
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

/** One transaction over a table and its entry, so neither is ever stored or deleted alone. */
async function txn<T>(
  mode: IDBTransactionMode,
  run: (tables: IDBObjectStore, entries: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await open();
  try {
    const tx = db.transaction([TABLES, ENTRIES], mode);
    // Both are awaited together so neither rejection goes unhandled.
    const [result] = await Promise.all([
      run(tx.objectStore(TABLES), tx.objectStore(ENTRIES)),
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

/** Run a write; true when it committed, false when storage refused or is unavailable. */
const attempt = (
  run: (tables: IDBObjectStore, entries: IDBObjectStore) => Promise<unknown>,
): Promise<boolean> =>
  inOrder(async () => {
    try {
      await txn('readwrite', run);
      return true;
    } catch {
      return false;
    }
  });

/**
 * Store one table with its entry under its uid; re-storing the same uid replaces the old copy.
 * Resolves false when the write did not commit (storage blocked, full or unavailable). Both must be
 * plain objects: structured clone refuses a reactive proxy.
 */
export function putTable(uid: string, table: DeviceTable, entry: TableEntry): Promise<boolean> {
  const { importedAt } = entry;
  const record: StoredRecord =
    importedAt === undefined ? { v: 1, table } : { v: 1, table, importedAt };
  savesRunning++;
  return attempt((tables, entries) =>
    Promise.all([req(tables.put(record, uid)), putIn(entries, uid, entry)]),
  ).finally(() => savesRunning--);
}

const putIn = (entries: IDBObjectStore, uid: string, entry: TableEntry): Promise<unknown> =>
  req(entries.put({ v: 1, entry } satisfies StoredEntry, uid));

/** Store a new entry of a table. A table that is no longer stored gets none. */
export function putEntry(uid: string, entry: TableEntry): Promise<boolean> {
  return attempt(async (tables, entries) => {
    if (await req(tables.count(uid))) await putIn(entries, uid, entry);
  });
}

// Saves asked for that have not yet committed or failed. A page that closes while one runs loses
// that table, so the page asks before it unloads.
let savesRunning = 0;
/** True while a table's save to the store has not yet finished. */
export const savesPending = (): boolean => savesRunning > 0;

/** Store a table under another uid with its new entry, and delete the record under the old one. A write
 *  that does not commit leaves the table stored as it was, and resolves false. */
export function moveTable(from: string, uid: string, entry: TableEntry): Promise<boolean> {
  return attempt(async (tables, entries) => {
    const raw: unknown = await req(tables.get(from));
    if (raw === undefined) throw new Error('no stored table to move');
    const { id, meta } = entry.table;
    const table = { ...unwrap(raw).table, id, meta };
    const record: StoredRecord = { v: 1, table, importedAt: entry.importedAt };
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
  return attempt((...stores) => Promise.all(stores.map((s) => req(s.delete(uid)))));
}

export function clearTables(): Promise<boolean> {
  return attempt((...stores) => Promise.all(stores.map((s) => req(s.clear()))));
}

/** A record as read back. */
interface ReadRecord {
  /** Still unvalidated (see saneTable). */
  readonly table: DeviceTable;
  readonly importedAt?: number;
  /** The size of the axis columns that the record holds and `table` does not (dropAxisColumns). */
  readonly axisBytes: number;
}

function unwrap(raw: unknown): ReadRecord {
  const held = unwrapped(raw);
  return { ...held, axisBytes: dropAxisColumns(held.table) };
}

/** Takes the coordinates of every point out of a table, and gives their size in bytes. Earlier builds
 *  stored them as columns, and the axes give them. */
function dropAxisColumns(t: AnyTable | undefined): number {
  const columns = t?.grid?.quantities as Map<string, unknown> | Set<string> | undefined;
  if (!(columns instanceof Map || columns instanceof Set) || !Array.isArray(t?.grid.axes)) return 0;
  let bytes = 0;
  for (const a of t.grid.axes) {
    const column = columns instanceof Map ? columns.get(a?.name) : undefined;
    if (ArrayBuffer.isView(column)) bytes += column.byteLength;
    columns.delete(a?.name);
  }
  return bytes;
}

function unwrapped(raw: unknown): { table: DeviceTable; importedAt?: number } {
  // A bare table has a grid; a record written with its date holds the table under `table`.
  if (raw && typeof raw === 'object' && 'table' in raw && !('grid' in raw)) {
    const { table, importedAt } = raw as Partial<StoredRecord>;
    return {
      table: table as DeviceTable,
      importedAt:
        typeof importedAt === 'number' && Number.isFinite(importedAt) ? importedAt : undefined,
    };
  }
  return { table: raw as DeviceTable };
}

/**
 * The key of every stored table with its entry, which a table that an earlier build stored is
 * without; [] when storage is empty, and null when it is unavailable, so a caller never reads an
 * unreadable store as an empty one. The key matters: it is the uid of the algorithm that stored the
 * record, and deletion must target it — a uid recomputed by a newer algorithm can differ, and
 * deleting by the recomputed value would strand the record invisibly.
 */
export async function loadEntries(): Promise<{ key: string; entry?: TableEntry }[] | null> {
  try {
    return await txn('readonly', async (tables, entries) => {
      const [keys, held, records] = await Promise.all([
        req(tables.getAllKeys()),
        req(entries.getAllKeys()),
        req(entries.getAll()),
      ]);
      const of = new Map(held.map((k, i) => [String(k), records[i] as StoredEntry]));
      return keys.map((k) => {
        const held = of.get(String(k));
        dropAxisColumns(held?.entry?.table);
        return {
          key: String(k),
          entry: held?.v === 1 && saneEntry(held.entry) ? held.entry : undefined,
        };
      });
    });
  } catch {
    return null;
  }
}

/** One stored table with its values, as its record holds it (still unvalidated — see saneTable), once
 *  every write asked for before has ended; undefined when there is none under the key. Throws when the
 *  store cannot be read. */
export async function loadTable(key: string): Promise<ReadRecord | undefined> {
  await writes;
  return txn('readonly', async (tables) => {
    const raw: unknown = await req(tables.get(key));
    return raw === undefined ? undefined : unwrap(raw);
  });
}

/** The entry of a table whose values are at hand. */
export const entryOf = (
  table: DeviceTable,
  warnings: readonly QAWarning[],
  checkedBy: string,
  importedAt?: number,
): TableEntry => ({
  table: headerOf(table),
  bytes: tableBytes(table),
  warnings,
  checkedBy,
  importedAt,
});

/** Approximate size of a table's stored record in bytes: its axis vectors and quantity
 *  columns, which are all but a few hundred bytes of it. */
function tableBytes(dt: DeviceTable): number {
  let n = 0;
  for (const a of dt.grid.axes) n += a.values.byteLength;
  for (const col of dt.grid.quantities.values()) n += arrayOf(col).byteLength;
  return n;
}

/**
 * A stored table restored with the one part of the importer's record of filled-in identity
 * (TableMeta.filled) that can be read back from a table stored before the record existed: the
 * importer sets `meta.temp` from a `# temp:` header and from nothing else, so a stored table
 * without one was read at the default temperature, which is said like any other default. Its
 * corner and device name cannot be told apart from declared ones and are left as stored. A
 * table that carries the record, or a temperature, is returned as it is.
 */
export function withRecordedFill(dt: DeviceTable): DeviceTable {
  if (dt.meta.filled !== undefined || dt.meta.temp !== undefined) return dt;
  // A stored identity at any temperature other than the default was declared: the default is
  // the only value the importer ever fills in.
  if (conditionOf(dt.id).temp !== DEFAULT_TEMP_C) return dt;
  return { ...dt, meta: { ...dt.meta, filled: ['temp'] } };
}

/**
 * Structural soundness of a restored record, checked before QA or lookup ever see
 * it: real, finite, strictly ascending axis vectors, a `shape` that agrees with
 * them, and every quantity column sized to the axis grid. IndexedDB contents are
 * still untrusted input — a corrupt or hand-edited record must be skipped, not
 * handed to interpolation.
 */
export function saneTable(dt: DeviceTable | undefined): dt is DeviceTable {
  if (!dt?.id?.device || !(dt.grid?.quantities instanceof Map) || !saneHeader(dt)) return false;
  const n = dt.grid.shape.reduce((a, b) => a * b, 1);
  if (dt.grid.quantities.size === 0) return false;
  for (const [k, col] of dt.grid.quantities)
    if (typeof k !== 'string' || !isColumn(col) || lengthOf(col) !== n) return false;
  return true;
}

const isColumn = (col: Column | undefined): boolean =>
  col instanceof Float64Array || col?.six instanceof Float32Array;

/** The same check of a stored entry. One that fails is made again from its table. */
const saneEntry = (e: TableEntry | undefined): boolean =>
  !!e?.table?.id?.device &&
  e.table.grid?.quantities instanceof Set &&
  typeof e.table.facts?.contentHash === 'string' &&
  Array.isArray(e.table.facts.storedReads) &&
  Array.isArray(e.warnings) &&
  saneHeader(e.table);

/** The part of the check that reads no column. */
function saneHeader(dt: AnyTable): boolean {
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
  const { axes, shape } = dt.grid;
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
