// Reads the file of a device table into the table that the bench holds: the import itself, with what the
// designer set on the import screen. It runs in the worker of the sheets (sheetjobs.ts), because a large
// file takes minutes, and because only a worker can read a part of a file while it waits for it. So a file
// can be larger than what a browser reads at once.
//
// No Svelte and no page: the worker bundle imports this file.

import {
  arraysOf,
  dimensionName,
  headerOf,
  importMostab,
  type Bytes,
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

/** What the entry of a table says of its values. */
export type CheckedEntry = Pick<TableEntry, 'table' | 'warnings'>;

/** The part of the entry of `table` that needs its values. */
export const checkedEntry = (table: DeviceTable, warnings: readonly QAWarning[]): CheckedEntry => ({
  table: headerOf(table),
  warnings,
});

/** A table that was read, with its values. */
export interface ReadTable {
  readonly values: DeviceTable;
  readonly entry: CheckedEntry;
}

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

/** What reads files here, or undefined. WebKit gives a worker of a page that was opened from a file a
 *  reader that reads nothing. */
function fileReader(): FileReader | undefined {
  try {
    const reader = new FileReaderSync!();
    return reader.readAsArrayBuffer(new Blob(['x'])).byteLength === 1 ? reader : undefined;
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
  const reader = source instanceof ArrayBuffer ? undefined : fileReader();
  if (!(source instanceof ArrayBuffer) && !reader) return post({ needsBytes: true });
  const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : undefined;
  const size = source instanceof ArrayBuffer ? source.byteLength : source.size;
  const input: Bytes = {
    length: size,
    subarray: (from, to) => {
      post({ share: (from / size) * READING });
      return (
        bytes?.subarray(from, to) ??
        new Uint8Array(reader!.readAsArrayBuffer((source as Blob).slice(from, to)))
      );
    },
  };
  try {
    const result = tableOf(order, input, (share) => post({ share }));
    if ('refused' in result) return post(result);
    const columns = [...result.read.values.grid.quantities.values()];
    const buffers = columns.flatMap((c) => arraysOf(c).map((a) => a.buffer as ArrayBuffer));
    post(result, [...new Set(buffers)]);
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
  input: Bytes,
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
  return { read: { values: tables[0], entry: checkedEntry(tables[0], warnings) } };
}
