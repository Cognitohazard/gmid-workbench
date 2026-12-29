// The map of two choices as shapes on its plot: the clear part, the edges with the requirement that
// each one belongs to, and the places of the words. The rows of the map give calculated values, and the
// shapes between two rows are read from them. A map with a length also has marks at the designs with
// lengths that the tables store. Beyond an edge, a fade shows how close a place is to passing. The plot is
// in pixels, with its origin at the top left. No DOM.

import {
  axisRead,
  curveAt,
  GONE,
  inRowOrder,
  joined,
  readsOn,
  type ChoiceMap,
  type Limit,
  type MapEnd,
  type MapPiece,
  type MapRow,
  type NearValue,
  type NearValues,
  type Reads,
  type SearchedRange,
  type Span,
} from '@gmid/mostab-core';
import { strengthOf } from './choicerange';
import { drawnPath, pathHitsBox, type LabelBox } from './labelgeom';

/** A place on the plot. */
export interface Dot {
  readonly x: number;
  readonly y: number;
}
export type Line = readonly Dot[];

/** How a choice stands along its side of the plot. */
export interface PlotAxis {
  readonly at: (value: number) => number;
  readonly value: (px: number) => number;
}

/** The axis of a range over `size` pixels, from the bottom up where it is `up`. */
export function plotAxis({ lo, hi, scale }: SearchedRange, size: number, up = false): PlotAxis {
  const { to, from } = readsOn(scale);
  const [a, b] = [to(lo), to(hi)];
  const turn = (px: number): number => (up ? size - px : px);
  return {
    at: (v) => turn(b > a ? (size * (to(v) - a)) / (b - a) : size / 2),
    value: (px) => from(a + ((b - a) * turn(px)) / size),
  };
}

/** A calculated end on an edge: the design that still passes, and the one a step beyond it that fails. */
export interface EdgeEnd {
  readonly at: Dot;
  readonly by: Limit;
  readonly beyond: { readonly x: number; readonly y: number };
}

/** A stretch of the edge of the clear part that one requirement sets. */
export interface Edge {
  /** The requirement, by its key: '' where the design has no answer beyond it. */
  readonly id: string;
  readonly line: Line;
  readonly ends: readonly EdgeEnd[];
  /** The way from the line to where the requirement fails, one pixel long, where no clear part shows
   *  it. */
  readonly fails?: Dot;
}

/** An end of a stretch. Where the stretch goes on beyond the edge of the map, `edge` is where the edge is. */
type PostEnd = MapEnd & { readonly edge?: number };

/** A stretch of a row, or a part of one, with what ends it on each side. */
interface Post {
  readonly x: number;
  readonly span: Span;
  readonly by: readonly [PostEnd | undefined, PostEnd | undefined];
}

const spanOf = ({ ends: [lo, hi] }: MapPiece): Span => [lo.at, hi.at];
const spansOf = (row: MapRow): Span[] => row.pieces.map(spanOf);

/** The plot turned so that its rows stand side by side from the left (ChoiceMap.rowsOf). The shapes are
 *  made there, and `place` brings them back. */
interface Turned {
  readonly width: number;
  readonly height: number;
  /** The place of a row from the left. */
  readonly over: (row: number) => number;
  /** The place of a value of a row. */
  readonly at: (row: number, v: number) => Dot;
  /** The same two values as those of the map. */
  readonly pair: (row: number, v: number) => EdgeEnd['beyond'];
  readonly place: (turned: Dot) => Dot;
  /** The way to the higher values along a row, one pixel long on the plot. */
  readonly higher: Dot;
}

const turnedBy = (
  rowsOf: ChoiceMap['rowsOf'],
  across: PlotAxis,
  up: PlotAxis,
  width: number,
  height: number,
): Turned =>
  rowsOf === 'x'
    ? {
        width,
        height,
        over: across.at,
        at: (row, v) => ({ x: across.at(row), y: up.at(v) }),
        pair: (row, v) => ({ x: row, y: v }),
        place: (d) => d,
        higher: { x: 0, y: -1 },
      }
    : {
        width: height,
        height: width,
        over: (row) => height - up.at(row),
        at: (row, v) => ({ x: height - up.at(row), y: across.at(v) }),
        pair: (row, v) => ({ x: v, y: row }),
        place: ({ x, y }) => ({ x: y, y: height - x }),
        higher: { x: 1, y: 0 },
      };

/** The clear part as strips, each a stretch that goes on from one row to the next. Where a stretch goes
 *  on in several, or several in one, each part is a strip of its own between the two rows. */
function stripsOf(rows: readonly MapRow[]): Post[][] {
  const post = (row: MapRow, k: number, span: Span): Post => {
    const [lo, hi] = row.pieces[k].ends;
    return {
      x: row.at,
      span,
      by: [span[0] === lo.at ? lo : undefined, span[1] === hi.at ? hi : undefined],
    };
  };
  const out: Post[][] = [];
  // The strip that each stretch of the row before ends, by the index of the stretch.
  let open = new Map<number, Post[]>();
  rows.forEach((row, i) => {
    const last = rows[i - 1];
    const joins = last ? joined(spansOf(last), spansOf(row)) : [];
    const next = new Map<number, Post[]>();
    for (const j of joins) {
      const [p, q] = j.pieces;
      const alone = joins.every((o) => o === j || (o.pieces[0] !== p && o.pieces[1] !== q));
      let strip = alone ? open.get(p) : undefined;
      if (!strip) out.push((strip = [post(last, p, j.from)]));
      strip.push(post(row, q, j.to));
      if (alone) next.set(q, strip);
    }
    const after = rows[i + 1] ? joined(spansOf(row), spansOf(rows[i + 1])) : [];
    row.pieces.forEach((piece, k) => {
      if (!joins.some((j) => j.pieces[1] === k) && !after.some((j) => j.pieces[0] === k))
        out.push([post(row, k, spanOf(piece))]);
    });
    open = next;
  });
  return out;
}

/** How many straight pieces a curve has between two calculated values. */
const PIECES = 8;

/** A smooth curve through `dots`, whose x only grows. It is the curve that a table is read along, so it
 *  goes through each of them, and between two of them it never leaves the values they have. */
export function smooth(dots: Line): Line {
  if (dots.length < 3) return dots;
  const xs = dots.map((d) => d.x);
  const y = (i: number): number => dots[i]?.y ?? NaN;
  return dots.flatMap((d, i) =>
    i === dots.length - 1
      ? [d]
      : Array.from({ length: PIECES }, (_, k) => {
          const read = axisRead(xs, i, k / PIECES);
          return {
            x: d.x + read.width * read.t,
            y: curveAt(read, y(i - 1), d.y, y(i + 1), y(i + 2)),
          };
        }),
  );
}

/** A smooth curve through `dots`, which stand beside the curve through `edge`. How far they are from it is smooth
 *  too. So between two rows the curve stays on the side of the edge that it has there. */
function smoothBeside(dots: Line, edge: Line): Line {
  const apart = smooth(dots.map((d, i) => ({ x: d.x, y: d.y - edge[i].y })));
  return smooth(edge).map((d, i) => ({ x: d.x, y: d.y + apart[i].y }));
}

const half = (a: Dot, b: Dot): Dot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** One side of a strip: its line, and the edges on it. The line is smooth while one requirement sets
 *  it, and straight from the last value of one requirement to the first of the next. It is `straight`
 *  everywhere where its values are the lengths of a list. */
function sideOf(
  posts: readonly Post[],
  k: 0 | 1,
  { at, pair }: Turned,
  straight: boolean,
): { line: Line; edges: Edge[] } {
  const ends = posts.map(({ x, span, by }) => {
    const { by: limit, beyond, edge = span[k] } = by[k] ?? {};
    return {
      dot: at(x, span[k]),
      edge: at(x, edge),
      id: limit && (limit.id ?? ''),
      end:
        limit && beyond !== undefined
          ? { at: at(x, span[k]), by: limit, beyond: pair(x, beyond) }
          : undefined,
    };
  });
  const line: Dot[] = [];
  const edges: Edge[] = [];
  for (let i = 0; i < ends.length;) {
    let j = i;
    while (j + 1 < ends.length && ends[j + 1].id === ends[i].id) j++;
    const run = ends.slice(i, j + 1);
    const { id } = ends[i];
    const dots = run.map((e) => e.dot);
    const isStraight = id === undefined || straight;
    const curve = isStraight
      ? dots
      : smoothBeside(
          dots,
          run.map((e) => e.edge),
        );
    line.push(...curve);
    if (id !== undefined) {
      // Up to the middle of the way to the next requirement, or to the end of the range.
      const reach = (from: number, next: number): Dot[] => {
        const other = ends[next];
        if (!other) return [];
        return [other.id === undefined ? other.dot : half(ends[from].dot, other.dot)];
      };
      edges.push({
        id,
        line: [...reach(i, i - 1), ...curve, ...reach(j, j + 1)],
        ends: run.flatMap((e) => e.end ?? []),
      });
    }
    i = j + 1;
  }
  return { line, edges };
}

/** The shapes of a map. */
export interface MapShape {
  /** The clear part, as closed areas. */
  readonly clear: readonly Line[];
  readonly edges: readonly Edge[];
  /** What was not calculated, as closed areas. Empty once the map is finished. */
  readonly open: readonly Line[];
}

const box = (x0: number, y0: number, x1: number, y1: number): Line => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

/** The stretches of the rows as closed areas, with the edges on them. */
function areasOf(
  rows: readonly MapRow[],
  turned: Turned,
  straight: boolean,
): { areas: Line[]; edges: Edge[] } {
  const areas: Line[] = [];
  const edges: Edge[] = [];
  for (const strip of stripsOf(rows)) {
    const [low, high] = [sideOf(strip, 0, turned, straight), sideOf(strip, 1, turned, straight)];
    areas.push([...low.line, ...high.line.toReversed()]);
    edges.push(...low.edges, ...high.edges);
  }
  return { areas, edges };
}

export function mapShape(
  { rows, rowsLeft, rowsOf, x, y }: Pick<ChoiceMap, 'rows' | 'rowsLeft' | 'rowsOf' | 'x' | 'y'>,
  across: PlotAxis,
  up: PlotAxis,
  width: number,
  height: number,
): MapShape {
  const turned = turnedBy(rowsOf, across, up, width, height);
  const { at, place, pair } = turned;
  const [, along] = inRowOrder(rowsOf, [x.searched, y.searched]);
  const { areas: clear, edges } = areasOf(rows, turned, along?.lengths !== undefined);
  // Where a stretch does not go on in the next row, it ends at its last calculated value.
  for (const { at: row, pieces } of rows)
    for (const { ends, sides } of pieces)
      for (const side of sides)
        if (side?.by && side.beyond !== undefined)
          edges.push({
            id: side.by.id ?? '',
            line: ends.map((e) => at(row, e.at)),
            ends: [{ at: at(row, side.at), by: side.by, beyond: pair(side.beyond, side.at) }],
          });
  if (!rows.some((r) => r.pieces.length)) edges.push(...crossing(rows, turned));
  const placed = (line: Line): Line => line.map(place);
  return {
    clear: clear.map(placed),
    edges: edges.map((e) => ({
      ...e,
      line: placed(e.line),
      ends: e.ends.map((end) => ({ ...end, at: place(end.at) })),
    })),
    open: rowsLeft ? openParts(rows, turned).map(placed) : [],
  };
}

// -- how close a place beyond an edge is to passing --

/** The mark beyond the edges of a map. */
export interface MapFade {
  /** The areas where the largest miss is up to a part of its table error, the widest one first. Each is drawn over
   *  the ones before it and adds its opacity to theirs. */
  readonly steps: readonly { readonly areas: readonly Line[]; readonly opacity: number }[];
  /** How far the mark reaches from an edge at most [px]. */
  readonly reach: number;
}

/** How many steps the colour has, and its opacity at the edge. */
const FADE_STEPS = 32;
const FULL = 0.85;

/** Where the shares of a stretch are at most `most`, along the scale `to`. */
function withinShare(near: NearValues[number], most: number, { to, from }: Reads): Span[] {
  const cut = (a: NearValue, b: NearValue): number =>
    from(to(a.at) + ((to(b.at) - to(a.at)) * (most - a.share)) / (b.share - a.share));
  const own = near.flatMap((v, i): Span[] => {
    const next = near[i + 1];
    if (!next) return near.length === 1 && v.share <= most ? [[v.at, v.at]] : [];
    if (v.share > most && next.share > most) return [];
    return [[v.share > most ? cut(v, next) : v.at, next.share > most ? cut(v, next) : next.at]];
  });
  return merged(own);
}

/** Spans with those that touch as one, the lowest first. */
function merged(spans: readonly Span[]): Span[] {
  const out: [number, number][] = [];
  for (const [lo, hi] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

/** A row with its stretches as wide as the shares allow. An end keeps its requirement and the place of the edge, so
 *  its line follows the edge. */
function widened(row: MapRow, most: number, along: Reads): MapRow {
  const near = (row.near ?? []).flatMap((s) => withinShare(s, most, along));
  const pieces = merged([...spansOf(row), ...near]).map(([lo, hi]): MapPiece => {
    const own = row.pieces.filter(({ ends }) => ends[0].at >= lo && ends[1].at <= hi);
    const [low, high] = [own[0]?.ends[0], own[own.length - 1]?.ends[1]];
    const end = (of: MapEnd | undefined, at: number): PostEnd => ({ ...of, edge: of?.at, at });
    return {
      ends: [end(low, lo), end(high, hi)],
      sides: [undefined, undefined],
    };
  });
  return { at: row.at, pieces };
}

/** An area with its places in one order round, so that areas that overlap are drawn as one. */
function turnedOneWay(line: Line): Line {
  const twice = line.reduce((sum, a, i) => {
    const b = line[(i + 1) % line.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
  return twice < 0 ? line.toReversed() : line;
}

/** The fade beyond the edges of a map, or undefined where it has none. A map of two lengths has none, because only
 *  its crossings were simulated (storedMarks). */
export function mapFade(
  { rows, rowsOf, x, y }: Pick<ChoiceMap, 'rows' | 'rowsOf' | 'x' | 'y'>,
  across: PlotAxis,
  up: PlotAxis,
  width: number,
  height: number,
): MapFade | undefined {
  const turned = turnedBy(rowsOf, across, up, width, height);
  const [over, along] = inRowOrder(rowsOf, [x.searched, y.searched]);
  const isMarked = rows.some((r) => r.near || r.pieces.some((p) => p.sides.some((s) => s?.near)));
  if (!isMarked || !over || !along || along.lengths) return undefined;
  const [overScale, alongScale] = [over, along].map((a) => readsOn(a.scale));
  const { at, place } = turned;
  let reach = 0;
  const far = (a: Dot, b: Dot): void => {
    reach = Math.max(reach, Math.hypot(a.x - b.x, a.y - b.y));
  };
  /** The areas beside the first and the last row of a stretch, where it ends between two rows. */
  const beside = (most: number, wide: readonly MapRow[]): Line[] =>
    rows.flatMap(({ at: row, pieces }, i) =>
      pieces.flatMap((piece) =>
        piece.sides.flatMap((side, k) => {
          const spans = side?.near ? withinShare(side.near, most, overScale) : [];
          if (!spans.length) return [];
          const end = k ? spans[spans.length - 1][1] : spans[0][0];
          const [lo, hi] = spanOf(piece);
          const [low, high] = spansOf(wide[i]).find(([a, b]) => a <= lo && b >= hi) ?? [lo, hi];
          far(at(row, lo), at(end, lo));
          return [[at(row, low), at(end, lo), at(end, hi), at(row, high)]];
        }),
      ),
    );
  const areasUpTo = (most: number): Line[] => {
    const wide = rows.map((r) => widened(r, most, alongScale));
    rows.forEach((r, i) => {
      for (const span of spansOf(r))
        for (const [a, b] of spansOf(wide[i]))
          if (a <= span[0] && b >= span[1])
            [a, b].forEach((v, k) => far(at(r.at, span[k]), at(r.at, v)));
    });
    return [...areasOf(wide, turned, false).areas, ...beside(most, wide)].map((area) =>
      turnedOneWay(area.map(place)),
    );
  };
  let before = 0;
  const steps = Array.from({ length: FADE_STEPS }, (_, k) => {
    const most = GONE * (1 - (k + 0.5) / FADE_STEPS);
    const whole = FULL * strengthOf(most);
    const opacity = 1 - (1 - whole) / (1 - before);
    before = whole;
    return { areas: areasUpTo(most), opacity };
  });
  return { steps, reach };
}

/** The designs of a map that have only lengths of the tables. */
export interface StoredMarks {
  /** With two lengths: the crossings that pass. */
  readonly dots: readonly Dot[];
  /** With two lengths: the crossings that miss by less than the table error, with the strength of their marks. */
  readonly near: readonly { readonly at: Dot; readonly strength: number }[];
  /** With one length: what passes along each of its values. */
  readonly lines: readonly Line[];
}

/** Undefined where no choice of the map is a length. */
export function storedMarks(
  { rows, rowsOf, x, y }: Pick<ChoiceMap, 'rows' | 'rowsOf' | 'x' | 'y'>,
  across: PlotAxis,
  up: PlotAxis,
): StoredMarks | undefined {
  const [over, along] = inRowOrder(rowsOf, [x.searched?.lengths, y.searched?.lengths]);
  if (!over) return undefined;
  const at = (row: number, v: number): Dot => {
    const [a, b] = inRowOrder(rowsOf, [row, v]);
    return { x: across.at(a), y: up.at(b) };
  };
  const ofTable = rows.filter((r) => over.includes(r.at));
  const stored = ofTable.flatMap((r) => spansOf(r).map((span) => ({ row: r.at, span })));
  return along
    ? {
        dots: stored.flatMap(({ row, span: [lo, hi] }) =>
          along.filter((l) => l >= lo && l <= hi).map((l) => at(row, l)),
        ),
        near: ofTable.flatMap((r) =>
          (r.near ?? []).flat().map((v) => ({ at: at(r.at, v.at), strength: strengthOf(v.share) })),
        ),
        lines: [],
      }
    : { dots: [], near: [], lines: stored.map(({ row, span }) => span.map((v) => at(row, v))) };
}

/** Two requirements that leave no value between them, over the rows where they do: the last value that
 *  each one allows. */
function crossing(rows: readonly MapRow[], { at, pair, higher }: Turned): Edge[] {
  const lower = { x: -higher.x, y: -higher.y };

  const out: (Omit<Edge, 'line'> & { last: number; dots: Dot[]; ends: EdgeEnd[] })[] = [];
  rows.forEach(({ at: x, none }, i) => {
    if (none?.why !== 'conflict') return;
    for (const [by, value, fails] of [
      [none.near, none.near.from, lower],
      [none.far, none.far.to, higher],
    ] as const) {
      if (value === undefined) continue;
      const id = by.id ?? '';
      let run = out.find((r) => r.id === id && r.fails === fails && r.last === i - 1);
      if (!run) out.push((run = { id, fails, last: i, dots: [], ends: [] }));
      run.last = i;
      run.dots.push(at(x, value));
      run.ends.push({ at: at(x, value), by, beyond: pair(x, value) });
    }
  });
  return out.filter((r) => r.dots.length > 1).map((r) => ({ ...r, line: smooth(r.dots) }));
}

/** The parts of an unfinished map with no row: before the first one, after the last one, and between two
 *  rows where a stretch of one does not go on in the other, because more rows are calculated there. The
 *  clear part that does go on between them is not left out. */
function openParts(rows: readonly MapRow[], { over, width, height }: Turned): Line[] {
  if (!rows.length) return [box(0, 0, width, height)];
  const [first, last] = [over(rows[0].at), over(rows[rows.length - 1].at)];
  const out: Line[] = [];
  if (first > 0.5) out.push(box(0, 0, first, height));
  if (last < width - 0.5) out.push(box(last, 0, width, height));
  rows.slice(1).forEach((row, i) => {
    const [a, b] = [rows[i], row].map(spansOf);
    const joins = joined(a, b);
    const goesOn = [a, b].every((own, side) =>
      own.every((_, k) => joins.some((j) => j.pieces[side] === k)),
    );
    if (!goesOn) out.push(box(over(rows[i].at), 0, over(row.at), height));
  });
  return out;
}

export const pathOf = (line: Line, closed = false): string =>
  line.length
    ? `M${line.map((d) => `${d.x.toFixed(1)},${d.y.toFixed(1)}`).join('L')}${closed ? 'Z' : ''}`
    : '';

/** Whether a place is inside one of the areas. */
export const inside = (areas: readonly Line[], { x, y }: Dot): boolean =>
  areas.some((area) =>
    area.reduce((is, a, i) => {
      const b = area[(i + 1) % area.length];
      const crosses = a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
      return crosses ? !is : is;
    }, false),
  );

/** The place on a line that is nearest to `p`, and how far it is. */
export function nearest(line: Line, p: Dot): { readonly at: Dot; readonly away: number } {
  let best = { at: line[0], away: Infinity };
  for (let i = 0; i < line.length; i++) {
    const [a, b] = [line[i], line[i + 1] ?? line[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = dx * dx + dy * dy;
    const t = long ? Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / long, 0), 1) : 0;
    const at = { x: a.x + dx * t, y: a.y + dy * t };
    const away = Math.hypot(p.x - at.x, p.y - at.y);
    if (away < best.away) best = { at, away };
  }
  return best;
}

const lengthOf = (line: Line): number =>
  line.slice(1).reduce((sum, d, i) => sum + Math.hypot(d.x - line[i].x, d.y - line[i].y), 0);

/** The edges of one requirement, the longest one first. */
export interface EdgeGroup {
  readonly id: string;
  readonly edges: readonly Edge[];
  /** What fails beyond the longest part of its edges that has one checked point (Limit.at). */
  readonly by: Limit;
}

/** The edges by their requirement. `pointOf` names the checked point of a limit. */
export function edgeGroups(
  edges: readonly Edge[],
  pointOf: (l: Limit) => string,
): readonly EdgeGroup[] {
  return [...new Set(edges.map((e) => e.id))].flatMap((id): EdgeGroup[] => {
    const own = edges
      .filter((e) => e.id === id && e.ends.length)
      .sort((a, b) => lengthOf(b.line) - lengthOf(a.line));
    if (!own.length) return [];
    // Each piece of a line belongs to the calculated end that is nearest to it.
    const long = new Map<string, { by: Limit; length: number }>();
    for (const { line, ends } of own)
      line.forEach((d, i) => {
        const next = line[i + 1];
        if (!next && line.length > 1) return;
        const { by } = nearestEnd(ends, half(d, next ?? d));
        const point = pointOf(by);
        const sum = long.get(point) ?? { by, length: 0 };
        sum.length += next ? Math.hypot(next.x - d.x, next.y - d.y) : 0;
        long.set(point, sum);
      });
    const [{ by }] = [...long.values()].sort((a, b) => b.length - a.length);
    return [{ id, edges: own, by }];
  });
}

export const nearestEnd = (ends: readonly EdgeEnd[], p: Dot): EdgeEnd =>
  ends.reduce((a, b) =>
    Math.hypot(b.at.x - p.x, b.at.y - p.y) < Math.hypot(a.at.x - p.x, a.at.y - p.y) ? b : a,
  );

// -- the words on the plot --

/** The width and the height of a label, in each form it can take, the preferred one first. */
export type Sizes = readonly { readonly w: number; readonly h: number }[];

export interface Placed {
  /** The middle of the label. */
  readonly at: Dot;
  /** Which of its forms fits. */
  readonly form: number;
}

/** What a label must stay clear of. */
export interface Crowd {
  readonly width: number;
  readonly height: number;
  readonly clear: readonly Line[];
  /** The areas of the fade, which a label outside the clear part leaves free too. */
  readonly fade?: readonly Line[];
  readonly lines: readonly Line[];
  readonly boxes: readonly LabelBox[];
}

/** The clear ground around a label. */
const GROUND = 5;

const around = (at: Dot, { w, h }: { w: number; h: number }, pad = 0): LabelBox => ({
  x0: at.x - w / 2 - pad,
  x1: at.x + w / 2 + pad,
  y0: at.y - h / 2 - pad,
  y1: at.y + h / 2 + pad,
});
const meets = (a: LabelBox, b: LabelBox): boolean =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The box of a label, where nothing on the plot touches it. `within` says whether it stands in the
 *  clear part or outside it. */
function free(
  at: Dot,
  size: Sizes[number],
  { width, height, clear, fade = [], boxes }: Crowd,
  paths: readonly ReturnType<typeof drawnPath>[],
  within: boolean,
): LabelBox | undefined {
  const own = around(at, size);
  if (own.x0 < 2 || own.y0 < 2 || own.x1 > width - 2 || own.y1 > height - 2) return undefined;
  const ground = around(at, size, GROUND);
  if (boxes.some((b) => meets(ground, b)) || paths.some((p) => pathHitsBox(p, ground)))
    return undefined;
  // No line of an edge crosses the box, so its corners and its middle say where all of it is.
  const spots = [
    at,
    { x: own.x0, y: own.y0 },
    { x: own.x1, y: own.y0 },
    { x: own.x0, y: own.y1 },
    { x: own.x1, y: own.y1 },
  ];
  const taken = within ? clear : [...clear, ...fade];
  return spots.every((s) => inside(taken, s) === within) ? own : undefined;
}

const pathsOf = (lines: readonly Line[]) =>
  lines.map((l) => drawnPath((l.length > 1 ? l : [l[0], l[0]]).flatMap((d) => [d.x, d.y])));

/** Whether a place is nearer to another edge than to `own`, which every place past that edge is. */
const past = (to: Dot, own: Line, lines: readonly Line[]): boolean => {
  const { away } = nearest(own, to);
  return lines.some((l) => l !== own && nearest(l, to).away < away);
};

/** The parts of a line where its label is tried, the middle first, and how far from it. */
const PARTS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.1, 0.9];
const AWAY = [8, 14, 22, 32, 44, 60, 80];

/** The place `part` of the way along a line, with the direction across it. */
function along(line: Line, part: number): { at: Dot; across: Dot } | undefined {
  let left = lengthOf(line) * part;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    if (long > 0 && left <= long) {
      const t = left / long;
      return {
        at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
        across: { x: -(b.y - a.y) / long, y: (b.x - a.x) / long },
      };
    }
    left -= long;
  }
  return undefined;
}

/** Where the label of an edge stands: on the side where its requirement fails, near the middle of its
 *  line. Undefined where no form of it fits. */
export function besideEdge(
  { line, fails }: Pick<Edge, 'line' | 'fails'>,
  sizes: Sizes,
  crowd: Crowd,
): Placed | undefined {
  const paths = pathsOf(crowd.lines);
  const long = lengthOf(line);
  for (const [form, size] of sizes.entries()) {
    let best: (Placed & { cost: number }) | undefined;
    for (const part of PARTS) {
      const spot = along(line, part);
      if (!spot) continue;
      const { at, across } = spot;
      const reach = (Math.abs(across.x) * size.w + Math.abs(across.y) * size.h) / 2;
      for (const away of AWAY) {
        const cost = away + Math.abs(part - 0.5) * long * 0.4;
        if (best && cost >= best.cost) break;
        for (const side of [1, -1]) {
          const from = (far: number): Dot => ({
            x: at.x + across.x * far * side,
            y: at.y + across.y * far * side,
          });
          const place = from(reach + away);
          const passes = fails
            ? side * (across.x * fails.x + across.y * fails.y) <= 0
            : inside(crowd.clear, from(2));
          if (passes || past(place, line, crowd.lines)) continue;
          if (free(place, size, crowd, paths, false)) best = { at: place, form, cost };
        }
      }
    }
    if (best) return { at: best.at, form: best.form };
  }
  return undefined;
}

/** How many places across and up are tried for a label in the clear part. */
const TRIES = 28;

/** Where a label stands in the clear part: of the places where it fits, the one nearest their middle.
 *  Undefined where there is none. */
export function inClearPart(size: Sizes[number], crowd: Crowd): Dot | undefined {
  const paths = pathsOf(crowd.lines);
  const fits: Dot[] = [];
  for (let i = 1; i < TRIES; i++)
    for (let j = 1; j < TRIES; j++) {
      const at = { x: (crowd.width * i) / TRIES, y: (crowd.height * j) / TRIES };
      if (free(at, size, crowd, paths, true)) fits.push(at);
    }
  if (!fits.length) return undefined;
  const mean = (of: (d: Dot) => number): number =>
    fits.reduce((sum, d) => sum + of(d), 0) / fits.length;
  const middle = { x: mean((d) => d.x), y: mean((d) => d.y) };
  const from = (d: Dot): number => Math.hypot(d.x - middle.x, d.y - middle.y);
  return fits.reduce((a, b) => (from(b) < from(a) ? b : a));
}

// -- a result over the clear part --

/**
 * A result read between the designs of a map: along each row between its values, and from one row to
 * the next at the same part of the stretch, so that an edge keeps the values of its designs. `of` gives
 * the result of a pair. Undefined where the map holds none.
 */
export function readOver(
  { rows, rowsOf, pairs, x, y }: Pick<ChoiceMap, 'rows' | 'rowsOf' | 'pairs' | 'x' | 'y'>,
  of: (pair: ChoiceMap['pairs'][number]) => number | null | undefined,
): (x: number, y: number) => number | undefined {
  const [over, along] = inRowOrder(rowsOf, [x, y]).map(
    (a) => readsOn(a.searched?.scale ?? 'linear').to,
  );
  const lines = rows.map((row) => ({
    x: over(row.at),
    spans: spansOf(row).map(([lo, hi]): Span => [along(lo), along(hi)]),
    dots: pairs
      .flatMap((p) => {
        const passes = p.state === 'passes' || p.state === 'open';
        const [at, value] = inRowOrder(rowsOf, [p.x, p.y]);
        const v = at === row.at && passes ? of(p) : undefined;
        return typeof v === 'number' ? [{ x: along(value), y: v }] : [];
      })
      .sort((a, b) => a.x - b.x),
  }));
  const on = (dots: Line, v: number): number | undefined => {
    const k = dots.findIndex((d) => d.x >= v);
    if (k <= 0) return dots[k < 0 ? dots.length - 1 : 0]?.y;
    const [a, b] = [dots[k - 1], dots[k]];
    return a.y + ((b.y - a.y) * (v - a.x)) / (b.x - a.x);
  };
  const joins = lines.slice(1).map((l, i) => joined(lines[i].spans, l.spans));
  return (px, py) => {
    const [row, value] = inRowOrder(rowsOf, [px, py]);
    const [u, v] = [over(row), along(value)];
    const k = lines.findIndex((l) => l.x >= u);
    const [b, a] = [lines[Math.max(k, 0)], lines[Math.max(k - 1, 0)]];
    if (!a || !b || k < 0) return undefined;
    if (k === 0 || b.x === u) return on(b.dots, v);
    const t = (u - a.x) / (b.x - a.x);
    // The stretch here, of those that go from one row to the other: the one that is nearest.
    const [near] = joins[k - 1]
      .map((j) => {
        const [lo, hi] = [0, 1].map((e) => j.from[e] + (j.to[e] - j.from[e]) * t);
        return { j, lo, hi, off: Math.max(lo - v, v - hi, 0) };
      })
      .sort((p, q) => p.off - q.off);
    if (!near) return undefined;
    const part = near.hi > near.lo ? (v - near.lo) / (near.hi - near.lo) : 0.5;
    const [p, q] = [
      on(a.dots, near.j.from[0] + (near.j.from[1] - near.j.from[0]) * part),
      on(b.dots, near.j.to[0] + (near.j.to[1] - near.j.to[0]) * part),
    ];
    return p === undefined || q === undefined ? (p ?? q) : p + (q - p) * t;
  };
}

// -- the axes --

const TICKS: readonly (readonly number[])[] = [[1, 1.4, 2, 3, 5, 7], [1, 2, 5], [1, 3], [1]];

/** Round values from `lo` to `hi`, as many as stand at least `room` pixels apart: at round ratios where
 *  the axis is logarithmic, and at equal steps otherwise. `at` places a value. */
export function ticksOf(
  lo: number,
  hi: number,
  log: boolean,
  at: (v: number) => number,
  room: number,
): number[] {
  const slack = 1e-9;
  const between = (v: number): boolean =>
    v >= lo - Math.abs(lo) * slack && v <= hi + Math.abs(hi) * slack;
  const apart = (list: readonly number[]): boolean =>
    list.slice(1).every((v, i) => Math.abs(at(v) - at(list[i])) >= room);
  if (log) {
    const decades = Array.from(
      { length: Math.ceil(Math.log10(hi)) - Math.floor(Math.log10(lo)) + 1 },
      (_, i) => Math.floor(Math.log10(lo)) + i,
    );
    for (const digits of TICKS) {
      const list = decades
        .flatMap((d) => digits.map((v) => Number((v * 10 ** d).toPrecision(3))))
        .filter(between);
      if (list.length && apart(list)) return list;
    }
  }
  for (let k = Math.floor(Math.log10((hi - lo) / 20)); ; k++)
    for (const digit of [1, 2, 5]) {
      const step = digit * 10 ** k;
      const first = Math.ceil(lo / step - slack);
      const list = Array.from({ length: Math.floor(hi / step + slack) - first + 1 }, (_, i) =>
        Number(((first + i) * step).toPrecision(12)),
      );
      if (apart(list)) return list;
    }
}
