import { describe, expect, it } from 'vitest';
import {
  drawnPath,
  edgeLanes,
  entryFate,
  joinClips,
  marginPadding,
  insideLeader,
  nearestClearSpot,
  pathHitsBox,
  segmentHitsBox,
  xTickSpace,
  type LabelBox,
} from './labelgeom';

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

describe('edgeLanes with more leaders than the margin holds', () => {
  it('keeps the requirements and gives the advisory next; a physical limit gets none first', () => {
    // Five exits through the top, four lanes of room: requirement 2, advisory 1, physical 0.
    const exits = [
      { x: 50, up: true, priority: 0 },
      { x: 100, up: true, priority: 2 },
      { x: 150, up: true, priority: 1 },
      { x: 200, up: true, priority: 0 },
      { x: 250, up: true, priority: 2 },
    ];
    const lanes = edgeLanes(exits, { above: 17, below: 0 }, 3, 8);
    // The two physical limits: one keeps a lane (the further right), the other gets none.
    expect(lanes[0]).toBeNull();
    expect(lanes.filter((l) => l != null)).toHaveLength(4);
    // The lines kept nest by position: the rightmost nearest the plot.
    expect(lanes[4]).toBe(8);
    expect(lanes[3]).toBe(11);
    expect(lanes[2]).toBe(14);
    expect(lanes[1]).toBe(17);
  });
});

describe('marginPadding', () => {
  it("keeps uPlot's own padding for up to three leaders, and grows for a fourth", () => {
    expect(marginPadding(0, 0, 17, 4)).toBe(0);
    expect(marginPadding(3, 0, 17, 4)).toBe(0);
    expect(marginPadding(4, 0, 17, 4)).toBe(20);
    expect(marginPadding(9, 0, 17, 4)).toBe(20);
  });
  it('only grows, so a layout that changes the count cannot set off another', () => {
    // A layout that grew the padding for four leaders, then sees three: it stays.
    let pad = 0;
    const seen: number[] = [];
    for (const count of [4, 3, 4, 3, 4, 2, 5]) {
      pad = marginPadding(count, pad, 17, 4);
      seen.push(pad);
    }
    expect(seen).toEqual([20, 20, 20, 20, 20, 20, 20]);
  });
});

describe('nearestClearSpot', () => {
  const plot = { left: 0, right: 300, top: 0, bottom: 200, gap: 13, dpr: 1 };
  const clearOf =
    (taken: LabelBox[]) =>
    (b: LabelBox): boolean =>
      taken.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1);
  it('takes the anchor where nothing is in the way', () => {
    const at = nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf([]))!;
    expect(at.from).toBe(50);
    expect(at.row).toBe(0);
  });
  it("steps past the words of a span or a mark at the plot's top", () => {
    const words = { x0: 40, x1: 140, y0: 6, y1: 21 };
    const at = nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf([words]))!;
    const b = at.box;
    expect(b.x0 < words.x1 && words.x0 < b.x1 && b.y0 < words.y1 && words.y0 < b.y1).toBe(false);
  });
  it('takes no spot whose leader would be more than a short diagonal', () => {
    // Words fill the first three rows near the exit: the clear spot lies far off.
    const words = [{ x0: 0, x1: 300, y0: 0, y1: 40 }];
    const far = nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf(words))!;
    expect(Math.hypot(far.from - 46, far.y)).toBeGreaterThan(36);
    expect(nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf(words), 36)).toBeNull();
    // A spot a row in, beside its exit, is a short diagonal and is taken.
    const near = nearestClearSpot(
      { x: 46, y: 0 },
      80,
      true,
      1,
      plot,
      clearOf([{ x0: 40, x1: 140, y0: 0, y1: 13 }]),
      36,
    )!;
    expect(Math.hypot(near.from - 46, near.y)).toBeLessThanOrEqual(36);
  });
  it('holds the leader to the limit at its edge', () => {
    // The only clear spot, found with no limit: a limit of exactly its leader takes it, and one a
    // hair less does not.
    const words = [{ x0: 0, x1: 300, y0: 0, y1: 27 }];
    const only = nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf(words))!;
    const r = insideLeader({ x: 46, y: 0 }, only.from, only.box.x1, only.y, 1)!;
    const lead = Math.hypot(r[2] - r[0], r[3] - r[1]);
    expect(nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf(words), lead)).toEqual(
      only,
    );
    expect(
      nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, clearOf(words), lead - 0.01)?.from,
    ).not.toBe(only.from);
  });
  it('measures a leader from the bottom edge, and to the first of two rows', () => {
    // Bottom edge, one row: a label at its exit needs no leader.
    const at = nearestClearSpot({ x: 46, y: 200 }, 80, false, 1, plot, clearOf([]), 36)!;
    expect(at.from).toBe(50);
    expect(insideLeader({ x: 46, y: 200 }, at.from, at.box.x1, at.y, 1)).toBeNull();
    // Two rows at the bottom: the name's row is a row and a half above the edge, so a leader joins it.
    const two = nearestClearSpot({ x: 46, y: 200 }, 80, false, 2, plot, clearOf([]), 36)!;
    expect(insideLeader({ x: 46, y: 200 }, two.from, two.box.x1, two.y, 1)).toEqual([
      46, 200, 50, 180.5,
    ]);
  });
  it('joins a label set left of its exit at its right end', () => {
    expect(insideLeader({ x: 200, y: 0 }, 100, 180, 6.5, 1)).toEqual([200, 0, 180, 6.5]);
    expect(insideLeader({ x: 200, y: 0 }, 220, 300, 6.5, 1)).toEqual([200, 0, 220, 6.5]);
  });
  it('measures from where a line ends inside the plot, not from the edge', () => {
    // A line that stops mid-plot (its last values not calculated): a spot by the bottom edge is
    // far from it and not taken; the nearest spot is up near where it ends.
    const at = nearestClearSpot({ x: 46, y: 120 }, 80, false, 1, plot, clearOf([]), 36);
    if (at) {
      const r = insideLeader({ x: 46, y: 120 }, at.from, at.box.x1, at.y, 1);
      expect(r ? Math.hypot(r[2] - r[0], r[3] - r[1]) : 0).toBeLessThanOrEqual(36);
    }
    expect(nearestClearSpot({ x: 46, y: 50 }, 80, false, 1, plot, clearOf([]), 36)).toBeNull();
  });
  it('gives none where nothing is clear', () => {
    expect(nearestClearSpot({ x: 46, y: 0 }, 80, true, 1, plot, () => true)).toBeNull();
  });
});

describe('xTickSpace', () => {
  /** uPlot's step: the least of 1, 2, 2.5, 5 × 10ⁿ at or above the spacing asked, in data units. */
  const ticks = (lo: number, hi: number, dim: number, space: number): number => {
    const want = ((hi - lo) * space) / dim;
    const e = Math.floor(Math.log10(want));
    const steps = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** e);
    const step = steps.find((s) => s >= want * (1 - 1e-9))!;
    let n = 0;
    for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) n++;
    return n;
  };
  it('leaves at least two ticks on a narrow axis, even with a wide label', () => {
    for (const dim of [60, 80, 100, 120, 160, 240])
      for (const [lo, hi] of [
        [0.1, 0.9],
        [0.05, 0.75],
        [1, 9],
        [2e-6, 2e-4],
        [0, 1],
      ])
        for (const label of [20, 40, 60, 90])
          expect(
            ticks(lo, hi, dim, xTickSpace(dim, label)),
            `${lo}–${hi} on ${dim} px`,
          ).toBeGreaterThanOrEqual(2);
  });
  it('widens to the widest label where the plot has room', () => {
    expect(xTickSpace(800, 70)).toBe(70);
    expect(xTickSpace(800, 30)).toBe(50);
    expect(xTickSpace(120, 90)).toBe(30);
  });
});

describe('entryFate', () => {
  it('never names a line twice: an entry gives way to the name at its end or inside', () => {
    expect(entryFate('side', true)).toBe('drop');
    expect(entryFate('side', false)).toBe('drop');
    expect(entryFate('inside', true)).toBe('drop');
    expect(entryFate('gutter', false)).toBe('drop');
  });
  it('names a line at its entry only where it has room and the line has no other name', () => {
    expect(entryFate('gutter', true)).toBe('replace');
    expect(entryFate(undefined, true)).toBe('inside');
    expect(entryFate(undefined, false)).toBe('drop');
  });
});

describe('joinClips', () => {
  it('says each clip a line makes once, in the order it makes them', () => {
    expect(joinClips('below −100 %', undefined)).toBe('below −100 %');
    expect(joinClips(undefined, 'above 100 %')).toBe('above 100 %');
    expect(joinClips('below −100 %', 'above 100 %')).toBe('below −100 %, above 100 %');
    expect(joinClips('above 100 %', 'above 100 %')).toBe('above 100 %');
    expect(joinClips()).toBeUndefined();
  });
});
