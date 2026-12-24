// The row of how far a value can go: its two ends, its bar and what stands there where no value works.

import type { Limit, SheetVar, WorksOver } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { worksOverRow } from './worksoverrow';

const VDD: SheetVar = { name: 'VDD', value: 1.8, unit: 'V' } as SheetVar;
const at = { corner: 'tt', temp: 27 } as unknown as Limit['at'];
const by = (id: string): Limit => ({ id, at });
const searched = { lo: 0.9, hi: 2.7, scale: 'linear' } as WorksOver['searched'];
/** A text with ordinary spaces. */
const plain = (text: string): string => text.replace(/\s/g, ' ');
const found = (over: Partial<WorksOver> = {}): WorksOver => ({
  name: 'VDD',
  searched,
  ends: [
    { at: 1.6, by: by('gain') },
    { at: 2, by: by('margin') },
  ],
  ...over,
});

describe('a value that works between two ends', () => {
  it('takes the same part of every bar, with the design point in its place', () => {
    const { ends, bar } = worksOverRow(found(), VDD);
    expect(ends!.map(({ text, by: end }) => [plain(text), end!.id])).toEqual([
      ['1.6 V', 'gain'],
      ['2 V', 'margin'],
    ]);
    expect(bar!.brackets).toEqual([
      { x: 22, opens: 'right' },
      { x: 78, opens: 'left' },
    ]);
    expect(bar!.here).toBeCloseTo(50);
    expect(bar!.asked).toEqual([]);
  });

  it('goes to the edge of the bar where nothing fails', () => {
    const open = found({ ends: [{ at: 1.6, by: by('gain') }, { at: 2.7 }] });
    const { ends, bar } = worksOverRow(open, VDD);
    expect(plain(ends![1].text)).toBe('> 2.7 V');
    expect(plain(ends![1].title!)).toBe('nothing fails up to 2.7 V');
    expect(bar!.brackets).toEqual([{ x: 22, opens: 'right' }]);
    expect(bar!.spans.at(-1)).toEqual({ kind: 'allowed', from: 22, to: 100 });
  });

  it('has equal steps for equal ratios of a component', () => {
    const load = { name: 'CL', value: 2e-12, unit: 'F' } as SheetVar;
    const range = found({
      searched: { ...searched!, lo: 2e-13, hi: 2e-11, scale: 'log' },
      ends: [
        { at: 1e-12, by: by('phase') },
        { at: 4e-12, by: by('gain') },
      ],
    });
    expect(worksOverRow(range, load).bar!.here).toBeCloseTo(50);
  });

  it('keeps the design point on the bar where it lies far outside', () => {
    expect(worksOverRow(found(), { ...VDD, value: 0.2 }).bar!.here).toBe(0);
    expect(worksOverRow(found(), { ...VDD, value: 9 }).bar!.here).toBe(100);
  });
});

describe('the range that the design must work over', () => {
  it('is marked at the end that it goes beyond, and red there', () => {
    const { ends, bar } = worksOverRow(found({ asked: [1.7, 2.1], isShort: [false, true] }), VDD);
    expect(ends!.map(({ isShort }) => isShort)).toEqual([false, true]);
    const parts = bar!.asked.map(({ from, to, isOutside }) => [
      Math.round(from),
      Math.round(to),
      isOutside,
    ]);
    expect(parts).toEqual([
      [36, 78, false],
      [78, 92, true],
    ]);
  });

  it('is red as a whole where it lies beyond what works', () => {
    const { bar } = worksOverRow(found({ asked: [2.05, 2.1], isShort: [false, true] }), VDD);
    expect(bar!.asked.map(({ isOutside }) => isOutside)).toEqual([true]);
  });
});

describe('a value that works nowhere', () => {
  it('has the requirements that fail everywhere, and no bar', () => {
    const none = { ...found(), ends: undefined, none: { why: 'none' }, fails: [by('gain')] };
    const row = worksOverRow(none as unknown as WorksOver, VDD);
    expect(row).toEqual({ text: 'none found', fails: [by('gain')] });
  });

  it('has a gap between two requirements whose ends cross', () => {
    const none = {
      why: 'conflict',
      far: { ...by('gain'), to: 1.6 },
      near: { ...by('margin'), from: 2 },
    };
    const row = worksOverRow({ ...found(), ends: undefined, none } as unknown as WorksOver, VDD);
    expect(row.fails.map(({ id }) => id)).toEqual(['gain', 'margin']);
    expect(row.bar!.spans.map(({ kind }) => kind)).toEqual(['removed', 'gap', 'removed']);
    expect(row.bar!.brackets.map(({ opens }) => opens)).toEqual(['left', 'right']);
  });
});
