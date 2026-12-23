import { describe, expect, it } from 'vitest';
import type { Limit, MapEnd, MapPiece, MapRow, SearchedRange } from '@gmid/mostab-core';
import {
  besideEdge,
  edgeGroups,
  inClearPart,
  inside,
  mapShape,
  nearest,
  nearestEnd,
  plotAxis,
  readOver,
  smooth,
  ticksOf,
} from './mapshape';

const LINEAR: SearchedRange = { lo: 0, hi: 100, ends: ['range', 'range'], scale: 'linear' };
const by = (id: string, corner = 'tt'): Limit => ({ id, at: { key: { corner } } });
const end = (at: number, limit?: Limit, beyond = at): MapEnd => ({
  at,
  ...(limit ? { by: limit, beyond } : {}),
});
const piece = (lo: MapEnd, hi: MapEnd, sides: MapPiece['sides'] = [undefined, undefined]) => ({
  ends: [lo, hi] as const,
  sides,
});
const row = (x: number, ...pieces: MapPiece[]): MapRow => ({ x, pieces });
const shapeOf = (rows: readonly MapRow[], rowsLeft = 0) =>
  mapShape(
    { rows, rowsLeft, y: { name: 'y', searched: LINEAR } },
    plotAxis(LINEAR, 100),
    plotAxis(LINEAR, 100, true),
    100,
    100,
  );

describe('an axis of the plot', () => {
  it('places a value, and gives the value of a place', () => {
    const log = plotAxis({ ...LINEAR, lo: 1, hi: 100, scale: 'log' }, 200);
    expect(log.at(10)).toBeCloseTo(100);
    expect(log.value(100)).toBeCloseTo(10);
    const up = plotAxis(LINEAR, 50, true);
    expect([up.at(0), up.at(100)]).toEqual([50, 0]);
    expect(up.value(25)).toBeCloseTo(50);
  });
});

describe('a smooth curve', () => {
  const dots = [
    { x: 0, y: 0 },
    { x: 10, y: 40 },
    { x: 20, y: 41 },
    { x: 50, y: 41 },
    { x: 60, y: 10 },
  ];
  const curve = smooth(dots);
  it('goes through each calculated value', () => {
    for (const d of dots) expect(nearest(curve, d).away).toBeLessThan(1e-9);
  });
  it('never leaves the values on both sides of it', () => {
    for (const p of curve) {
      const k = Math.max(
        dots.findIndex((d) => d.x >= p.x),
        1,
      );
      const [a, b] = [dots[k - 1].y, dots[k].y];
      expect(p.y).toBeGreaterThanOrEqual(Math.min(a, b) - 1e-9);
      expect(p.y).toBeLessThanOrEqual(Math.max(a, b) + 1e-9);
    }
  });
});

describe('the shapes of a map', () => {
  const rows = [
    row(
      20,
      piece(end(60, by('gain'), 59), end(80, by('sat'), 81), [
        { at: 70, by: by('offset'), beyond: 19 },
        undefined,
      ]),
    ),
    row(40, piece(end(40, by('gain'), 39), end(80, by('sat'), 81))),
    row(60, piece(end(30, by('gain'), 29), end(100))),
    row(100, piece(end(20, by('noise'), 19), end(100))),
  ];
  const shape = shapeOf(rows);

  it('fill the stretches of the rows and what is between them', () => {
    expect(inside(shape.clear, { x: 30, y: 30 })).toBe(true);
    expect(inside(shape.clear, { x: 30, y: 60 })).toBe(false);
    expect(inside(shape.clear, { x: 10, y: 30 })).toBe(false);
    expect(inside(shape.clear, { x: 80, y: 1 })).toBe(true);
  });
  it('give each requirement the part of the edge that it sets', () => {
    expect(new Set(shape.edges.map((e) => e.id))).toEqual(
      new Set(['gain', 'sat', 'offset', 'noise']),
    );
    const gain = shape.edges.find((e) => e.id === 'gain')!;
    // From its first calculated value to the middle of the way to the next requirement.
    expect(gain.line[0]).toEqual({ x: 20, y: 40 });
    expect(gain.line.at(-1)).toEqual({ x: 80, y: 75 });
    expect(nearestEnd(gain.ends, { x: 42, y: 60 }).beyond).toEqual({ x: 40, y: 39 });
  });
  it('draw no edge along the end of the range, and lead the next requirement up to it', () => {
    const sat = shape.edges.find((e) => e.id === 'sat')!;
    expect(sat.line.at(-1)).toEqual({ x: 60, y: 0 });
  });
  it('end a stretch at its last calculated value where the next row does not go on', () => {
    const side = shape.edges.find((e) => e.id === 'offset')!;
    expect(side.line).toEqual([
      { x: 20, y: 40 },
      { x: 20, y: 20 },
    ]);
    expect(side.ends[0].beyond).toEqual({ x: 19, y: 70 });
  });
  it('keep two stretches of a row apart, and join both to the one that they go on in', () => {
    const { clear } = shapeOf([
      row(0, piece(end(10), end(30)), piece(end(60), end(80))),
      row(50, piece(end(10), end(80))),
      row(100, piece(end(10), end(80))),
    ]);
    expect(inside(clear, { x: 5, y: 80 })).toBe(true);
    expect(inside(clear, { x: 5, y: 30 })).toBe(true);
    expect(inside(clear, { x: 5, y: 55 })).toBe(false);
    expect(inside(clear, { x: 75, y: 55 })).toBe(true);
  });
  it('mark where rows are still missing: outside the rows, and where more rows follow', () => {
    const { open } = shapeOf([row(40), row(60, piece(end(20, by('gain')), end(50)))], 5);
    expect(inside(open, { x: 10, y: 10 })).toBe(true);
    expect(inside(open, { x: 90, y: 10 })).toBe(true);
    expect(inside(open, { x: 50, y: 65 })).toBe(true);
    // The stretch of the second row does not go on in the first, so more rows can come between them.
    expect(inside(open, { x: 50, y: 10 })).toBe(true);
    expect(shapeOf([row(40)]).open).toEqual([]);
  });
  it('show the two limits that cross where nothing passes', () => {
    const conflict = (x: number, from: number, to: number): MapRow => ({
      x,
      pieces: [],
      none: {
        why: 'conflict',
        near: { ...by('gain'), from, ends: [undefined, undefined], span: [] as never },
        far: { ...by('sat'), to, ends: [undefined, undefined], span: [] as never },
      },
    });
    const { clear, edges } = shapeOf([conflict(20, 80, 40), conflict(60, 60, 30)]);
    expect(clear).toEqual([]);
    expect(edges.map((e) => [e.id, e.line.map((d) => d.y), e.fails])).toEqual([
      ['gain', [20, 40], 'below'],
      ['sat', [60, 70], 'above'],
    ]);
  });
});

describe('the edges of one requirement', () => {
  it('name the condition of the longest part', () => {
    const edges = shapeOf([
      row(0, piece(end(50, by('gain', 'ss')), end(100))),
      row(10, piece(end(50, by('gain', 'ff')), end(100))),
      row(100, piece(end(50, by('gain', 'ff')), end(100))),
    ]).edges;
    const [group] = edgeGroups(edges, (l) => String(l.at.key.corner));
    expect(group.by.at.key).toEqual({ corner: 'ff' });
  });
});

describe('the place of a label', () => {
  const clear = [
    [
      { x: 100, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 200 },
      { x: 100, y: 200 },
    ],
  ];
  const line = [
    { x: 100, y: 0 },
    { x: 100, y: 200 },
  ];
  const crowd = { width: 300, height: 200, clear, lines: [line], boxes: [] };

  it('is outside the clear part, near the middle of its edge', () => {
    const { at, form } = besideEdge({ line }, [{ w: 60, h: 20 }], crowd)!;
    expect(form).toBe(0);
    expect(at.x + 30).toBeLessThan(100);
    expect(at.y).toBeCloseTo(100);
  });
  it('takes the next form where the first one is too wide, and none where nothing fits', () => {
    expect(
      besideEdge(
        { line },
        [
          { w: 120, h: 20 },
          { w: 70, h: 40 },
        ],
        crowd,
      )?.form,
    ).toBe(1);
    expect(besideEdge({ line }, [{ w: 120, h: 20 }], crowd)).toBeUndefined();
  });
  it('is on the side of its own edge, and not past another one', () => {
    const other = [
      { x: 60, y: 0 },
      { x: 60, y: 200 },
    ];
    // The clear part is between the two, with no room to the left of it.
    const narrow = {
      ...crowd,
      clear: [[...other, { x: 100, y: 200 }, { x: 100, y: 0 }]],
      lines: [other, line],
    };
    expect(besideEdge({ line }, [{ w: 60, h: 20 }], narrow)!.at.x).toBeGreaterThan(100);
    expect(besideEdge({ line: other }, [{ w: 80, h: 20 }], narrow)).toBeUndefined();
  });
  it('is between two limits that cross, where each of them fails', () => {
    const [near, far] = [40, 120].map((y) => [
      { x: 0, y },
      { x: 300, y },
    ]);
    const empty = { ...crowd, clear: [], lines: [near, far] };
    const size = [{ w: 60, h: 20 }];
    for (const [line, fails] of [
      [near, 'below'],
      [far, 'above'],
    ] as const) {
      const { at } = besideEdge({ line, fails }, size, empty)!;
      expect(at.y).toBeGreaterThan(40);
      expect(at.y).toBeLessThan(120);
      // With less room between them than a label needs, it is left out.
      const close = { ...empty, lines: [near, near.map(({ x }) => ({ x, y: 60 }))] };
      expect(besideEdge({ line: near, fails: 'below' }, size, close)).toBeUndefined();
    }
  });
  it('is clear of a mark', () => {
    const boxes = [{ x0: 40, x1: 90, y0: 90, y1: 110 }];
    const { at } = besideEdge({ line }, [{ w: 60, h: 20 }], { ...crowd, boxes })!;
    expect(Math.abs(at.y - 100)).toBeGreaterThan(20);
  });
  it('in the clear part is where it fits', () => {
    const at = inClearPart({ w: 60, h: 20 }, crowd)!;
    expect(at.x).toBeCloseTo(200, -1);
    expect(inClearPart({ w: 260, h: 20 }, crowd)).toBeUndefined();
  });
});

describe('a result over a map', () => {
  const rows = [row(0, piece(end(0), end(50))), row(100, piece(end(50), end(100)))];
  const pair = (x: number, y: number, v: number | null, state: 'passes' | 'fails' = 'passes') => ({
    x,
    y,
    state,
    values: [v],
  });
  const read = readOver(
    {
      x: { name: 'x', searched: LINEAR },
      y: { name: 'y', searched: LINEAR },
      rows,
      pairs: [
        pair(0, 0, 0),
        pair(0, 50, 10),
        pair(0, 90, 99, 'fails'),
        pair(100, 50, 20),
        pair(100, 100, 30),
      ],
    },
    (p) => p.values[0],
  );
  it('is that of the designs on the rows, and is read along the edges between them', () => {
    expect(read(0, 25)).toBeCloseTo(5);
    expect(read(100, 100)).toBeCloseTo(30);
    // Half way, the stretch goes from 25 to 75.
    expect(read(50, 25)).toBeCloseTo(10);
    expect(read(50, 75)).toBeCloseTo(20);
  });
});

describe('the ticks of an axis', () => {
  it('are round ratios on a logarithmic axis, as many as fit', () => {
    const at = plotAxis({ ...LINEAR, lo: 0.15, hi: 2, scale: 'log' }, 590).at;
    expect(ticksOf(0.15, 2, true, at, 36)).toEqual([0.2, 0.3, 0.5, 0.7, 1, 1.4, 2]);
    const small = plotAxis({ ...LINEAR, lo: 0.15, hi: 2, scale: 'log' }, 160).at;
    expect(ticksOf(0.15, 2, true, small, 36)).toEqual([0.2, 0.5, 1, 2]);
  });
  it('are equal steps on a linear one', () => {
    const at = plotAxis({ ...LINEAR, lo: 8, hi: 20 }, 590).at;
    expect(ticksOf(8, 20, false, at, 60)).toEqual([8, 10, 12, 14, 16, 18, 20]);
  });
});
