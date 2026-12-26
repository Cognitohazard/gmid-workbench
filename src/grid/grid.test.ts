import { describe, it, expect } from 'vitest';
import { makeGrid, flatIndex, offHull } from './index';
import type { Axis } from '../types';
import { axisColumn } from '.';

const ax = (name: string, vals: number[]): Axis => ({
  name,
  values: Float64Array.from(vals),
});

describe('flatIndex', () => {
  it('is row-major (first axis slowest)', () => {
    expect(flatIndex([3, 4], [0, 0])).toBe(0);
    expect(flatIndex([3, 4], [0, 3])).toBe(3);
    expect(flatIndex([3, 4], [1, 0])).toBe(4);
    expect(flatIndex([3, 4], [2, 3])).toBe(11);
  });
});

describe('makeGrid', () => {
  it('validates column lengths against prod(shape)', () => {
    const q = new Map([['id', Float64Array.from([1, 2, 3])]]);
    expect(() => makeGrid([ax('vgs', [0, 0.5])], q)).toThrow();
  });

  it('gives the coordinate along an axis at every point, row-major', () => {
    // 2x3 grid over vgs (slow) and vds (fast)
    const id = Float64Array.from([0, 1, 2, 3, 4, 5]);
    const g = makeGrid([ax('vgs', [0, 1]), ax('vds', [0, 1, 2])], new Map([['id', id]]));
    expect([...g.shape]).toEqual([2, 3]);
    // vgs slowest: [0,0,0,1,1,1]; vds fastest: [0,1,2,0,1,2]
    expect([...axisColumn(g, 'vgs')!]).toEqual([0, 0, 0, 1, 1, 1]);
    expect([...axisColumn(g, 'vds')!]).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it('returns a frozen grid', () => {
    const g = makeGrid([ax('vgs', [0, 1])], new Map([['id', Float64Array.from([0, 1])]]));
    expect(Object.isFrozen(g)).toBe(true);
  });
});

describe('offHull', () => {
  it('is the range plus float rounding on a swept axis', () => {
    const vsb = [0, 0.3, 0.6];
    expect(offHull(vsb, 0.3)).toBe(false);
    expect(offHull(vsb, 0)).toBe(false);
    // 0.3 - (0.1 + 0.2) lands a few ULP below zero: still the first node.
    expect(0.3 - (0.1 + 0.2)).toBeLessThan(0);
    expect(offHull(vsb, 0.3 - (0.1 + 0.2))).toBe(false);
    expect(offHull(vsb, -1e-6)).toBe(true);
    expect(offHull(vsb, 0.61)).toBe(true);
    // The allowance is rounding, not closeness: a hundred-millionth of the span past an end is
    // off the axis, a ten-billionth is the end.
    expect(offHull(vsb, 0.6 + 6e-9)).toBe(true);
    expect(offHull(vsb, -6e-9)).toBe(true);
    expect(offHull(vsb, 0.6 + 6e-11)).toBe(false);
  });

  it('on an axis with one value, asks whether this is that value — at any magnitude', () => {
    // No span to scale the rounding allowance by, so the value's own size stands in: one ULP
    // off 3.3 is 4.4e-16, twice what one ULP off 0.3 is, and both are the value aimed at.
    expect(1.1 * 3).not.toBe(3.3);
    expect(offHull([3.3], 1.1 * 3)).toBe(false);
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(offHull([0.3], 0.1 + 0.2)).toBe(false);
    expect(offHull([-3.3], -(1.1 * 3))).toBe(false);
    // A length is some seven orders smaller than a volt: rounding is still rounding there, and
    // a length a fraction of a percent away is still a different length.
    expect(offHull([5e-7], 5e-7 * (1 + 1e-12))).toBe(false);
    expect(offHull([5e-7], 5.01e-7)).toBe(true);
    // Anything that is a different operating point is off it, on either side.
    expect(offHull([3.3], 3.301)).toBe(true);
    expect(offHull([3.3], 3.299)).toBe(true);
    expect(offHull([0], 1e-9)).toBe(true);
    expect(offHull([0], 0.3 - (0.1 + 0.2))).toBe(false);
  });
});
