import { describe, expect, it } from 'vitest';
import type { FileDesign } from './form';
import { sweepEnds } from './sweeps';

const EMPTY: FileDesign = { formatVersion: 3, title: 'empty', sheet: 'amplifier' };
const kept = (sweeps: unknown) => [...sweepEnds({ ...EMPTY, metadata: { sweeps } })];

describe('the ends of a sweep in the metadata', () => {
  it('are two numbers for each value', () => {
    expect(kept({ 'V(out)': { min: 0.2, max: 1.6 }, CM: { min: 0.7, max: 1.3 } })).toEqual([
      ['V(out)', { min: 0.2, max: 1.6 }],
      ['CM', { min: 0.7, max: 1.3 }],
    ]);
    expect([...sweepEnds(EMPTY)]).toEqual([]);
  });

  it('are left out where they are not two numbers in order', () => {
    for (const x of [5, null, {}, { min: 1 }, { min: 2, max: 1 }, { min: '1', max: '2' }])
      expect(kept({ x })).toEqual([]);
    for (const list of [5, 'x', null, [1]]) expect(kept(list)).toEqual([]);
  });
});
