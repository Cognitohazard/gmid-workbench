// The names of the values without a number, on the demo table.

import { evaluateSheet } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../src/demo';
import type { FileSheet } from '../../src/sheet/file';
import { linesOfFile, sought } from '../../src/sheet/file/file.fixtures';
import { namesWithoutNumber } from './withoutnumber';

const table = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

/** A sheet that searches x for x² = goal within [0, 10]. The current of M1, the block `reads` and y need x.
 *  M2, the block `apart` and z do not. */
const namesFor = (goal: string): string[] => {
  const M1 = { name: 'M1', type: 'n', L: 'L', id: 'I', gm_id: 12, vds: 0.6 } as const;
  const child: FileSheet = {
    formatVersion: 3,
    title: 'child',
    params: [
      { name: 'L', owner: 'choice', value: 0.5e-6 },
      { name: 'I', owner: 'choice', value: 1e-5 },
    ],
    transistors: [M1],
    provides: ['M1.W'],
  };
  const sheet: FileSheet = {
    formatVersion: 3,
    title: 'one search',
    params: [{ name: 'L', owner: 'choice', value: 0.5e-6 }, sought('x', 0, 10)],
    required: { 'x^2': goal },
    transistors: [
      { ...M1, id: 'x*1e-6' },
      { ...M1, name: 'M2', id: 1e-5 },
    ],
    sheets: [{ name: 'child', sheet: child }],
    blocks: [
      { name: 'reads', ref: 'child', params: { I: 'x*1e-6' } },
      { name: 'apart', ref: 'child', params: { I: 1e-5 } },
    ],
    equations: [
      { name: 'y', expr: 'reads.M1.W + 1' },
      { name: 'z', expr: 'apart.M1.W + M2.W' },
    ],
  };
  return namesWithoutNumber(evaluateSheet(linesOfFile(sheet), table));
};

describe('the names of what has no number', () => {
  it('are none where everything is calculated', () => {
    expect(namesFor('25')).toEqual([]);
  });

  it('are each value, a block as a whole, and a transistor with the numbers that it lacks', () => {
    expect(namesFor('500')).toEqual(['x', 'y', 'reads', 'M1.W', 'M1.id']);
  });
});
