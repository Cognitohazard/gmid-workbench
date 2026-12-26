// Reads the file of a device table into the table that the bench holds: the import itself, with what the
// designer set on the import screen. It runs in the worker of the sheets (sheetjobs.ts), because a large
// file takes minutes, and because only a worker can read a part of a file while it waits for it. So a file
// can be larger than what a browser reads at once.
//
// No Svelte and no page: the worker bundle imports this file.

import {
  bytesOfBlock,
  dimensionName,
  headerOf,
  importMostab,
  sourceOf,
  type Bytes as FileBytes,
  type ConditionDimension,
  type DeviceTable,
  type QAWarning,
  type WithConditionResult,
} from '@gmid/mostab-core';
import type { TableEntry } from './devstore';
import { applyRows, type ImportRow } from './importscreen';

/** One file to read. */
export interface FileOrder {
  /** The file, or its bytes for a worker that can't read files. */
  readonly source: Blob | ArrayBuffer;
  readonly name: string;
  /** The dimensions that the import screen read the start of the file with. */
  readonly startedWith: readonly ConditionDimension[];
  /** The dimensions of the bench now. */
  readonly dimensions: readonly ConditionDimension[];
  /** What the designer set in the row of the file. */
  readonly set: Pick<ImportRow, 'cells' | 'declared'>;
}

export type Bytes = Uint8Array<ArrayBuffer>;
/** The values of a table as one block: a file of the browser's store, or its bytes. */
export type Values = Blob | Bytes;

/** What the entry of a table says of its values. */
export type CheckedEntry = Pick<TableEntry, 'table' | 'warnings'>;

/** The part of the entry of `table` that needs its values. */
export const checkedEntry = (table: DeviceTable, warnings: readonly QAWarning[]): CheckedEntry => ({
  table: headerOf(table),
  warnings,
});

/** A table that was read, with its values as one block. */
export interface ReadTable {
  readonly values: Bytes;
  readonly entry: CheckedEntry;
}

/** What the page gets of a table that a worker made. */
export const readTable = (table: DeviceTable, warnings: readonly QAWarning[]): ReadTable => ({
  values: bytesOfBlock(sourceOf(table.grid)!.block),
  entry: checkedEntry(table, warnings),
});

/** What the reader of a file says: which share of the work is done, and then one of the others. */
export type FileReply =
  | { readonly share: number }
  | { readonly read: ReadTable }
  /** Why the file gives no table. */
  | { readonly refused: string }
  /** A worker can't read files here, so the page has to read the file and send its bytes. */
  | { readonly needsBytes: true };

/** The part of the work that is the reading of the file. The rest packs the columns. */
const READING = 0.4;

/** What reads a file in a worker and waits for it. The library of types for a page has none. */
interface FileReader {
  readAsArrayBuffer(part: Blob): ArrayBuffer;
}
declare const FileReaderSync: (new () => FileReader) | undefined;

/** Reads the bytes [from, to) of a file. */
export type ReadPart = (file: Blob, from: number, to: number) => Bytes;

/** What reads files here, or undefined. The page can't wait for a file, and WebKit gives a worker of a page
 *  that was opened from a file a reader that reads nothing. */
export function partReader(): ReadPart | undefined {
  try {
    const reader = new FileReaderSync!();
    const read: ReadPart = (file, from, to) =>
      new Uint8Array(reader.readAsArrayBuffer(file.slice(from, to)));
    return read(new Blob(['x']), 0, 1).length === 1 ? read : undefined;
  } catch {
    return undefined;
  }
}

/** Reads one file, and posts what it finds. */
export function readFile(
  order: FileOrder,
  post: (m: FileReply, handedOver?: Transferable[]) => void,
): void {
  const { source } = order;
  const readPart = source instanceof ArrayBuffer ? undefined : partReader();
  if (!(source instanceof ArrayBuffer) && !readPart) return post({ needsBytes: true });
  const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : undefined;
  const size = source instanceof ArrayBuffer ? source.byteLength : source.size;
  const input: FileBytes = {
    length: size,
    subarray: (from, to) => {
      post({ share: (from / size) * READING });
      return bytes?.subarray(from, to) ?? readPart!(source as Blob, from, to);
    },
  };
  try {
    const result = tableOf(order, input, (share) => post({ share }));
    if ('refused' in result) return post(result);
    post(result, [result.read.values.buffer]);
  } catch (e) {
    post({ refused: whyUnread(e) });
  }
}

/** Why a file gives no table where the reading of it threw `e`. */
const whyUnread = (e: unknown): string =>
  e instanceof RangeError
    ? 'too large for the memory of this browser'
    : e instanceof DOMException
      ? MOVED
      : (e as Error).message;

/** Why the browser can no longer read a file that it could read when it was chosen. */
export const MOVED =
  'this browser could not read it, because it was moved, changed or deleted after you chose it';

function tableOf(
  { name, startedWith, dimensions, set }: FileOrder,
  input: FileBytes,
  onShare: (share: number) => void,
): { refused: string } | { read: ReadTable } {
  const live = new Set(dimensions.map((d) => dimensionName(d.name)));
  const removed = startedWith.map((d) => dimensionName(d.name)).filter((n) => !live.has(n));
  /** The table as the designer confirmed it. The whole file can declare more than its start did. */
  const change = (table: DeviceTable): WithConditionResult<DeviceTable> => {
    const { rows, identities } = applyRows([{ name, table, ...set }], dimensions, removed);
    const [identity] = identities;
    return identity
      ? { ok: true, table: { ...table, ...identity } }
      : { ok: false, error: rows[0].error! };
  };
  const result = importMostab(
    input,
    { filename: name, dimensions: startedWith },
    { change, onPacked: (packed) => onShare(READING + packed * (1 - READING)) },
  );
  if (!result.ok) return { refused: result.errors.map((e) => e.message).join(' ') };
  const { tables, warnings } = result.dataset;
  return { read: readTable(tables[0], warnings) };
}
