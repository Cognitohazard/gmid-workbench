// The files of device tables, from the choice of them to their tables. The import screen opens on the start
// of each file (readSelection). After the screen, the files are read one after another and off the page's
// thread, so that the bench stays usable, and each table joins the bench as soon as it is read. More files
// join the end of the list. The import line (ImportLine.svelte) shows where the reading is.

import {
  conditionPartText,
  importStart,
  pdkOf,
  type ConditionDimension,
  type StartResult,
  type TableMeta,
  type TableStart,
} from '@gmid/mostab-core';
import { tableUid } from './dashboard';
import { MOVED, type FileOrder, type FileReply, type ReadTable } from './filereading';
import {
  notImported,
  polarityLabel,
  rowOf,
  type Identity,
  type ImportNote,
  type ImportRow,
} from './importscreen';
import { pagePort, startPort, type Port } from './sheetEvaluator.svelte';
import type { FromWorker } from './sheetjobs';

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

/** Reads who the table of each file is, and each sheet whole. A .json file is a sheet, and any other file is
 *  a table. */
export async function readSelection(
  files: readonly File[],
  dimensions: readonly ConditionDimension[],
): Promise<Selection> {
  const found: Selection = { rows: [], sheets: [], failed: [] };
  for (const file of files) {
    const { name } = file;
    try {
      if (/\.json$/i.test(name)) {
        found.sheets.push({ name, text: await file.text() });
        continue;
      }
      const start = await startOf(file, dimensions);
      if (start.ok)
        found.rows.push(rowOf(name, start.table, dimensions, { from: { file, dimensions } }));
      else found.failed.push({ name, error: start.errors.map((e) => e.message).join(' ') });
    } catch (e) {
      found.failed.push({ name, error: (e as Error).message });
    }
  }
  return found;
}

/** The files of one confirmed import screen. */
interface Batch {
  /** The tables that they gave, by uid, with the file of each. */
  readonly tables: Map<string, { readonly name: string; readonly filled: TableMeta['filled'] }>;
  /** Whether the bench went over to the first of its tables, or leaves the active one. */
  isSettled: boolean;
}

/** A file that waits to be read. */
interface WaitingFile {
  readonly file: File;
  /** What the import screen says of it. */
  readonly row: Pick<FileOrder, 'name' | 'startedWith' | 'set'>;
  /** Its table as it was confirmed on the import screen. */
  readonly table: TableStart;
  /** Whether the browser keeps the table after a reload. */
  readonly stored: boolean;
  readonly batch: Batch;
}

/** How a table joins the bench. */
export interface Joining {
  readonly stored: boolean;
  /** Whether the bench goes over to the table. */
  readonly isShown: boolean;
  readonly fileName: string;
  /** The dimensions of the bench when the file was read. */
  readonly dimensions: readonly ConditionDimension[];
}

/** What a file gave: its table, or why it gave none. `isTooLarge` says that a browser that reads a file
 *  part by part could read it. */
type FileEnd =
  Extract<FileReply, { read: unknown }> | { readonly refused: string; readonly isTooLarge?: true };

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
  /** Which share of the current file is read. */
  #share = $state(0);
  #isReading = $state(false);
  /** How many files the list had when the designer stopped it, or 0. */
  #stoppedOf = $state(0);
  /** The time that is left in ms, known from the end of the first file on. */
  #left = $state<number>();
  #leftAt = 0;
  /** When the reading began, and the bytes of the files that ended since. */
  #began = 0;
  #bytes = 0;
  /** Ends the reading of the current file without its table. */
  #endOne: (() => void) | undefined;

  constructor(
    readonly bench: {
      /** The condition dimensions of the bench. */
      dimensions: () => readonly ConditionDimension[];
      /** Adds a table to the bench. */
      add: (read: ReadTable, how: Joining) => void;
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
  /** The place of the current file in the list, from 1 on, and its name. */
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
    const [current, ...later] = this.#files.slice(this.#ended);
    return current ? (1 - this.#share) * current.file.size + bytesIn(later) : 0;
  }

  /** Adds the files of a confirmed import screen to the end of the list, each with the identity that its
   *  row gives its table. `refused` are the files that the screen named as not imported. */
  add(
    rows: readonly ImportRow[],
    identities: readonly Identity[],
    stored: boolean,
    refused: Selection['failed'],
  ): void {
    const named = refused.map((f) => ({ name: f.name, why: f.error, isTooLarge: false }));
    this.#refused = [...this.#refused, ...named];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
    const batch: Batch = { tables: new Map(), isSettled: false };
    const list = [...this.#files];
    for (const [i, { name, table, from, cells, declared }] of rows.entries()) {
      const { file, dimensions } = from!;
      const row = $state.snapshot({ name, startedWith: dimensions, set: { cells, declared } });
      const waiting = { file, row, table: { ...table, ...identities[i] }, stored, batch };
      if (!list.some((f) => isSame(f, waiting))) list.push(waiting);
    }
    this.#files = list;
    this.#stoppedOf = 0;
    if (!this.#isReading) void this.#read();
  }

  /** The designer works on the active table, so a table that arrives later doesn't take its place. */
  settle(): void {
    for (const { batch } of this.#files) batch.isSettled = true;
  }

  /** Stops the reading. The tables that are read stay. */
  stop(): void {
    this.#stoppedOf = this.#files.length;
    this.#files = this.#files.slice(0, this.#ended);
    this.#isReading = false;
    this.#endOne?.();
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
      const from = this.#files[this.#ended];
      const { name, size } = from.file;
      const dimensions = this.bench.dimensions();
      this.#hearShare(0);
      const end = await this.#readOne(from, dimensions);
      if (!end) return; // stopped
      if ('read' in end) this.#join(end.read, from, dimensions);
      else
        this.#unread = [...this.#unread, { name, why: end.refused, isTooLarge: !!end.isTooLarge }];
      this.#bytes += size;
      this.#share = 0;
      this.#ended++;
    }
    this.#isReading = false;
    if (!this.unread.length && !this.changed.length) this.close();
  }

  #join(read: ReadTable, from: WaitingFile, dimensions: readonly ConditionDimension[]): void {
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
    const isShown = !batch.isSettled;
    batch.isSettled = true;
    this.bench.add(read, { stored, isShown, fileName: file.name, dimensions });
    const changed = changedFile(from, table, dimensions);
    if (changed) this.changed = [...this.changed, changed];
  }

  #hearShare(share: number): void {
    this.#share = share;
    const now = performance.now();
    if (!this.#bytes || now - this.#leftAt < TICK) return;
    this.#leftAt = now;
    const read = this.#bytes + share * this.#files[this.#ended].file.size;
    this.#left = ((now - this.#began) / read) * this.#unreadBytes();
  }

  /** Reads one file in a worker of its own, which gives its memory back at the end. Undefined where the
   *  designer stops the reading. */
  #readOne(
    { file, row }: WaitingFile,
    dimensions: readonly ConditionDimension[],
  ): Promise<FileEnd | undefined> {
    const order = (source: FileOrder['source']): { file: FileOrder } => ({
      file: { source, dimensions, ...row },
    });
    let port: Port;
    return new Promise<FileEnd | undefined>((resolve) => {
      this.#endOne = () => resolve(undefined);
      let isRunning = false;
      const hear = (m: FromWorker): void => {
        isRunning = true;
        if ('share' in m) this.#hearShare(m.share);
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
    }).finally(() => port.terminate());
  }
}

/** Why the page could not read a whole file where a worker can't read its parts. */
const TOO_LARGE = 'too large for this browser when the app is opened from a file';

const bytesIn = (files: readonly WaitingFile[]): number =>
  files.reduce((n, f) => n + f.file.size, 0);
