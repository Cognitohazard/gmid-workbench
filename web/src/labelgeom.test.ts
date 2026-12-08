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
  const room = { above: 7, below: 5 };
  it('takes the lane nearest the plot for a lone leader, outside its edge', () => {
    expect(edgeLanes([{ x: 50, up: true }], room, 2)).toEqual([2]);
    expect(edgeLanes([{ x: 50, up: false }], room, 2)).toEqual([2]);
  });
  it('nests two leaders from one edge, the rightmost nearest the plot, sharing no run', () => {
    expect(
      edgeLanes(
        [
          { x: 100, up: true },
          { x: 200, up: true },
        ],
        room,
        2,
      ),
    ).toEqual([4, 2]);
  });
  it('keeps the two edges apart', () => {
    expect(
      edgeLanes(
        [
          { x: 100, up: true },
          { x: 200, up: false },
        ],
        room,
        2,
      ),
    ).toEqual([2, 2]);
  });
  it('leaves clear ground between the edge and the nearest lane', () => {
    expect(
      edgeLanes(
        [
          { x: 100, up: true },
          { x: 200, up: true },
        ],
        { above: 14, below: 0 },
        3,
        8,
      ),
    ).toEqual([11, 8]);
    expect(edgeLanes([{ x: 100, up: false }], { above: 14, below: 7 }, 3, 8)).toEqual([null]);
  });
  it('gives the lanes to the lines of higher priority where the margin is full', () => {
    expect(
      edgeLanes(
        [
          { x: 100, up: true, priority: 2 },
          { x: 200, up: true, priority: 0 },
          { x: 300, up: true, priority: 1 },
        ],
        { above: 11, below: 0 },
        3,
        8,
      ),
    ).toEqual([11, null, 8]);
  });
  it('gives no lane where the margin is full', () => {
    expect(
      edgeLanes(
        [
          { x: 100, up: false },
          { x: 200, up: false },
          { x: 300, up: false },
        ],
        room,
        2,
      ),
    ).toEqual([null, 4, 2]);
  });
});
