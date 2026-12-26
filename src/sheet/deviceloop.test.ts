// A transistor whose size or bias rests on its own operating point, with no search that solves it.

import { describe, it, expect } from 'vitest';
import { runSheet } from './index';
import type { FileSheet } from './file';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { table } from './library.fixtures';

describe('a transistor that depends on its own operating point', () => {
  it('is an error that names the transistor, and what is on the loop waits on the transistor', () => {
    // The drain-source voltage of M1 is the equation x of block c, and c reads the gate-source voltage
    // of M1.
    const half: FileSheet = {
      formatVersion: 3,
      title: 'c',
      params: [{ name: 'p', owner: 'spec', value: 0.6 }],
      equations: [{ name: 'x', expr: '1.5*p' }],
      provides: ['x'],
    };
    const file = oneTransistor(
      { L: 0.5e-6, id: 10e-6, gm_id: 10, vds: 'c.x' },
      {
        sheets: [{ name: 'half', sheet: half }],
        blocks: [{ name: 'c', ref: 'half', params: { p: 'M1.vgs' } }],
      },
    );
    const res = runSheet(linesOfFile(file), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      'The statements of the sheet do not determine one design. Transistor M1 depends on its own ' +
        'operating point. No statement solves this loop.',
    ]);
    expect(m1Of(res).sizing).toMatchObject({
      ok: false,
      loop: expect.arrayContaining(['M1.vgs', 'c.p']),
    });
    const onM1 = { status: 'withheld', on: [{ kind: 'device', path: ['M1'], name: 'givens' }] };
    for (const name of ['p', 'x'])
      expect(res.items?.find((i) => i.path[0] === 'c' && i.name === name)).toMatchObject(onM1);
  });

  it('shows what the loop does not touch, and withholds what reads it', () => {
    // The current of A follows from its own width, so neither of the two is known. Its gm/ID, its
    // length and its drain voltage place its operating point all the same. B copies its current.
    const bias = { L: 0.5e-6, gm_id: 10, vds: 0.6 };
    const file: FileSheet = {
      formatVersion: 3,
      title: 't',
      transistors: [
        { name: 'A', type: 'n', ...bias, id: 'A.W * 1' },
        { name: 'B', type: 'n', ...bias, id: 'A.id' },
      ],
      equations: [
        { name: 'vov', expr: 'A.vgs - 0.4' },
        { name: 'twice', expr: '2*B.id' },
      ],
    };
    const res = runSheet(linesOfFile(file), table);
    const alone = runSheet(linesOfFile(oneTransistor({ ...bias, id: 10e-6 })), table);
    expect(res.items).toContainEqual(
      expect.objectContaining({
        path: ['A'],
        status: 'failed',
        cause: expect.objectContaining({ data: expect.objectContaining({ why: 'loop' }) }),
      }),
    );
    expect(res.values.vov).toBeCloseTo(alone.values.M1__vgs - 0.4, 12);
    expect(res.values).not.toHaveProperty('twice');
    const on = (name: string, path: string[] = []) => {
      const item = res.items?.find((i) => i.name === name && i.path.join() === path.join());
      return item?.status === 'withheld' ? item.on.map((r) => [...r.path, r.name].join('.')) : item;
    };
    expect(on('twice')).toEqual(['A.givens']);
    expect(on('givens', ['B'])).toEqual(['A.givens']);
  });
});
