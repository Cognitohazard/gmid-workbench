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
 * Lanes for leaders from exits on a plot's top or bottom edge to its right side: for each exit, the
 * nearest height at least 3 px inside the plot where a drop from the exit and a run to the right
 * side keep 2 px clear of every box (labels, and the leaders already routed), or none where no
 * height is clear. On each edge the rightmost exit takes the outermost lane and those to its left
 * nest inside it, so no drop crosses another leader's run. The boxes taken by each leader are
 * added to `boxes`. Canvas pixels; `dpr` is the device pixel ratio.
 */
export function edgeLanes(
  exits: readonly { x: number; y: number; up: boolean }[],
  boxes: LabelBox[],
  plot: { top: number; bottom: number; right: number; dpr: number },
): (number | null)[] {
  const { top, bottom, right, dpr } = plot;
  const pad = 2 * dpr;
  const clear = (b: LabelBox): boolean =>
    !boxes.some(
      (o) => b.x0 < o.x1 + pad && o.x0 - pad < b.x1 && b.y0 < o.y1 + pad && o.y0 - pad < b.y1,
    );
  const out: (number | null)[] = exits.map(() => null);
  const order = exits.map((_, k) => k).sort((a, b) => exits[b].x - exits[a].x);
  for (const k of order) {
    const { x, y, up } = exits[k];
    for (let off = 3 * dpr; off < bottom - top; off += dpr) {
      const ly = up ? top + off : bottom - off;
      const drop = { x0: x, x1: x, y0: Math.min(y, ly), y1: Math.max(y, ly) };
      const run = { x0: x, x1: right, y0: ly, y1: ly };
      if (!clear(drop) || !clear(run)) continue;
      boxes.push(drop, { ...run, y0: ly - dpr, y1: ly + dpr });
      out[k] = ly;
      break;
    }
  }
  return out;
}
