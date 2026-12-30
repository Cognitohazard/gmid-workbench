// The one list of searches of a sheet and its blocks. The sheet at the top searches for every value to
// find, also for those inside its blocks, in the order given by which one reads which. A block's report
// carries what was found for its own values.
//
// Each relation has a cube in it. A linear relation is solved without a search.

import { describe, expect, it } from 'vitest';
import type { FileBlock, FileEquation, FileParam, FileSheet } from './file';
import { linesOfFile, sought } from './file/file.fixtures';
import { evaluateSheet } from './index';
import type { LinedSheet } from './lines';
import { searchOrder } from './structure';
import type { SheetResult } from './types';

/** A value to find from `min` to `max`, and the expression that is zero at it. */
interface Sought {
  name: string;
  zero: string;
  min: number;
  max: number;
}
const zeroOf = (name: string, zero: string, min = 0, max = 2): Sought => ({ name, zero, min, max });

/** A block with its sheet. */
interface Placed {
  block: FileBlock;
  copy: NonNullable<FileSheet['sheets']>[number];
}
const sheetOf = (
  values: Sought[],
  placed: Placed[] = [],
  given: Record<string, number> = {},
): FileSheet => ({
  formatVersion: 3,
  title: 'sheet',
  params: [
    ...Object.entries(given).map(([name, value]): FileParam => ({ name, owner: 'spec', value })),
    ...values.map(({ name, min, max }) => sought(name, min, max)),
  ],
  equations: values.map(({ name, zero }): FileEquation => ({ name: `r_${name}`, expr: zero })),
  required: Object.fromEntries(values.map(({ name }) => [`r_${name}`, 0])),
  provides: values.map(({ name }) => name),
  ...(placed.length
    ? { blocks: placed.map((p) => p.block), sheets: placed.map((p) => p.copy) }
    : {}),
});
const lines = (...of: Parameters<typeof sheetOf>): LinedSheet => linesOfFile(sheetOf(...of));

/** A block with a sheet of its own, whose inputs the sheet around it sets. */
const placed = (name: string, sheet: FileSheet, params: Record<string, string> = {}): Placed => ({
  block: { name, ref: `sheets/${name}`, params },
  copy: { name: `sheets/${name}`, sheet },
});
/** A block of one input `A` and one value `X` to find. */
const stage = (name: string, input: string, zero: string): Placed =>
  placed(name, sheetOf([zeroOf('X', zero)], [], { A: 1 }), { A: input });

const errors = (res: SheetResult): string[] =>
  res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);

describe('one list of searches for a sheet and its blocks', () => {
  it('finds a block’s value that nothing else reads as the block’s sheet does alone', () => {
    const child = sheetOf([zeroOf('X', 'X - exp(-X)', 0, 1)]);
    const alone = evaluateSheet(linesOfFile(child));
    const res = evaluateSheet(lines([], [placed('b', child)]));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(alone.values.X).toBeCloseTo(0.567143, 6);
    expect(res.values.b__X).toBe(alone.values.X);
  });

  it('finds a block’s value after the one of the sheet that it reads', () => {
    // P = 0.5 and X = 0.5.
    const doc = lines([zeroOf('P', 'P + P^3 - 0.625')], [stage('b', 'P', 'X + X^3 - A - 0.125')]);
    expect(searchOrder(doc)).toEqual([['P'], ['b.X']]);
    const res = evaluateSheet(doc);
    expect(errors(res)).toEqual([]);
    expect(res.values.P).toBeCloseTo(0.5, 5);
    expect(res.values.b__X).toBeCloseTo(0.5, 5);
  });

  it('finds a block’s value before the one of the sheet that reads it', () => {
    // X = 0.5, from K = 0.6, and P + P^3 = 0.5 + 0.125 gives P = 0.5.
    const doc = lines(
      [zeroOf('P', 'P + P^3 - b.X - 0.125')],
      [stage('b', 'K', 'X + X^3 - A - 0.025')],
      { K: 0.6 },
    );
    expect(searchOrder(doc)).toEqual([['b.X'], ['P']]);
    const res = evaluateSheet(doc);
    expect(errors(res)).toEqual([]);
    expect(res.values.b__X).toBeCloseTo(0.5, 5);
    expect(res.values.P).toBeCloseTo(0.5, 5);
  });

  // P follows from what block b gives, b reads what block a gives, and a reads P: one loop. Each
  // value is 0.3 at the root, which is the only one where the product of the two gains is below 1.
  const loop = (g: number, h: number): LinedSheet =>
    lines(
      [zeroOf('P', 'P + P^3 - b.X - 0.027')],
      [
        stage('a', 'P', `X + X^3 - (${g})*(A - 0.3) - 0.327`),
        stage('b', 'a.X', `X + X^3 - (${h})*(A - 0.3) - 0.327`),
      ],
    );

  it.each([
    [0.1, 0.1],
    [0.5, 0.5],
    [0.9, 0.9],
    [1.5, 0.6],
    [-0.3, 0.3],
    [-0.7, 0.7],
    [-1.5, 1.5],
  ])('closes a loop through two blocks with the gains %f and %f', (g, h) => {
    const res = evaluateSheet(loop(g, h));
    expect(errors(res)).toEqual([]);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.solve).toEqual({ kind: 'settled' });
    for (const n of ['P', 'a__X', 'b__X']) expect(res.values[n]).toBeCloseTo(0.3, 4);
  });

  it('searches a loop through two blocks as one set', () => {
    expect(searchOrder(loop(0.5, 0.5)).map((set) => [...set].sort())).toEqual([
      ['P', 'a.X', 'b.X'],
    ]);
  });

  it('settles a loop of three inside one block as the block’s sheet does alone', () => {
    const child = sheetOf([
      zeroOf('X', 'X + X^3 - 0.6*Z - 1.4'),
      zeroOf('Y', 'Y + Y^3 - 0.6*X - 1.4'),
      zeroOf('Z', 'Z + Z^3 - 0.6*Y - 1.4'),
    ]);
    const alone = evaluateSheet(linesOfFile(child));
    const res = evaluateSheet(lines([], [placed('b', child)]));
    expect(alone.solve).toEqual({ kind: 'settled' });
    for (const n of ['X', 'Y', 'Z']) {
      expect(alone.values[n]).toBeCloseTo(1, 4);
      expect(res.values[`b__${n}`]).toBe(alone.values[n]);
    }
  });

  it('searches the value of each block in the range that block states', () => {
    // X^2 = A has a root on each side of zero, and the range picks one.
    const root = (name: string, min: number, max: number): Placed =>
      placed(name, sheetOf([zeroOf('X', 'X^2 - A', min, max)], [], { A: 1 }), { A: 'K' });
    const res = evaluateSheet(lines([], [root('up', 0, 2), root('down', -1, 0)], { K: 0.64 }));
    expect(errors(res)).toEqual([]);
    expect(res.values.up__X).toBeCloseTo(0.8, 5);
    expect(res.values.down__X).toBeCloseTo(-0.8, 5);
  });
});

describe('a search inside a block that finds nothing', () => {
  /** No X from 0 to 1 gives 5. */
  const none = zeroOf('X', 'X + X^3 - 5', 0, 1);

  it('withholds what reads the block, and the search for every other value goes on', () => {
    const res = evaluateSheet(
      lines(
        [zeroOf('P', 'P + P^3 - b.X'), zeroOf('R', 'R + R^3 - 0.625')],
        [placed('b', sheetOf([none])), stage('c', 'R', 'X + X^3 - A - 0.125')],
      ),
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.P).toBeUndefined();
    expect(res.items?.find((i) => i.name === 'P')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'search', path: ['b'], name: 'X' }],
    });
    expect(res.values.R).toBeCloseTo(0.5, 5);
    expect(res.values.c__X).toBeCloseTo(0.5, 5);
    // One cause is reported, once: the search that found nothing.
    expect(errors(res)).toHaveLength(1);
    expect(errors(res)[0]).toContain('found no X that meets');
  });

  it('leaves a loop of the sheet with another value of the same block to be found', () => {
    // P and c.Y read each other. X is in the same block, neither of them reads it, and no value of it
    // from 0 to 1 satisfies its relation. P = 0.5 and Y = 0.5 satisfy the other two.
    const child = sheetOf([zeroOf('Y', 'Y + Y^3 - A - 0.125'), none], [], { A: 1 });
    const res = evaluateSheet(
      lines([zeroOf('P', 'P + P^3 + c.Y - 1.125')], [placed('c', child, { A: 'P' })]),
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(errors(res).join(' ')).toContain('found no X that meets');
    expect(res.values.P).toBeCloseTo(0.5, 5);
    expect(res.values.c__Y).toBeCloseTo(0.5, 5);
    expect(res.values).not.toHaveProperty('c__X');
  });
});
