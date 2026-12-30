import { describe, expect, it } from 'vitest';
import type { Limit, MapEnd, MapPiece, MapRow, NearValues, SearchedRange } from '@gmid/mostab-core';
import {
  besideEdge,
  edgeGroups,
  inClearPart,
  inside,
  mapFade,
  mapShape,
  nearest,
  nearestEnd,
  plotAxis,
  readOver,
  smooth,
  storedMarks,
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
const row = (at: number, ...pieces: MapPiece[]): MapRow => ({ at, pieces });
const [ACROSS, UP] = [plotAxis(LINEAR, 100), plotAxis(LINEAR, 100, true)];
/** The rows as a map, over the lengths `x` and `y` where a choice is a length. */
const mapWith = (
  rows: readonly MapRow[],
  { rowsOf = 'x' as 'x' | 'y', x, y }: { rowsOf?: 'x' | 'y'; x?: number[]; y?: number[] } = {},
) => ({
  rows,
  rowsOf,
  x: { name: 'x', searched: { ...LINEAR, ...(x ? { lengths: x } : {}) } },
  y: { name: 'y', searched: { ...LINEAR, ...(y ? { lengths: y } : {}) } },
});
const shapeOf = (rows: readonly MapRow[], rowsLeft = 0, over: Parameters<typeof mapWith>[1] = {}) =>
  mapShape({ ...mapWith(rows, over), rowsLeft }, ACROSS, UP, 100, 100);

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
    const conflict = (at: number, from: number, to: number): MapRow => ({
      at,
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
      ['gain', [20, 40], { x: -0, y: 1 }],
      ['sat', [60, 70], { x: 0, y: -1 }],
    ]);
  });
  it('are the same with the sides turned, where the rows go up', () => {
    const turned = shapeOf(rows, 3, { rowsOf: 'y', y: [20, 40, 60, 100] });
    const upright = shapeOf(rows, 3);
    // A place on the plot, where the first choice goes up and the second one goes across.
    const turn = (d: { x: number; y: number }) => ({ x: 100 - d.y, y: 100 - d.x });
    const near = (d: { x: number; y: number }) => ({
      x: expect.closeTo(turn(d).x, 9),
      y: expect.closeTo(turn(d).y, 9),
    });
    expect(turned.clear).toEqual(upright.clear.map((a) => a.map(near)));
    expect(turned.open).toHaveLength(upright.open.length);
    for (const d of [10, 30, 50, 90].map((x) => ({ x, y: 95 })))
      expect(inside(turned.open, turn(d))).toBe(inside(upright.open, d));
    expect(turned.edges.map((e) => e.line)).toEqual(upright.edges.map((e) => e.line.map(near)));
    const { beyond } = nearestEnd(upright.edges[0].ends, { x: 42, y: 60 });
    const [end] = turned.edges[0].ends.filter((e) => e.beyond.y === beyond.x);
    expect(end.beyond).toEqual({ x: beyond.y, y: beyond.x });
  });
  it('are straight between two lengths, because no value between them is one of the table', () => {
    const lengths = [20, 40, 60, 100];
    const { edges } = shapeOf(rows, 0, { x: lengths, y: [20, 30, 40, 60, 80, 100] });
    const gain = edges.find((e) => e.id === 'gain')!;
    expect(gain.line.map((d) => d.x)).toEqual([20, 40, 60, 80]);
    expect(shape.edges.find((e) => e.id === 'gain')!.line.length).toBeGreaterThan(4);
  });
});

describe('the fade beyond the edges of a map', () => {
  /** A row whose stretch ends at `hi`, with shares that grow by 1 in each `error` beyond it. */
  const faded = (at: number, hi: number, error: number, sides?: MapPiece['sides']): MapRow => ({
    ...row(at, piece(end(0), end(hi, by('gain')), sides)),
    near: [
      [
        { at: hi, share: 0 },
        { at: hi + error, share: 1 },
        { at: hi + 2 * error, share: 2 },
      ],
    ],
  });
  const fadeOf = (rows: readonly MapRow[], over: Parameters<typeof mapWith>[1] = {}) =>
    mapFade(mapWith(rows, over), ACROSS, UP, 100, 100)!;
  /** The opacity at a place, over all the steps. */
  const opacity = (fade: ReturnType<typeof fadeOf>, x: number, y: number): number =>
    1 -
    fade.steps
      .filter((s) => inside(s.areas, { x: ACROSS.at(x), y: UP.at(y) }))
      .reduce((left, s) => left * (1 - s.opacity), 1);

  it('falls in a straight line from the edge to twice the table error', () => {
    const fade = fadeOf([faded(0, 50, 10), faded(100, 50, 10)]);
    expect(fade.reach).toBeCloseTo(19.7, 1);
    const at = [51, 55, 60, 65, 69.9].map((y) => opacity(fade, 50, y));
    expect(at[0]).toBeGreaterThan(0.75);
    expect(at[2]).toBeCloseTo(0.85 / 2, 1);
    expect(at[4]).toBeLessThan(0.05);
    expect(at).toEqual([...at].sort((a, b) => b - a));
    expect(opacity(fade, 50, 71)).toBe(0);
  });

  it('is as wide as the error of each row, and follows the edge between them', () => {
    const fade = fadeOf([faded(0, 40, 2), faded(100, 60, 10)]);
    expect(opacity(fade, 1, 47)).toBe(0);
    expect(opacity(fade, 99, 67)).toBeGreaterThan(0.4);
    expect(opacity(fade, 50, 52)).toBeGreaterThan(0.5);
  });

  it('stays beside a curved edge between two rows, also next to a row with a large error', () => {
    const rows = [faded(0, 78, 1), faded(25, 70, 15), faded(50, 62, 2), faded(100, 40, 2)];
    const fade = fadeOf(rows);
    const { clear } = shapeOf(rows);
    for (let x = 52; x < 100; x += 4) {
      let edge = 40;
      while (inside(clear, { x: ACROSS.at(x), y: UP.at(edge) })) edge += 0.1;
      expect(opacity(fade, x, edge + 0.5)).toBeGreaterThan(0.5);
      expect(opacity(fade, x, edge + 4.5)).toBe(0);
    }
  });

  it('goes on beside the last row where a stretch ends between two rows', () => {
    const near: NearValues[number] = [
      { at: 51, share: 0 },
      { at: 61, share: 1 },
      { at: 71, share: 2 },
    ];
    const side = { ...end(20, by('noise'), 52), near };
    const plain = row(50, piece(end(10), end(30), [undefined, side]));
    const fade = fadeOf([row(0, piece(end(10), end(30))), plain, row(52), row(100)]);
    expect(opacity(fade, 53, 20)).toBeGreaterThan(0.7);
    expect(opacity(fade, 61, 20)).toBeCloseTo(0.85 / 2, 1);
    expect(opacity(fade, 72, 20)).toBe(0);
    expect(opacity(fade, 61, 40)).toBe(0);
    expect(fade.reach).toBeCloseTo(20.7, 1);
  });

  it('stands around the best value of a row where nothing passes', () => {
    const none: MapRow = {
      ...row(100),
      near: [
        [
          { at: 20, share: 2 },
          { at: 30, share: 0.5 },
          { at: 40, share: 2 },
        ],
      ],
    };
    const fade = fadeOf([faded(0, 30, 10), none]);
    expect(opacity(fade, 99, 30)).toBeCloseTo(0.85 * 0.75, 1);
    expect(opacity(fade, 99, 45)).toBe(0);
    expect(opacity(fadeOf([none, { ...none, at: 0 }]), 50, 30)).toBeCloseTo(0.85 * 0.75, 1);
  });

  it('is the same with the sides turned', () => {
    const rows = [faded(0, 40, 2), faded(100, 60, 10)];
    const [fade, turned] = [fadeOf(rows), fadeOf(rows, { rowsOf: 'y' })];
    for (const [x, y] of [
      [10, 43],
      [50, 52],
      [90, 66],
    ])
      expect(opacity(turned, y, x)).toBeCloseTo(opacity(fade, x, y), 9);
  });

  it('is none where nothing is close, and on a map of two lengths', () => {
    expect(fadeOf([row(0, piece(end(0), end(50))), row(100)])).toBeUndefined();
    expect(fadeOf([faded(0, 50, 10)], { x: [0, 100], y: [0, 50, 100] })).toBeUndefined();
  });
});

describe('the marks at the lengths of the tables', () => {
  const pass = [
    row(20, piece(end(30), end(50)), piece(end(70), end(80))),
    // The sheet has this length now, and the tables do not store it.
    row(35, piece(end(20), end(100))),
    row(40, piece(end(30), end(100))),
    row(60),
  ];
  it('are a dot at each crossing that passes, with two lengths', () => {
    const marks = storedMarks(mapWith(pass, { x: [20, 40, 60], y: [30, 60, 80] }), ACROSS, UP)!;
    expect(marks.lines).toEqual([]);
    expect(marks.dots.map((d) => [d.x, 100 - d.y])).toEqual([
      [20, 30],
      [20, 80],
      [40, 30],
      [40, 60],
      [40, 80],
    ]);
  });
  it('are a spot at each crossing that misses by less than the table error', () => {
    const near: NearValues = [[{ at: 60, share: 0.5 }]];
    const rows = pass.map((r) => (r.at === 20 || r.at === 35 ? { ...r, near } : r));
    const marks = storedMarks(mapWith(rows, { x: [20, 40, 60], y: [30, 60, 80] }), ACROSS, UP)!;
    expect(marks.near).toEqual([{ at: { x: 20, y: 40 }, strength: 0.75 }]);
  });
  it('are a line along what passes at each length, with one', () => {
    const across = storedMarks(mapWith(pass, { x: [20, 40, 60] }), ACROSS, UP)!;
    const plain = (lines: typeof across.lines) => lines.map((l) => l.map((d) => [d.x, 100 - d.y]));
    expect(across.dots).toEqual([]);
    expect(plain(across.lines)).toEqual([
      [
        [20, 30],
        [20, 50],
      ],
      [
        [20, 70],
        [20, 80],
      ],
      [
        [40, 30],
        [40, 100],
      ],
    ]);
    const up = storedMarks(mapWith(pass, { rowsOf: 'y', y: [20, 40, 60] }), ACROSS, UP)!;
    expect(plain(up.lines)[0]).toEqual([
      [30, 20],
      [50, 20],
    ]);
  });
  it('are none on a map without a length', () => {
    expect(storedMarks(mapWith(pass), ACROSS, UP)).toBeUndefined();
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
    const BELOW = { x: 0, y: 1 };
    for (const [line, fails] of [
      [near, BELOW],
      [far, { x: 0, y: -1 }],
    ] as const) {
      const { at } = besideEdge({ line, fails }, size, empty)!;
      expect(at.y).toBeGreaterThan(40);
      expect(at.y).toBeLessThan(120);
      // With less room between them than a label needs, it is left out.
      const close = { ...empty, lines: [near, near.map(({ x }) => ({ x, y: 60 }))] };
      expect(besideEdge({ line: near, fails: BELOW }, size, close)).toBeUndefined();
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
  const pairs = [
    pair(0, 0, 0),
    pair(0, 50, 10),
    pair(0, 90, 99, 'fails'),
    pair(100, 50, 20),
    pair(100, 100, 30),
  ];
  const read = readOver({ ...mapWith(rows), pairs }, (p) => p.values[0]);
  it('is that of the designs on the rows, and is read along the edges between them', () => {
    expect(read(0, 25)).toBeCloseTo(5);
    expect(read(100, 100)).toBeCloseTo(30);
    // Half way, the stretch goes from 25 to 75.
    expect(read(50, 25)).toBeCloseTo(10);
    expect(read(50, 75)).toBeCloseTo(20);
  });
  it('is the same where the rows go up', () => {
    const turned = readOver(
      {
        ...mapWith(rows, { rowsOf: 'y' }),
        pairs: pairs.map((p) => ({ ...p, x: p.y, y: p.x })),
      },
      (p) => p.values[0],
    );
    for (const x of [0, 30, 50, 100])
      for (const y of [25, 60, 75]) expect(turned(y, x)).toBe(read(x, y));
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
