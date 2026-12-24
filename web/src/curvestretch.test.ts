import { describe, expect, it } from 'vitest';
import { stretchOf } from './curvestretch';

const x = [0, 1, 2, 3, 4];
const line = { x, y: [0, 10, 20, 30, 40] };

describe('the part of a curve on which another quantity is in a range', () => {
  it('ends where the quantity is at an end of the range', () => {
    expect(stretchOf(line, { x, y: x }, [0.5, 2.25])).toEqual([
      [
        { x: 0.5, y: 5 },
        { x: 1, y: 10 },
        { x: 2, y: 20 },
        { x: 2.25, y: 22.5 },
      ],
    ]);
  });

  it('has a range that lies between two points of the curve', () => {
    expect(stretchOf(line, { x, y: x }, [1.25, 1.5])).toEqual([
      [
        { x: 1.25, y: 12.5 },
        { x: 1.5, y: 15 },
      ],
    ]);
  });

  it('reads a quantity that falls along x, at other places than the points of the curve', () => {
    expect(stretchOf(line, { x: [0, 4], y: [8, 0] }, [4, 6])).toEqual([
      [
        { x: 1, y: 10 },
        { x: 2, y: 20 },
      ],
    ]);
  });

  it('has two pieces where the quantity rises and falls, and none across a gap', () => {
    const along = { x, y: [0, 2, 4, 2, 0] };
    expect(stretchOf(line, along, [1, 3]).map((p) => [p[0].x, p[p.length - 1].x])).toEqual([
      [0.5, 1.5],
      [2.5, 3.5],
    ]);
    const gap = { x, y: [0, 10, null, 30, 40] };
    expect(stretchOf(gap, { x, y: x }, [0, 4]).map((p) => p.length)).toEqual([2, 2]);
  });

  it('is empty outside the range', () => {
    expect(stretchOf(line, { x, y: x }, [5, 9])).toEqual([]);
  });
});
