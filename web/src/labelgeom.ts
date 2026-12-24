// Geometry for setting chart labels clear of the lines drawn (canvas-pixel boxes and polylines),
// and for the shape of a plot and its ticks.

/** A box a label takes, in canvas pixels. */
export type LabelBox = { x0: number; x1: number; y0: number; y1: number };
/** A drawn line as x, y pairs, with the box that bounds it. */
export type DrawnPath = { ps: number[] } & LabelBox;

export function drawnPath(ps: number[]): DrawnPath {
  const b = { ps, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let k = 0; k + 1 < ps.length; k += 2) {
    b.x0 = Math.min(b.x0, ps[k]);
    b.x1 = Math.max(b.x1, ps[k]);
    b.y0 = Math.min(b.y0, ps[k + 1]);
    b.y1 = Math.max(b.y1, ps[k + 1]);
  }
  return b;
}

/** Whether two boxes share ground. */
export const boxesMeet = (a: LabelBox, b: LabelBox): boolean =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Whether a drawn line crosses or enters a box. */
export function pathHitsBox(p: DrawnPath, b: LabelBox): boolean {
  if (p.x1 < b.x0 || p.x0 > b.x1 || p.y1 < b.y0 || p.y0 > b.y1) return false;
  const ps = p.ps;
  for (let k = 0; k + 3 < ps.length; k += 2)
    if (segmentHitsBox(ps[k], ps[k + 1], ps[k + 2], ps[k + 3], b)) return true;
  return false;
}

/** Whether a segment crosses or enters a box (Liang–Barsky clipping). */
export function segmentHitsBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  b: { x0: number; x1: number; y0: number; y1: number },
): boolean {
  if (Math.max(x1, x2) < b.x0 || Math.min(x1, x2) > b.x1) return false;
  if (Math.max(y1, y2) < b.y0 || Math.min(y1, y2) > b.y1) return false;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, x1 - b.x0],
    [dx, b.x1 - x1],
    [-dy, y1 - b.y0],
    [dy, b.y1 - y1],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Lanes in the margin outside a plot's values for leaders from exits on its top or bottom edge to
 * its right side: for each exit, how far outside its edge its run lies, or none where that edge's
 * margin has no lane left. Lanes are `step` apart, the first `first` out (clear ground between the
 * edge, where a clipped line runs, and the nearest leader). Where an edge holds fewer lanes than
 * exits, those of higher `priority` take them (the further right first among equals); the others
 * get none. On each edge the
 * rightmost exit takes the lane nearest the plot and those to its left lie further out, so each
 * leader's run passes beyond the rises of those to its right and no two cross or share a run.
 */
export function edgeLanes(
  exits: readonly { x: number; up: boolean; priority?: number }[],
  room: { above: number; below: number },
  step: number,
  first = step,
): (number | null)[] {
  const out: (number | null)[] = exits.map(() => null);
  for (const up of [true, false]) {
    const fit = Math.max(0, Math.floor(((up ? room.above : room.below) - first) / step) + 1);
    const chosen = exits
      .map((e, k) => ({ ...e, k }))
      .filter((e) => e.up === up)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.x - a.x)
      .slice(0, fit)
      .sort((a, b) => b.x - a.x);
    chosen.forEach(({ k }, n) => {
      out[k] = first + n * step;
    });
  }
  return out;
}

/**
 * The leader that joins a label inside a plot to where its line leaves, as x, y pairs: from the
 * exit to the label's left end at `from`, or to its right end `x1` where it lies left of its
 * anchor (4 px right of the exit), level with its first row through `y`. None where the label
 * sits at its exit: within 2 px across of its anchor and 8 px of the exit's height.
 */
export function insideLeader(
  exit: { x: number; y: number },
  from: number,
  x1: number,
  y: number,
  dpr: number,
): number[] | null {
  const ax = exit.x + 4 * dpr;
  if (Math.abs(from - ax) <= 2 * dpr && Math.abs(y - exit.y) <= 8 * dpr) return null;
  return [exit.x, exit.y, from < ax ? x1 : from, y];
}

/** A spot a label takes inside a plot: its left end, its row from the edge, its first row's
 *  middle, and its box; canvas pixels. */
export type Spot = { from: number; row: number; y: number; box: LabelBox };

/**
 * The nearest clear spot for a label `w` wide and `lines` rows tall, anchored at `ax` on a plot's
 * top or bottom edge: along the edge's first row, a step of 6 px at a time either way, else a row
 * inward (a row costs as much as 40 px along it), down to half the plot's height. A spot is
 * clear where `blocked` says nothing is in its box (drawn lines, labels already placed, the words
 * of spans and marks), and whose leader from the line's exit (insideLeader) is no longer than
 * `maxLead`: inside the plot a leader is only a short diagonal, never a line across the data. The
 * anchor is 4 px right of the exit. None where no spot is clear. Canvas pixels; `gap` is a row's
 * height.
 */
export function nearestClearSpot(
  exit: { x: number; y: number },
  w: number,
  up: boolean,
  lines: number,
  plot: { left: number; right: number; top: number; bottom: number; gap: number; dpr: number },
  blocked: (b: LabelBox) => boolean,
  maxLead = Infinity,
): Spot | null {
  const { left, right, top, bottom, gap, dpr } = plot;
  const ax = exit.x + 4 * dpr;
  /** The length of the leader a label at `from` on the row through `y` is joined by, as drawn. */
  const lead = (from: number, y: number, x1: number): number => {
    const r = insideLeader(exit, from, x1, y, dpr);
    return r ? Math.hypot(r[2] - r[0], r[3] - r[1]) : 0;
  };
  const maxRow = Math.max(0, Math.floor((bottom - top) / 2 / gap) - 1);
  const step = 6 * dpr;
  const lo = left + 2 * dpr;
  const hi = right - 2 * dpr - w;
  if (hi < lo) return null;
  let best: Spot | null = null;
  let bestCost = Infinity;
  for (let row = 0; row <= maxRow && row * 40 < bestCost; row++) {
    const y = up ? top + gap / 2 + row * gap : bottom - gap / 2 - (row + lines - 1) * gap;
    // Rows step away from the exit: once a row lies further than a leader may reach, so do all
    // after it.
    if ((up ? y - exit.y : exit.y - y) > maxLead) break;
    const tried = new Set<number>();
    for (let d = 0; ; d++) {
      const froms = [ax + d * step, ax - d * step].map((f) => Math.min(hi, Math.max(lo, f)));
      const costs = froms.map((f) => Math.abs(f - ax) / dpr + row * 40);
      // Done once each side is tried or costs more than the best found.
      if (froms.every((f, k) => tried.has(f) || costs[k] >= bestCost)) break;
      for (let k = 0; k < 2; k++) {
        if (tried.has(froms[k]) || costs[k] >= bestCost) continue;
        tried.add(froms[k]);
        if (lead(froms[k], y, froms[k] + w) > maxLead) continue;
        const box = {
          x0: froms[k],
          x1: froms[k] + w,
          y0: y - gap / 2 + dpr,
          y1: y + (lines - 0.5) * gap - dpr,
        };
        if (blocked(box)) continue;
        best = { from: froms[k], row, y, box };
        bestCost = costs[k];
      }
    }
  }
  return best;
}

/** The gap between a name and the end of its own curve, and the least gap to any other line, in CSS px.
 *  A name that stands diagonally off its end is 4.2 px away, so its own curve is always the nearest. */
const OWN_GAP = 3;
const OTHER_GAP = 5;

/** A curve whose name wants a place: its two ends, the width of the name, and the line that it is among
 *  the drawn paths. `own` marks the curve that stands out from the others. Canvas pixels. */
export interface NamedCurve {
  line: number;
  width: number;
  own: boolean;
  left: { x: number; y: number };
  right: { x: number; y: number };
}

/**
 * Places for the names of a family of curves that look alike. A name touches one end of its curve, beside
 * it, above it or below it, and every other line is farther away, so the place alone tells which curve the
 * name belongs to. The names go to the side of the plot where more of them find such a place, and the rest
 * to the other side. A name with no such place is null. Where fewer than half of the other curves get
 * a name, the ends do not separate them, and none of those names is placed. `room` is where names can
 * stand, and `taken` is ground that is in use. Canvas pixels.
 */
export function namesAtEnds(
  curves: readonly NamedCurve[],
  ground: {
    paths: readonly (DrawnPath & { line?: number })[];
    taken: readonly LabelBox[];
    room: LabelBox;
    dpr: number;
  },
): ({ box: LabelBox; side: 'left' | 'right' } | null)[] {
  const { paths, room, dpr } = ground;
  const [gap, half] = [OWN_GAP * dpr, 5.5 * dpr];
  const grown = (b: LabelBox, by: number): LabelBox => ({
    x0: b.x0 - by,
    x1: b.x1 + by,
    y0: b.y0 - by,
    y1: b.y1 + by,
  });
  const distance = (b: LabelBox, p: { x: number; y: number }): number =>
    Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.y0 - p.y, 0, p.y - b.y1));
  /** The first clear box that touches the end of a curve on one side. */
  const boxAt = (
    c: NamedCurve,
    side: 'left' | 'right',
    taken: LabelBox[],
  ): LabelBox | undefined => {
    const { x, y } = c[side];
    const [away, along] = side === 'right' ? [x + gap, x - c.width] : [x - gap - c.width, x];
    const [above, below] = [y - gap - half, y + gap + half];
    const places: [number, number][] = [
      [away, y],
      [away, above],
      [away, below],
      [along, above],
      [along, below],
    ];
    return places
      .map(([x0, yc]) => ({ x0, x1: x0 + c.width, y0: yc - half, y1: yc + half }))
      .find((b) => {
        // The coloured name of the curve that stands out only has to be nearer to its own curve.
        const apart = c.own ? distance(b, c[side]) + dpr / 2 : OTHER_GAP * dpr;
        return (
          b.x0 >= room.x0 &&
          b.x1 <= room.x1 &&
          b.y0 >= room.y0 &&
          b.y1 <= room.y1 &&
          !taken.some((t) => boxesMeet(t, b)) &&
          !paths.some((p) => pathHitsBox(p, grown(b, p.line === c.line ? dpr : apart)))
        );
      });
  };
  // The curve that stands out is named first, because its name matters most.
  const order = curves.map((_, k) => k).sort((a, b) => +curves[b].own - +curves[a].own || a - b);
  const placeFrom = (
    sides: readonly ('left' | 'right')[],
  ): { at: ReturnType<typeof namesAtEnds>; first: number } => {
    const taken = [...ground.taken];
    const at: ReturnType<typeof namesAtEnds> = curves.map(() => null);
    let first = 0;
    for (const side of sides) {
      for (const k of order) {
        const box = at[k] ? undefined : boxAt(curves[k], side, taken);
        if (!box) continue;
        at[k] = { box, side };
        taken.push(box);
        if (side === sides[0]) first++;
      }
    }
    return { at, first };
  };
  const [right, left] = [placeFrom(['right', 'left']), placeFrom(['left', 'right'])];
  const { at } = left.first > right.first ? left : right;
  const others = curves.flatMap((c, k) => (c.own ? [] : [at[k]]));
  const separate = 2 * others.filter((a) => a).length >= others.length;
  return at.map((a, k) => (separate || curves[k].own ? a : null));
}

/**
 * The leader from a point inside a plot to a label on the row through `y` whose box runs from `x0`
 * to `x1`: to the nearest point of that row's middle line, as x, y pairs. None where the label
 * sits at the point, within 3 px of it.
 */
export function boxLeader(
  at: { x: number; y: number },
  x0: number,
  x1: number,
  y: number,
  dpr: number,
): number[] | null {
  const x = Math.min(x1, Math.max(x0, at.x));
  return Math.hypot(x - at.x, y - at.y) <= 3 * dpr ? null : [at.x, at.y, x, y];
}

/**
 * The nearest clear spot for a label `w` wide and `lines` rows tall to a point inside a plot, `at`:
 * on one of `rows` (each the middle of a first row), its left end stepped 6 px at a time either
 * way from `start`. A spot is clear where it lies inside the plot, `blocked` says nothing is in its
 * box, and its leader from the point (boxLeader) is no longer than `maxLead`: inside the plot a
 * leader is only a short diagonal, never a line across the data. The spot of the shortest leader,
 * with that leader; none where no spot is clear. Canvas pixels; `gap` is a row's height.
 */
export function spotNear(
  at: { x: number; y: number },
  w: number,
  start: number,
  rows: readonly number[],
  lines: number,
  plot: { left: number; right: number; top: number; bottom: number; gap: number; dpr: number },
  blocked: (b: LabelBox) => boolean,
  maxLead: number,
): (Spot & { lead: number[] | null }) | null {
  const { left, right, top, bottom, gap, dpr } = plot;
  const step = 6 * dpr;
  const lo = left + 2 * dpr;
  const hi = right - 2 * dpr - w;
  if (hi < lo) return null;
  let best: (Spot & { lead: number[] | null }) | null = null;
  let bestLen = Infinity;
  rows.forEach((y, row) => {
    const box0 = { y0: y - gap / 2 + dpr, y1: y + (lines - 0.5) * gap - dpr };
    if (box0.y0 < top || box0.y1 > bottom) return;
    const tried = new Set<number>();
    for (let d = 0; d * step <= maxLead + w; d++)
      for (const f of [start + d * step, start - d * step]) {
        const from = Math.min(hi, Math.max(lo, f));
        if (tried.has(from)) continue;
        tried.add(from);
        const lead = boxLeader(at, from, from + w, y, dpr);
        const len = lead ? Math.hypot(lead[2] - lead[0], lead[3] - lead[1]) : 0;
        if (len > maxLead || len >= bestLen) continue;
        const box = { x0: from, x1: from + w, ...box0 };
        if (blocked(box)) continue;
        best = { from, row, y, box, lead };
        bestLen = len;
      }
  });
  return best;
}

/**
 * The top padding for a chart whose margin above holds `leaders` leaders, in CSS px: 8 px of clear
 * ground over the top edge, 3 px a lane, and 3 px above the last, for at most `most` of them. It
 * only grows: the larger of what they need and `current`, and never below `base` (uPlot's own),
 * so a layout that the growth changes cannot shrink it back and set off another.
 */
export function marginPadding(
  leaders: number,
  current: number,
  base: number,
  most: number,
): number {
  const n = Math.min(most, leaders);
  const want = n ? 8 + 3 * (n - 1) + 3 : 0;
  return want > Math.max(base, current) ? want : current;
}

/**
 * The tick spacing a linear x axis asks of uPlot, in CSS px, for a plot `dim` wide whose widest
 * tick label is `label` wide: a fifth of the plot, between 20 and 50 px, widened to the label so
 * labels do not touch, and never past a quarter of the plot, however narrow. uPlot's round step is
 * at most twice the spacing asked, so at least two ticks remain.
 */
export function xTickSpace(dim: number, label: number): number {
  return Math.min(dim / 4, Math.max(20, Math.min(50, dim / 5), label));
}

/** Where a line's exit label went: to the gutter level with its end (`side`), inside the plot by
 *  its edge exit, or to the gutter from that exit. */
export type ExitFate = 'side' | 'inside' | 'gutter';

/**
 * What becomes of the label where a line comes into view through an edge, given where its exit
 * label went (none where the line has no exit label) and whether the entry has a clear spot
 * inside the plot. A line is named once in the chart, so an entry is named only where its line
 * has no other name: in place of an exit label that had to go to the gutter (`replace`), or where
 * there is none (`inside`), and only where it has room inside the plot. Else `drop`: the line is
 * named at its exit, at its end or inside the plot.
 */
export function entryFate(
  exit: ExitFate | undefined,
  entryHasRoom: boolean,
): 'inside' | 'replace' | 'drop' {
  if (!entryHasRoom || exit === 'inside' || exit === 'side') return 'drop';
  return exit === 'gutter' ? 'replace' : 'inside';
}

/** The clips a line makes, where it comes into view and where it leaves, said once: both where
 *  they differ, in the order the line makes them. */
export function joinClips(entry?: string, exit?: string): string | undefined {
  if (entry && exit && entry !== exit) return `${entry}, ${exit}`;
  return exit ?? entry;
}

/** A plot's height for its width, as a share of it held between bounds (CSS px). */
export function plotHeight(width: number, a: { ratio: number; min: number; max: number }): number {
  return Math.min(a.max, Math.max(a.min, width * a.ratio));
}

/**
 * The y ticks of a linear range with strips beyond it, for a plot `plotH` CSS px tall: both ends
 * of the range and round steps between them, at least 40 px apart; none in the strips.
 */
export function rangeSplits(range: readonly [number, number], plotH: number): number[] {
  const [lo, hi] = range;
  const most = Math.max(1, Math.floor(plotH / 40));
  const span = hi - lo;
  const e = 10 ** Math.floor(Math.log10(span / most));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((s) => span / s <= most) ?? span;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step)
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  if (out[0] !== lo) out.unshift(lo);
  if (out[out.length - 1] !== hi) out.push(hi);
  return out;
}
