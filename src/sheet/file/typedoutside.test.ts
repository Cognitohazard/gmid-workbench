// A number that a sheet file types in a transistor and that its table cannot give: a length that the table
// does not hold, or a gm/ID that no voltage reaches. The transistor says so before any search starts.

import { describe, expect, it } from 'vitest';
import { ota } from './circuits.fixtures';
import type { FileSized } from './form';
import { readSheet } from './read';
import { signedMirrorDemo } from '../../demo';
import { describe as wordsOf } from '../describe';
import { evaluateSheet } from '../eval';
import { typedOutside } from '../axisreads';
import { table } from '../library.fixtures';

const tables: Record<string, typeof table> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** The five-transistor OTA with other statements in one transistor. */
function run(name: string, over: Record<string, unknown>, params: unknown[] = []) {
  const file = ota();
  const { lines } = readSheet({
    ...file,
    params: [...file.params!, ...params],
    transistors: file.transistors!.map((t) =>
      t.name === name ? ({ ...t, ...over } as FileSized) : t,
    ),
  } as typeof file);
  const res = evaluateSheet(lines!, table, devices, { rangePoint: 'none' });
  const failed = res.items!.filter((i) => i.status === 'failed');
  return { res, failed, typed: typedOutside(lines!, res) };
}

describe('a gm/ID that no voltage reaches', () => {
  it.each([
    ['M1', 40, 'Lower'],
    ['M3', 40, 'Lower'],
    ['M5', 0.01, 'Raise'],
  ])('is named at %s before any search starts: %s', (name, gm_id, way) => {
    const { res, failed, typed } = run(name, { gm_id });
    expect(res.verdict!.verdict).toBe('undetermined');
    expect(failed.map((i) => [i.kind, i.name])).toEqual([['transistor', name]]);
    expect(typed).toMatchObject([
      { path: [], param: `${name}.gm_id`, quantity: 'gm_id', value: gm_id },
    ]);
    const [lo, hi] = typed[0].held!;
    expect(lo).toBeGreaterThan(0.1);
    expect(hi).toBeLessThan(40);
    expect(wordsOf(failed[0]).fixText).toBe(`${way} gm/ID of ${name}.`);
  });

  it('is not named where the table does not hold the length, because it has no range there', () => {
    const { typed } = run('M1', { gm_id: 40, L: 5e-5 });
    expect(typed.map((t) => t.param)).toEqual(['M1.L']);
  });

  it('is named as a V* too', () => {
    const { typed } = run('M1', { gm_id: undefined, vstar: 0.02 });
    expect(typed).toMatchObject([{ param: 'M1.vstar', value: 0.02 }]);
  });

  it('is named by the choice that gives it', () => {
    const choice = { name: 'weak', owner: 'choice', value: 40, unit: '1/V' };
    const { typed } = run('M1', { gm_id: 'weak' }, [choice]);
    expect(typed).toMatchObject([{ param: 'weak', value: 40 }]);
  });

  it('leaves a gm/ID that some voltage reaches to the search', () => {
    const [, hi] = run('M1', { gm_id: 40 }).typed[0].held!;
    const { typed } = run('M1', { gm_id: 0.99 * hi });
    expect(typed).toEqual([]);
  });

  it('waits for the length of a transistor whose length is to find', () => {
    const length = { name: 'L_in', owner: 'choice', value: 'find', unit: 'm', range: [3e-7, 1e-6] };
    const { failed } = run('M1', { L: 'L_in', gm_id: 40 }, [length]);
    expect(failed.filter((i) => i.kind === 'transistor')).toEqual([]);
  });
});

it('names a length that a file types in a transistor', () => {
  const { failed, typed } = run('M5', { L: 5e-4 });
  expect(typed).toMatchObject([{ path: [], param: 'M5.L', quantity: 'l', value: 5e-4 }]);
  expect(wordsOf(failed[0]).fixText).toMatch(/^Lower L of M5, or load a table to L = 500\sµm\.$/);
});
