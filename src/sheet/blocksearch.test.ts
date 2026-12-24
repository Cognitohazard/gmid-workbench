// The one list of searches of a sheet and its blocks. The sheet at the top searches for every solved
// param, also for those inside its blocks, in the order given by which one reads which. A block's
// report carries what was found for its own params.

import { describe, expect, it } from 'vitest';
import { evaluateSheet } from './index';
import { linesOf } from './lines';
import { circuitGraph, searchOrder, searchPlan } from './structure';
import type { SheetBlock, SheetDoc, SheetResult, SheetVar } from './types';

/** A param solved from `lhs = rhs`, searched from `min` to `max`. */
const solved = (name: string, rhs: string, min = 0, max = 2, lhs = name): SheetVar => ({
  name,
  value: (min + max) / 2,
  min,
  max,
  designConstraint: { lhs, rhs },
});

const sheetOf = (params: SheetVar[], blocks: SheetBlock[] = [], provides: string[] = []) =>
  ({
    title: 'sheet',
    polarity: 'n',
    params,
    equations: [],
    checks: [],
    provides,
    ...(blocks.length ? { blocks } : {}),
  }) satisfies SheetDoc;

/** A block of one input `A` and one solved param `X`, from `lhs = rhs`. */
const stage = (name: string, input: string, rhs: string, lhs = 'X'): SheetBlock => ({
  name,
  params: { A: input },
  doc: sheetOf([{ name: 'A', value: 1 }, solved('X', rhs, 0, 2, lhs)], [], ['X']),
});

const errors = (res: SheetResult): string[] =>
  res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);

describe('one list of searches for a sheet and its blocks', () => {
  it('finds a block’s param that nothing else reads as the block’s sheet does alone', () => {
    const block = sheetOf([solved('X', 'exp(-X)', 0, 1)], [], ['X']);
    const alone = evaluateSheet(block);
    const res = evaluateSheet(sheetOf([], [{ name: 'b', doc: block }]));
    const report = res.blocks![0];
    expect(res.verdict?.verdict).toBe('feasible');
    expect(report.solve).toEqual({ kind: 'settled' });
    expect(report.solved).toEqual({ X: alone.values.X });
    expect(res.values.b__X).toBe(alone.values.X);
    expect(report.items?.find((i) => i.kind === 'search')?.status).toBe('ok');
    // The sheet has nothing of its own to solve.
    expect(res.solve).toBeUndefined();
  });

  it('finds a block’s param after the one of the sheet that it reads', () => {
    const doc = sheetOf([solved('P', '0.5 + 0.2*P')], [stage('b', 'P', '2*A - X')]);
    expect(searchOrder(doc)).toEqual([['P'], ['b.X']]);
    const res = evaluateSheet(doc);
    expect(errors(res)).toEqual([]);
    expect(res.values.P).toBeCloseTo(0.625, 5);
    expect(res.values.b__X).toBeCloseTo(0.625, 5);
  });

  it('finds a block’s param before the one of the sheet that reads it', () => {
    const doc = sheetOf(
      [solved('P', 'b__X - 0.5*P'), { name: 'K', value: 0.6 }],
      [stage('b', 'K', 'A + 0.5*X')],
    );
    expect(searchOrder(doc)).toEqual([['b.X'], ['P']]);
    const res = evaluateSheet(doc);
    expect(errors(res)).toEqual([]);
    expect(res.values.b__X).toBeCloseTo(1.2, 5);
    expect(res.values.P).toBeCloseTo(0.8, 5);
  });

  // P is what block b gives, b reads what block a gives, and a reads P: one loop with the gain g*h,
  // which three searches in turn close only where that gain is small. The root of each is 0.3. No
  // relation has a param alone on one side, so each param is searched.
  const loop = (g: number, h: number): SheetDoc =>
    sheetOf(
      [solved('P', '2*b__X', 0, 2, '2*P')],
      [
        stage('a', 'P', `${2 * g}*A + ${0.6 * (1 - g)}`, '2*X'),
        stage('b', 'a__X', `${2 * h}*A + ${0.6 * (1 - h)}`, '2*X'),
      ],
    );

  it.each([
    [0.1, 0.1],
    [0.3, 0.3],
    [0.5, 0.5],
    [0.7, 0.7],
    [0.9, 0.9],
    [-0.3, 0.3],
    [-0.7, 0.7],
    [-1.2, 1.2],
  ])('closes a loop through two blocks with the gains %f and %f', (g, h) => {
    const res = evaluateSheet(loop(g, h));
    expect(errors(res)).toEqual([]);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.blocks!.map((b) => b.solve)).toEqual([{ kind: 'settled' }, { kind: 'settled' }]);
    for (const n of ['P', 'a__X', 'b__X']) expect(res.values[n]).toBeCloseTo(0.3, 4);
  });

  it('searches a loop through two blocks at the sheet, and each block’s param again at each trial', () => {
    const doc = loop(0.5, 0.5);
    expect(searchOrder(doc)).toEqual([['P', 'a.X', 'b.X']]);
    expect(searchPlan(circuitGraph(linesOf(doc)), ['P', 'a.X', 'b.X'])).toEqual([
      {
        names: ['P'],
        inside: { steps: [{ names: ['a.X'] }, { names: ['b.X'] }], reads: ['P'] },
      },
    ]);
  });

  it('settles a loop of three inside one block as the block’s sheet does alone', () => {
    const block = sheetOf(
      [
        solved('X', '0.4 + 0.6*Z', 0, 2, '2*X'),
        solved('Y', '0.2 + 0.6*X', 0, 2, '2*Y'),
        solved('Z', '0.6 + 0.6*Y', 0, 2, '2*Z'),
      ],
      [],
      ['X', 'Y', 'Z'],
    );
    const alone = evaluateSheet(block);
    const res = evaluateSheet(sheetOf([], [{ name: 'b', doc: block }]));
    expect(alone.solve).toEqual({ kind: 'settled' });
    expect(res.blocks![0].solve).toEqual({ kind: 'settled' });
    expect(res.blocks![0].solved).toEqual(
      Object.fromEntries(['X', 'Y', 'Z'].map((n) => [n, alone.values[n]])),
    );
  });

  it('searches the param of each block in the range that block states', () => {
    // X^2 = A has a root on each side of zero, and the range picks one.
    const root = (name: string, min: number, max: number): SheetBlock => ({
      name,
      params: { A: 'K' },
      doc: sheetOf([{ name: 'A', value: 1 }, solved('X', 'A', min, max, 'X^2')], [], ['X']),
    });
    const res = evaluateSheet(
      sheetOf([{ name: 'K', value: 0.64 }], [root('up', 0, 2), root('down', -1, 0)]),
    );
    expect(errors(res)).toEqual([]);
    expect(res.values.up__X).toBeCloseTo(0.8, 5);
    expect(res.values.down__X).toBeCloseTo(-0.8, 5);
  });
});

describe('a search inside a block that finds nothing', () => {
  const none = (name: string): SheetBlock => ({
    name,
    doc: sheetOf([solved('X', '5', 0, 1, '2*X')], [], ['X']),
  });

  it('withholds what reads the block, and the search for every other param goes on', () => {
    const res = evaluateSheet(
      sheetOf([solved('P', 'b__X - P'), solved('R', '0.7 - R')], [none('b'), stage('c', 'R', 'A')]),
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.blocks![0].solve).toMatchObject({ kind: 'no-solution', unknown: 'X' });
    expect(res.values.P).toBeUndefined();
    expect(res.items?.find((i) => i.name === 'P')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'search', path: ['b'], name: 'X' }],
    });
    expect(res.values.R).toBeCloseTo(0.35, 5);
    expect(res.values.c__X).toBeCloseTo(0.35, 5);
    // One cause is reported, once: the search that found nothing.
    expect(errors(res)).toHaveLength(1);
    expect(errors(res)[0]).toMatch(/^block "b": No value of X from 0 to 1 makes /);
  });

  it('leaves a loop of the sheet with another param of the same block to be found', () => {
    // P and c.Y read each other, and each is searched. X is in the same block, neither of them reads it, and no value of it
    // from 0 to 1 satisfies its relation.
    const doc = (x: string): SheetDoc =>
      sheetOf(
        [solved('P', '2 - 2*c__Y', 0, 2, '2*P')],
        [
          {
            name: 'c',
            params: { A: 'P' },
            doc: sheetOf(
              [{ name: 'A', value: 1 }, solved('Y', 'A', 0, 2, '2*Y'), solved('X', x, 0, 1, '2*X')],
              [],
              ['Y', 'X'],
            ),
          },
        ],
      );
    const res = evaluateSheet(doc('5'));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(errors(res).join(' ')).toMatch(/of X from 0 to 1 makes /);
    expect(res.values.P).toBeCloseTo(2 / 3, 5);
    expect(res.values.c__Y).toBeCloseTo(1 / 3, 5);
    expect(res.withheld).toEqual({ c__X: 'c' });
  });
});
