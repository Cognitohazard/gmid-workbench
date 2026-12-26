// The values of a table as one block of bytes: its columns one after another, and in each column one part
// for each length. The app stores the block on the disk of the browser, and a calculation reads only the
// parts that it needs.
//
// A part starts with two whole numbers of 32 bits: the form of its values, and how many of them are stored in
// full. Then come its arrays, with the largest numbers first, and zeros up to a multiple of 8 bytes. So the
// arrays of a part can be read where they are, without a copy.
//
// Two checksums stand for two questions. The one over the bytes of a part stays outside the block, and each
// read compares it. So it finds damage, and a file that another one replaced. The one over the values of a row
// is in the part (column.ts). It finds a row that is drawn in another way than it was stored.
//
// Pure and deterministic. Zero DOM imports.

import type { Axis } from '../types';
import { sumOf } from '../hash';
import { Parts, numbersOf, storedPart, type Column, type Part } from './column';

/** What stands of a block outside it. */
export interface BlockList {
  /** Where each part starts in the block, column after column, and the end of the last one. */
  readonly starts: Float64Array;
  /** The checksum of the bytes of each part. */
  readonly sums: Uint32Array;
}

/** Where the bytes of a block come from. */
export interface BlockSource {
  /** The bytes [from, to) of the block, at a multiple of 8 bytes of their buffer. */
  readonly read: (from: number, to: number) => Uint8Array<ArrayBuffer>;
  /** The whole block is in memory, so a part of it takes no more. */
  readonly isInMemory: boolean;
  /** Hears why a part could not be read (Parts). */
  readonly failed?: (why: unknown) => void;
}

/** The values of a table in one block of bytes. */
export interface Block extends BlockList, BlockSource {}

/** The source of a block whose bytes are all in memory. */
export const inMemory = (bytes: Uint8Array<ArrayBuffer>): BlockSource => ({
  read: (from, to) => bytes.subarray(from, to),
  isInMemory: true,
});

/** The bytes of a whole block. */
export const bytesOfBlock = ({ starts, read }: Block): Uint8Array<ArrayBuffer> =>
  read(0, starts[starts.length - 1]);

/** What the first number of a part says of its values. */
const FORM = { drawnIn32: 1, drawnIn64: 2, inFull: 3 } as const;
/** The size of the two numbers at the start of a part [bytes]. */
const HEAD = 8;
const upTo8 = (bytes: number): number => Math.ceil(bytes / 8) * 8;

/** The number of points of one part, and the number of parts of each column. A table without lengths has
 *  one. */
function partsOf(axes: readonly Axis[]): { size: number; count: number } {
  const points = axes.reduce((n, a) => n * a.values.length, 1);
  // The parser puts the lengths first, so a part is one piece of the column.
  const count = axes.length > 1 && axes[0].name === 'l' ? axes[0].values.length : 1;
  return { size: points / count, count };
}

const lastOf = (axes: readonly Axis[]): Float64Array => axes[axes.length - 1].values;

/** The columns of a table as one block. `onColumn` hears the number of columns that are done. */
export function blockOf(
  axes: readonly Axis[],
  columns: Iterable<Column>,
  onColumn?: (done: number) => void,
): Block {
  const { size, count } = partsOf(axes);
  const along = lastOf(axes);
  const parts: Part[] = [];
  let done = 0;
  for (const column of columns) {
    for (let i = 0; i < count; i++)
      parts.push(storedPart(numbersOf(column, i * size, (i + 1) * size), along));
    onColumn?.(++done);
  }
  const starts = new Float64Array(parts.length + 1);
  parts.forEach((part, i) => (starts[i + 1] = starts[i] + bytesOfPart(part)));
  const bytes = new Uint8Array(starts[parts.length]);
  const sums = Uint32Array.from(parts, (part, i) => {
    const own = bytes.subarray(starts[i], starts[i + 1]);
    writePart(part, own);
    return sumOf(own);
  });
  return { starts, sums, ...inMemory(bytes) };
}

const arraysOf = ({ full, sums, from, units }: Part) => [full, sums, from, units] as const;

const bytesOfPart = (part: Part): number =>
  upTo8(arraysOf(part).reduce((n, a) => n + a.byteLength, HEAD));

function writePart(part: Part, out: Uint8Array): void {
  const { units, full } = part;
  const form = !units.length
    ? FORM.inFull
    : full instanceof Float64Array
      ? FORM.drawnIn64
      : FORM.drawnIn32;
  new Uint32Array(out.buffer, out.byteOffset, 2).set([form, full.length]);
  let at = HEAD;
  for (const a of arraysOf(part)) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
    at += a.byteLength;
  }
}

/** The bytes of part `i`. Throws where they are not the ones that were stored. */
function bytesOfPartAt({ starts, sums, read }: Block, i: number): Uint8Array<ArrayBuffer> {
  const [from, to] = [starts[i], starts[i + 1]];
  const bytes = read(from, to);
  if (bytes.byteLength !== to - from || sumOf(bytes) !== sums[i]) throw damaged();
  return bytes;
}

/** Whether every part of a block has the bytes that were stored. */
export function isIntact(block: Block): boolean {
  try {
    for (let i = 0; i < block.sums.length; i++) bytesOfPartAt(block, i);
    return true;
  } catch {
    return false;
  }
}

const damaged = (): Error =>
  new Error('The stored values of a table are damaged. Import the table again.');

/** The part of `size` points that `bytes` hold. Throws where they hold none. */
function readPart(bytes: Uint8Array<ArrayBuffer>, size: number, along: Float64Array): Part {
  const rows = size / along.length;
  const [form, stored] = new Uint32Array(bytes.buffer, bytes.byteOffset, 2);
  const isDrawn = form === FORM.drawnIn32 || form === FORM.drawnIn64;
  const width = form === FORM.drawnIn32 ? 4 : 8;
  const points = isDrawn ? size : 0;
  const lengths = [stored * width, rows * 4, isDrawn ? (rows + 1) * 4 : 0, points];
  if (
    (!isDrawn && (form !== FORM.inFull || stored !== size)) ||
    upTo8(lengths.reduce((n, l) => n + l, HEAD)) !== bytes.byteLength
  )
    throw damaged();
  let at = bytes.byteOffset + HEAD;
  const [full, sums, from, units] = lengths.map((length) => {
    const start = at;
    at += length;
    return start;
  });
  const Full = width === 4 ? Float32Array : Float64Array;
  return {
    along,
    full: new Full(bytes.buffer, full, stored),
    sums: new Uint32Array(bytes.buffer, sums, rows),
    from: new Uint32Array(bytes.buffer, from, isDrawn ? rows + 1 : 0),
    units: new Int8Array(bytes.buffer, units, points),
  };
}

/** The columns of a table that `block` holds, by the names that they had there. */
export function columnsOf(
  axes: readonly Axis[],
  names: Iterable<string>,
  block: Block,
): Map<string, Parts> {
  const { size, count } = partsOf(axes);
  const along = lastOf(axes);
  return new Map(
    [...names].map((name, c) => [
      name,
      new Parts(
        size,
        count,
        along.length,
        (i) => {
          const bytes = bytesOfPartAt(block, c * count + i);
          return {
            part: readPart(bytes, size, along),
            bytes: block.isInMemory ? 0 : bytes.byteLength,
          };
        },
        block.failed,
      ),
    ]),
  );
}

/** Whether `list` can be that of a table with `columns` columns over these axes. */
export function isBlockList(
  list: { readonly [K in keyof BlockList]?: unknown },
  axes: readonly Axis[],
  columns: number,
): list is BlockList {
  const { starts, sums } = list;
  const count = columns * partsOf(axes).count;
  return (
    starts instanceof Float64Array &&
    sums instanceof Uint32Array &&
    sums.length === count &&
    starts.length === count + 1 &&
    starts[0] === 0 &&
    starts.every((at, i) => at % 8 === 0 && (i === 0 || at > starts[i - 1]))
  );
}
