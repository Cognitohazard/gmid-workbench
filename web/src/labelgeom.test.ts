import { describe, expect, it } from 'vitest';
import { drawnPath, edgeLanes, pathHitsBox, segmentHitsBox } from './labelgeom';

const box = { x0: 10, x1: 20, y0: 10, y1: 20 };

describe('segmentHitsBox', () => {
  it('finds a segment that crosses the box, whatever its direction', () => {
    expect(segmentHitsBox(0, 15, 30, 15, box)).toBe(true); // horizontal, through
    expect(segmentHitsBox(15, 0, 15, 30, box)).toBe(true); // vertical, through
    expect(segmentHitsBox(0, 0, 30, 30, box)).toBe(true); // diagonal, through
    expect(segmentHitsBox(30, 30, 0, 0, box)).toBe(true); // reversed
  });
  it('finds a segment wholly inside, and a point inside', () => {
    expect(segmentHitsBox(12, 12, 18, 18, box)).toBe(true);
    expect(segmentHitsBox(15, 15, 15, 15, box)).toBe(true);
  });
  it('passes a segment that misses, even one whose bounds overlap the box', () => {
    expect(segmentHitsBox(0, 0, 30, 0, box)).toBe(false); // above
    expect(segmentHitsBox(0, 25, 25, 0, box)).toBe(true); // cuts the corner region
    expect(segmentHitsBox(0, 18, 8, 30, box)).toBe(false); // passes below-left of the corner
    expect(segmentHitsBox(5, 5, 5, 5, box)).toBe(false); // a point outside
    expect(segmentHitsBox(0, 9, 30, 9, box)).toBe(false); // just above, horizontal
  });
});

describe('pathHitsBox', () => {
  it('finds a polyline any of whose segments crosses the box', () => {
    expect(pathHitsBox(drawnPath([0, 0, 5, 30, 30, 0]), box)).toBe(true);
    expect(pathHitsBox(drawnPath([0, 0, 30, 0, 30, 30]), box)).toBe(false);
  });
});

describe('edgeLanes', () => {
  const plot = { top: 0, bottom: 200, right: 300, dpr: 1 };
  it('steps a leader in from the edge, below a label in its way', () => {
    const boxes = [{ x0: 100, x1: 200, y0: 1, y1: 12 }];
    const [ly] = edgeLanes([{ x: 50, y: 0, up: true }], boxes, plot);
    expect(ly).toBeGreaterThanOrEqual(12 + 2);
  });
  it('takes the edge-most lane where nothing is in the way, at least 3 px inside', () => {
    expect(edgeLanes([{ x: 50, y: 200, up: false }], [], plot)).toEqual([197]);
  });
  it('nests two leaders from one edge, the rightmost outermost, sharing no run', () => {
    const [a, b] = edgeLanes(
      [
        { x: 100, y: 0, up: true },
        { x: 200, y: 0, up: true },
      ],
      [],
      plot,
    );
    expect(b).toBe(3);
    expect(a).not.toBeNull();
    expect(a!).toBeGreaterThan(b! + 2);
  });
  it('gives no lane where none is clear', () => {
    const wall = [{ x0: 0, x1: 300, y0: 1, y1: 199 }];
    expect(edgeLanes([{ x: 50, y: 0, up: true }], wall, plot)).toEqual([null]);
  });
});
