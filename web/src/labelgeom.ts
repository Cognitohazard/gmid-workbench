// Geometry for setting chart labels clear of the lines drawn: canvas-pixel boxes and polylines.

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
