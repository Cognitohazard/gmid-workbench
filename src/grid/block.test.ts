import { describe, expect, it } from 'vitest';
import type { Axis } from '../types';
import { blockInMemory, blockOf, bytesOfBlock, columnsOf, isBlockList, type Block } from './block';
import { numbersOf, valueAt } from './column';
import { bytesKept, keepAtMost } from './held';

const axis = (name: string, n: number, step: number): Axis => ({
  name,
  values: Float64Array.from({ length: n }, (_, i) => i * step),
});
const AXES = [axis('l', 3, 1e-7), axis('vds', 2, 0.9), axis('vgs', 61, 0.03)];
const POINTS = 3 * 2 * 61;
const six = (v: number): number => Number(v.toPrecision(6));
const id = Float64Array.from({ length: POINTS }, (_, i) =>
  six(1e-9 * Math.log1p(Math.exp(((i % 61) * 0.03 - 0.5) / 0.035)) ** 2 * (1 + Math.floor(i / 61))),
);
/** Numbers with more than six digits, which are stored in full. */
const wide = id.map((v) => v * Math.SQRT2);
const COLUMNS = new Map([
  ['id', id],
  ['wide', wide],
]);
const block = blockOf(AXES, COLUMNS.values());

/** The same block, read from somewhere else than the memory: each read is written down, and a read past
 *  `isBroken` changes it. */
function apart(change: (bytes: Uint8Array<ArrayBuffer>, read: number) => void = () => {}) {
  const reads: [number, number][] = [];
  const failed: unknown[] = [];
  const of: Block = {
    ...block,
    isInMemory: false,
    read: (from, to) => {
      const bytes = block.read(from, to).slice();
      change(bytes, reads.push([from, to]) - 1);
      return bytes;
    },
    failed: (why) => failed.push(why),
  };
  return { columns: columnsOf(AXES, COLUMNS.keys(), of), reads, failed };
}

describe('a table as one block of bytes', () => {
  it('gives back every number of each column', () => {
    const { starts, sums } = block;
    const bytes = bytesOfBlock(block);
    // As a file gives them, at another place of its buffer.
    const moved = new Uint8Array(bytes.length + 24);
    moved.set(bytes, 16);
    for (const from of [block, blockInMemory(block, moved.subarray(16, 16 + bytes.length))])
      for (const [name, column] of columnsOf(AXES, COLUMNS.keys(), from))
        expect(numbersOf(column)).toEqual(COLUMNS.get(name));
    expect(isBlockList(block, AXES, 2)).toBe(true);
    expect(isBlockList(block, AXES, 3)).toBe(false);
    expect(isBlockList({ starts: [...starts], sums }, AXES, 2)).toBe(false);
  });

  it('reads only the lengths that are asked for, and each of them once', () => {
    const { columns, reads } = apart();
    const at = 2 * 61 + 5;
    expect(valueAt(columns.get('id')!, at)).toBe(id[at]);
    expect(valueAt(columns.get('id')!, at + 61)).toBe(id[at + 61]);
    expect(reads).toEqual([[block.starts[1], block.starts[2]]]);
    expect(valueAt(columns.get('wide')!, at)).toBe(wide[at]);
    expect(reads).toHaveLength(2);
  });

  it('gives the same numbers where the memory holds almost nothing', () => {
    keepAtMost(3000);
    try {
      const { columns, reads } = apart();
      for (let i = 0; i < POINTS; i++)
        for (const [name, column] of columns)
          expect(valueAt(column, i)).toBe(COLUMNS.get(name)![i]);
      expect(bytesKept()).toBeLessThanOrEqual(3000);
      expect(reads.length).toBeGreaterThan(6);
    } finally {
      keepAtMost(2 ** 29);
    }
  });

  it('gives no number of a part that is damaged or cut off, and says why to its owner', () => {
    const damaged = apart((bytes) => (bytes[bytes.length / 2] ^= 1));
    expect(() => numbersOf(damaged.columns.get('wide')!)).toThrow('Import the table again');
    // Two changes in the uppermost bits of two words.
    const twice = apart((bytes) => [15, 23].forEach((at) => (bytes[at] ^= 128)));
    expect(() => valueAt(twice.columns.get('id')!, 0)).toThrow('are damaged');
    const lost = apart(() => {
      throw new Error('The file is gone.');
    });
    expect(() => valueAt(lost.columns.get('id')!, 0)).toThrow('The file is gone.');
    expect([damaged, twice, lost].map(({ failed }) => failed.length)).toEqual([1, 1, 1]);
  });
});
