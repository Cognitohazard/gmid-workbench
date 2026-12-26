// The files of device tables, from the choice of them to their tables. The import screen opens on the start
// of each file (readSelection). After the screen, a few files at once are read off the page's thread, so that
// the bench stays usable. The tables join the bench in the order of the list, each as soon as it is read. More
// files join the end of the list. The import line (ImportLine.svelte) shows where the reading is.
//
// A table file is open already, so its table joins the bench without a reading.

import {
  conditionPartText,
  damagedFile,
  hasCurrentFacts,
  hasCurrentFindings,
  importStart,
  inMemory,
  isIntact,
  pdkOf,
  type ConditionDimension,
  type StartResult,
  type TableHeader,
  type TableMeta,
  type TableStart,
} from '@gmid/mostab-core';
import { tableUid } from './dashboard';
import { BROWSER_LIMIT } from './devstore';
import { MOVED, type FileOrder, type HeldTable } from './filereading';
import {
  notImported,
  polarityLabel,
  rowOf,
  type Identity,
  type ImportNote,
  type ImportRow,
} from './importscreen';
import type { FoundFile, Place } from './places';
import { checkValues, pagePort, startPort, type Port } from './sheetEvaluator.svelte';
import type { FromWorker } from './sheetjobs';
import type { TableFile } from './tablefiles';

/** What a selection of files holds, each list in the order of the selection. */
export interface Selection {
  /** The rows of the import screen, one for each table. */
  readonly rows: ImportRow[];
  readonly sheets: { readonly name: string; readonly text: string }[];
  readonly failed: { readonly name: string; readonly error: string }[];
}

/** How much of a file is read first for its comments and its header row. */
const START = 2 ** 16;

/** What the start of `file` says of its table. */
async function startOf(
  file: File,
  dimensions: readonly ConditionDimension[],
): Promise<StartResult> {
  for (let size = START; ; size *= 8) {
    const bytes = new Uint8Array(await file.slice(0, size).arrayBuffer());
    const start = importStart(bytes, { filename: file.name, dimensions });
    if (start.ok || !start.isCut || size >= file.size) return start;
  }
}

/** Reads who the table of each CSV is, and each sheet whole. A .json file is a sheet. */
export async function readSelection(
  files: readonly FoundFile[],
  dimensions: readonly ConditionDimension[],
): Promise<Selection> {
  const found: Selection = { rows: [], sheets: [], failed: [] };
  for (const at of files) {
    const { file } = at;
    const { name } = file;
    try {
      if (/\.json$/i.test(name)) {
        found.sheets.push({ name, text: await file.text() });
        continue;
      }
      const start = await startOf(file, dimensions);
      if (start.ok)
        found.rows.push(rowOf(name, start.table, dimensions, { from: { ...at, dimensions } }));
      else found.failed.push({ name, error: start.errors.map((e) => e.message).join(' ') });
    } catch (e) {
      found.failed.push({ name, error: (e as Error).message });
    }
  }
  return found;
}

/** The row of a table file. */
export const rowOfFile = (
  opened: TableFile,
  dimensions: readonly ConditionDimension[],
): ImportRow =>
  rowOf(opened.found.file.name, opened.table, dimensions, {
    from: { ...opened.found, dimensions, opened },
  });

/** Where the tables of CSV files are written: into a folder, or as downloads where there is none. */
export interface SaveTo {
  readonly folder?: Place;
}

/** The files of one confirmed import screen. */
interface Batch {
  /** Where the designer wants the tables of its CSV files, or undefined where they are not written. */
  readonly save: SaveTo | undefined;
  /** The tables that they gave, by uid, with the file of each. */
  readonly tables: Map<string, { readonly name: string; readonly filled: TableMeta['filled'] }>;
  /** Whether the bench went over to the first of its tables, or leaves the active one. */
  isSettled: boolean;
}

/** A file that waits to be read. */
interface WaitingFile extends FoundFile {
  /** The table file, which is not read. */
  readonly opened?: TableFile;
  /** What the import screen says of it. */
  readonly row: Pick<FileOrder, 'name' | 'startedWith' | 'set'>;
  /** Its table as it was confirmed on the import screen. */
  readonly table: TableStart;
  /** Whether the browser keeps the table after a reload. */
  readonly stored: boolean;
  readonly batch: Batch;
}

/** A file that is read now, or that is read and waits until the tables before it have joined the bench. */
class Reading {
  /** Which share of the file is read. */
  share = 0;
  /** What it gave, or undefined where the designer stopped the reading. */
  readonly end: Promise<FileEnd | undefined>;
  stop!: () => void;

  /** `dimensions` are those of the bench now. `onShare` hears each time that more of the file is read. */
  constructor(
    from: WaitingFile,
    readonly dimensions: readonly ConditionDimension[],
    onShare: () => void,
  ) {
    const stopped = new Promise<undefined>((resolve) => (this.stop = () => resolve(undefined)));
    this.end = from.opened
      ? tableIn(from.opened, from)
      : readOne(from, dimensions, stopped, (share) => {
          this.share = share;
          onShare();
        });
  }
}

/** How a table joins the bench. */
export interface Joining {
  readonly stored: boolean;
  /** Whether the bench goes over to the table. */
  readonly isShown: boolean;
  readonly fileName: string;
  /** The table file that has its values. */
  readonly opened?: TableFile;
  /** A download has the table, so it is not lost with the page. */
  readonly isSaved: boolean;
  /** The dimensions of the bench when the file was read. */
  readonly dimensions: readonly ConditionDimension[];
}

/** What a file gave: its table, or why it gave none. `isTooLarge` says that a browser that reads a file
 *  part by part could read it. */
type FileEnd =
  { readonly read: HeldTable } | { readonly refused: string; readonly isTooLarge?: true };

/** A file that gave no table, and why. */
export interface UnreadFile {
  readonly name: string;
  readonly why: string;
  readonly isTooLarge: boolean;
}

/** A file that gave another table than its import screen showed: what the screen shows of the table now, and
 *  what it showed. */
export interface ChangedFile {
  readonly name: string;
  readonly now: string;
  readonly shown: string;
}

/** Whether two files of one import are the same file with the same answers on the screen. The browser gives
 *  no path to tell. */
const isSame = (a: WaitingFile, b: WaitingFile): boolean =>
  a.batch === b.batch &&
  a.file.name === b.file.name &&
  a.file.size === b.file.size &&
  a.file.lastModified === b.file.lastModified &&
  JSON.stringify(a.row.set) === JSON.stringify(b.row.set);

/** What the import screen shows of a table, by its name there, as a reader reads it. */
function shownOf(
  table: TableStart,
  dimensions: readonly ConditionDimension[],
): Map<string, string> {
  const { device, ...condition } = rowOf('', table, dimensions).cells;
  const shown = { device, process: pdkOf(table), polarity: polarityLabel(table) ?? '' };
  const values = Object.entries(condition).map(([n, v]) => [n, v && conditionPartText(n, v)]);
  return new Map([...Object.entries(shown), ...values] as [string, string][]);
}

/** Where a table is another one than its import screen showed, or undefined. */
function changedFile(
  { file, table }: WaitingFile,
  read: TableStart,
  dimensions: readonly ConditionDimension[],
): ChangedFile | undefined {
  const [before, after] = [table, read].map((t) => shownOf(t, dimensions));
  const other = [...after.keys()].filter((n) => before.get(n) !== after.get(n));
  const text = (of: Map<string, string>): string =>
    other.map((n) => of.get(n) || `no ${n}`).join(', ');
  return other.length ? { name: file.name, now: text(after), shown: text(before) } : undefined;
}

/** How often the time that is left is worked out again, in ms. */
const TICK = 1000;

/** How many files are read at once. A core stays for the page, and one for a calculation. */
const AT_ONCE = Math.max(1, (navigator.hardwareConcurrency || 1) - 2);
/** The most that these files hold together [bytes], unless one alone holds more. Their reading takes about three
 *  times as much memory. */
const MOST_AT_ONCE = 2 ** 30;

export class TableImport {
  /** Every file since the line was last closed, those that ended first. */
  #files = $state.raw<readonly WaitingFile[]>([]);
  /** How many of them ended. */
  #ended = $state(0);
  /** The files that the import screens refused, and those whose reading gave no table. */
  #refused = $state.raw<readonly UnreadFile[]>([]);
  #unread = $state.raw<readonly UnreadFile[]>([]);
  /** The files that gave another table than their import screen showed. */
  changed = $state.raw<readonly ChangedFile[]>([]);
  /** The files that are read now, from the current one on. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what is rendered of it is `#ahead`
  readonly #readings = new Map<WaitingFile, Reading>();
  /** How many of their bytes are read. */
  #ahead = $state(0);
  #isReading = $state(false);
  /** Whether the table of the current file joins the bench now. */
  #isJoining = false;
  /** How many files the list had when the designer stopped it, or 0. */
  #stoppedOf = $state(0);
  /** The time that is left in ms, known from the end of the first file on. */
  #left = $state<number>();
  #leftAt = 0;
  /** When the reading began, and the bytes of the files that ended since. */
  #began = 0;
  #bytes = 0;

  constructor(
    readonly bench: {
      /** The condition dimensions of the bench. */
      dimensions: () => readonly ConditionDimension[];
      /** Adds a table to the bench. */
      add: (read: HeldTable, how: Joining) => void;
      /** Writes the table of a CSV file, and gives the table file where it is in a folder. */
      save: (read: HeldTable, csv: FoundFile, to: SaveTo) => Promise<TableFile | undefined>;
      /** Hears about a file whose table did not join the bench. */
      note: (n: ImportNote) => void;
    },
  ) {}

  get isReading(): boolean {
    return this.#isReading;
  }
  get isStopped(): boolean {
    return this.#stoppedOf > 0;
  }
  /** How many files there are. The refused ones count from the end of the reading on, because the import
   *  screen already named them. */
  get total(): number {
    const refused = this.#isReading ? 0 : this.#refused.length;
    return (this.#stoppedOf || this.#files.length) + refused;
  }
  get loaded(): number {
    return this.#ended - this.#unread.length;
  }
  /** Every file that gave no table. */
  get unread(): readonly UnreadFile[] {
    return [...this.#refused, ...this.#unread];
  }
  /** The place of the current file in the list, from 1 on, and its name. It is the first whose table has not
   *  joined the bench. */
  get at(): number {
    return this.#ended + 1;
  }
  get name(): string {
    return this.#files[this.#ended]?.file.name ?? '';
  }
  /** Which share of all the bytes is read. */
  get share(): number {
    const all = bytesIn(this.#files);
    return all ? 1 - this.#unreadBytes() / all : 0;
  }
  get left(): number | undefined {
    return this.#left;
  }
  /** The tables of the files that are not read yet, as they were confirmed. */
  get waiting(): readonly TableStart[] {
    return this.#files.slice(this.#ended).map((f) => f.table);
  }
  #unreadBytes(): number {
    return bytesIn(this.#files.slice(this.#ended)) - this.#ahead;
  }

  /** Adds the files of a confirmed import screen to the end of the list, each with the identity that its
   *  row gives its table. `refused` are the files that the screen named as not imported, and `save` says where
   *  the tables of CSV files are written, if they are. */
  add(
    rows: readonly ImportRow[],
    identities: readonly Identity[],
    stored: boolean,
    refused: Selection['failed'] = [],
    save?: SaveTo,
  ): void {
    const named = refused.map((f) => ({ name: f.name, why: f.error, isTooLarge: false }));
    this.#refused = [...this.#refused, ...named];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
    const batch: Batch = { save, tables: new Map(), isSettled: false };
    const list = [...this.#files];
    for (const [i, { name, table, from, cells, declared }] of rows.entries()) {
      const { dimensions, ...found } = from!;
      const row = $state.snapshot({ name, startedWith: dimensions, set: { cells, declared } });
      const waiting = { ...found, row, table: { ...table, ...identities[i] }, stored, batch };
      if (!list.some((f) => isSame(f, waiting))) list.push(waiting);
    }
    this.#files = list;
    this.#stoppedOf = 0;
    if (this.#isReading) this.#startMore();
    else void this.#read();
  }

  /** The designer works on the active table, so a table that arrives later doesn't take its place. */
  settle(): void {
    for (const { batch } of this.#files) batch.isSettled = true;
  }

  /** Stops the reading. The tables that are read stay. */
  stop(): void {
    this.#stoppedOf = this.#files.length;
    // A table that is written now joins the bench.
    this.#files = this.#files.slice(0, this.#ended + (this.#isJoining ? 1 : 0));
    this.#isReading = this.#isJoining;
    for (const { stop } of this.#readings.values()) stop();
    this.#readings.clear();
    this.#hearShares();
  }

  /** Closes the line about a reading that ended. */
  close(): void {
    this.#files = [];
    this.#refused = this.#unread = [];
    this.changed = [];
    this.#ended = this.#stoppedOf = 0;
  }

  async #read(): Promise<void> {
    this.#isReading = true;
    this.#began = performance.now();
    this.#bytes = 0;
    this.#left = undefined;
    while (this.#ended < this.#files.length) {
      this.#startMore();
      const from = this.#files[this.#ended];
      const { name } = from.file;
      const { end, dimensions } = this.#readings.get(from)!;
      const got = await end;
      if (!got) return; // stopped
      if ('read' in got) {
        this.#isJoining = true;
        await this.#join(got.read, from, dimensions);
        this.#isJoining = false;
      } else
        this.#unread = [...this.#unread, { name, why: got.refused, isTooLarge: !!got.isTooLarge }];
      this.#readings.delete(from);
      this.#bytes += bytesIn([from]);
      this.#ended++;
      this.#hearShares();
    }
    this.#isReading = false;
    if (!this.isStopped && !this.unread.length && !this.changed.length) this.close();
  }

  /** Starts the reading of the current file and of those after it that can be read at the same time. */
  #startMore(): void {
    let bytes = 0;
    for (const from of this.#files.slice(this.#ended, this.#ended + AT_ONCE)) {
      bytes += bytesIn([from]);
      if (this.#readings.size && bytes > MOST_AT_ONCE) return;
      if (this.#readings.has(from)) continue;
      const dimensions = this.bench.dimensions();
      this.#readings.set(from, new Reading(from, dimensions, () => this.#hearShares()));
    }
  }

  async #join(
    read: HeldTable,
    from: WaitingFile,
    dimensions: readonly ConditionDimension[],
  ): Promise<void> {
    const { table } = read;
    const { batch, stored, file } = from;
    const uid = tableUid(table);
    // The same table twice in one import is one table: the first occurrence stands. Two files can hold
    // one table and differ in what they declare (one states the `tt` the other leaves to the default):
    // the first still stands, and the line says which was set aside, since the two are not the same file.
    const { filled } = table.meta;
    const first = batch.tables.get(uid);
    if (first) {
      if (JSON.stringify(first.filled) !== JSON.stringify(filled))
        this.bench.note(
          notImported(
            file.name,
            `It holds the same table as ${first.name}, which declares ${first.filled?.length ? 'less' : 'more'} of its device and condition.`,
          ),
        );
      return;
    }
    batch.tables.set(uid, { name: file.name, filled });
    const saved = from.opened ? undefined : await this.#save(read, from);
    const opened = from.opened ?? saved?.file;
    const isShown = !batch.isSettled;
    batch.isSettled = true;
    this.bench.add(opened ? { table, values: opened.values } : read, {
      stored,
      isShown,
      fileName: file.name,
      opened,
      isSaved: !!saved,
      dimensions,
    });
    const changed = changedFile(from, table, dimensions);
    if (changed) this.changed = [...this.changed, changed];
  }

  /** Writes a table where the designer wants it. A table that is not written joins the bench as it was read. */
  async #save(
    read: HeldTable,
    from: WaitingFile,
  ): Promise<{ readonly file?: TableFile } | undefined> {
    const { save } = from.batch;
    if (!save) return undefined;
    try {
      return { file: await this.bench.save(read, from, save) };
    } catch (e) {
      const { name } = from.file;
      this.bench.note({ name, what: 'is not saved as .gmid', why: (e as Error).message });
      return undefined;
    }
  }

  /** Works out how far the reading is, and once in a while the time that is left. */
  #hearShares(): void {
    let ahead = 0;
    for (const [from, { share }] of this.#readings) ahead += share * bytesIn([from]);
    this.#ahead = ahead;
    const now = performance.now();
    if (!this.#bytes || now - this.#leftAt < TICK) return;
    this.#leftAt = now;
    this.#left = ((now - this.#began) / (this.#bytes + ahead)) * this.#unreadBytes();
  }
}

/** The table of a table file, with the identity that the import screen gave it. What an earlier build of the app
 *  found in the values is found again, and so is what depends on the temperature where that one changed. */
async function tableIn(
  opened: TableFile,
  { table: { id, meta }, place, stored }: WaitingFile,
): Promise<FileEnd> {
  const { values } = opened;
  const table = { ...opened.table, id, meta };
  const isCurrent = hasCurrentFacts(table) && hasCurrentFindings(table);
  // The browser keeps a copy of a file that it can't open again, so a damaged file is named before.
  const isCopied = stored && !place.handle && values.size <= BROWSER_LIMIT;
  const checked = !isCurrent
    ? await checkValues(table, values).catch((e: unknown) => (e as Error).message)
    : isCopied && (await isDamaged(table, values))
      ? 'unread'
      : table;
  if (typeof checked === 'object') return { read: { values, table: checked } };
  return {
    refused: checked === 'unread' ? damagedFile().errors[0].message : checked,
  };
}

/** Whether a file has other values than those that were written. A file that can't be read is not known to. */
async function isDamaged({ parts }: TableHeader, values: Blob): Promise<boolean> {
  const bytes = await values.arrayBuffer().catch(() => undefined);
  return !!bytes && !isIntact({ ...parts!, ...inMemory(new Uint8Array(bytes)) });
}

/** Reads one file in a worker of its own, which gives its memory back at the end. Undefined where `stopped`
 *  comes first. */
function readOne(
  { file, row }: WaitingFile,
  dimensions: readonly ConditionDimension[],
  stopped: Promise<undefined>,
  hearShare: (share: number) => void,
): Promise<FileEnd | undefined> {
  const order = (source: FileOrder['source']): { file: FileOrder } => ({
    file: { source, dimensions, ...row },
  });
  let port: Port;
  const read = new Promise<FileEnd>((resolve) => {
    let isRunning = false;
    const hear = (m: FromWorker): void => {
      isRunning = true;
      if ('share' in m) hearShare(m.share);
      else if ('needsBytes' in m) void sendBytes();
      else if ('read' in m || 'refused' in m) resolve(m);
    };
    const sendBytes = async (): Promise<void> => {
      try {
        const bytes = await file.arrayBuffer();
        port.postMessage(order(bytes), [bytes]);
      } catch {
        const isThere = await file
          .slice(0, 1)
          .arrayBuffer()
          .then(
            () => true,
            () => false,
          );
        resolve(isThere ? { refused: TOO_LARGE, isTooLarge: true } : { refused: MOVED });
      }
    };
    port = startPort(hear, (e) => {
      if (isRunning) return resolve({ refused: e.message });
      // A worker that stops before it says anything can't run here, so the page reads the file.
      port = pagePort(hear);
      port.postMessage(order(file));
    });
    port.postMessage(order(file));
  });
  return Promise.race([read, stopped]).finally(() => port.terminate());
}

/** Why the page could not read a whole file where a worker can't read its parts. */
const TOO_LARGE = 'too large for this browser when the app is opened from a file';

/** How many bytes of these files have to be read. */
const bytesIn = (files: readonly WaitingFile[]): number =>
  files.reduce((n, f) => n + (f.opened ? 0 : f.file.size), 0);
