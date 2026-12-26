// Places on the grid: which ones are free, the edges of a drawing, and the places that the designer has
// set. Pure; zero DOM.

import type { Edge } from './board';
import { REACH, areaOf, extentOf, meets, nameBox, terminalsOf, type PlacedPart } from './symbols';

/** The room beside the outer columns for the ports, and over the first and under the last row. */
export const MARGIN = 8;
export const EDGE = 6;

/** Placed parts, and the edges of their drawing. */
export interface Placed {
  readonly parts: readonly PlacedPart[];
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How far apart two ports on one edge stand. */
export const PORT_GAP = 2;
/** The room over and under a port, for its name and for the rail. */
const PORT_ROOM = 2;

/** The parts with the edges around them, and with room for a port at each of `rows`. The drawing is at
 *  least as large as `least`. */
export function framed(
  parts: readonly PlacedPart[],
  least: Omit<Placed, 'parts'>,
  rows: readonly number[],
): Placed {
  // The line of a gate at the lower side of a part leaves over the rail.
  const over = (p: PlacedPart): number =>
    extentOf(p)[1] + (p.turned ? ('gate' in p.part ? 2 : 0) : EDGE - REACH);
  /** How far to each side there is room for the lines around a part, and for its name. */
  const beside = (p: PlacedPart): readonly [number, number] => {
    const [out, { x1, x2 }] = [extentOf(p)[0] + MARGIN - REACH, nameBox(p)];
    return [Math.min(p.x - out, Math.floor(x1)), Math.max(p.x + out, Math.ceil(x2))];
  };
  const left = Math.min(least.left, ...parts.map((p) => beside(p)[0]));
  const top = Math.min(
    least.top,
    ...parts.map((p) => p.y - over(p)),
    ...rows.map((y) => y - PORT_ROOM),
  );
  const bottom = Math.max(
    least.top + least.height - 1,
    ...parts.map((p) => p.y + over(p)),
    ...rows.map((y) => y + PORT_ROOM),
  );
  return {
    parts,
    left,
    top,
    width: Math.max(least.left + least.width, ...parts.map((p) => beside(p)[1] + 1)) - left,
    height: bottom + 1 - top,
  };
}

/** A place that the designer has set. Without a side, the gate stays on the side that it has. */
export interface KeptPlace {
  readonly x: number;
  readonly y: number;
  readonly side?: 1 | -1;
}

/** The place that the designer has set for a port: an edge, and the row where the port stands there. */
export interface KeptPort {
  readonly side: Edge;
  readonly y: number;
}

/** The places that the designer has set, in whole steps of the grid: those of the parts and those of
 *  the ports, each by its name. A part and a port can have the same name. */
export interface Kept {
  readonly parts?: ReadonlyMap<string, KeptPlace>;
  readonly ports?: ReadonlyMap<string, KeptPort>;
}

/** The room between a part that moves out of the way and the parts around it. */
const ROOM = 2;

/** How far apart the middles of two parts are that touch, side by side and under one another. */
const roomOf = (a: PlacedPart, b: PlacedPart): [number, number] => {
  const [[aw, ah], [bw, bh]] = [extentOf(a), extentOf(b)];
  return [aw + bw, ah + bh];
};

/** Whether two parts stand on each other, or terminals of two nodes meet. */
function clash(a: PlacedPart, b: PlacedPart): boolean {
  const [dx, dy] = [Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
  const [w, h] = roomOf(a, b);
  if (dx > w || dy > h) return false;
  if (dx < w && dy < h) return true;
  // Side by side or under one another, two parts in series share a terminal.
  const ends = terminalsOf(b);
  return (
    (dx > 0 && dy > 0) ||
    terminalsOf(a).some((t) => ends.some((u) => u.x === t.x && u.y === t.y && u.node !== t.node))
  );
}

/** The layout with the kept places. A part without one moves only where a kept place needs its room. A
 *  part that is set down on another one goes to the nearest free place. */
export function keepPlaces(l: Placed, { parts: kept, ports }: Kept): Placed {
  let set: PlacedPart[] = [];
  const moved: PlacedPart[] = [];
  const rest: PlacedPart[] = [];
  for (const p of l.parts) {
    const own = kept?.get(p.part.name);
    const at = own && { ...p, x: own.x, y: own.y, side: own.side ?? p.side };
    if (!at) rest.push(p);
    else (set.some((q) => clash(at, q)) ? moved : set).push(at);
  }
  set = apart(set, moved);
  // Where most of the places are kept, the drawing as a whole may have moved, and a new part follows.
  const middle = (xs: number[]): number => xs.sort((a, b) => a - b)[xs.length >> 1];
  const auto = new Map(l.parts.map((p) => [p.part, p]));
  const shift = (axis: 'x' | 'y'): number =>
    middle([...rest.map(() => 0), ...set.map((p) => p[axis] - auto.get(p.part)![axis])]);
  const [sx, sy] = [shift('x'), shift('y')];
  const all = apart(
    set,
    rest.map((p) => ({ ...p, x: p.x + sx, y: p.y + sy })),
  );
  return framed(
    all,
    l,
    [...(ports?.values() ?? [])].map((p) => p.y),
  );
}

/** The parts `set`, and `more` beside them: each at its place, or at the nearest free one to it. */
export function apart(set: readonly PlacedPart[], more: readonly PlacedPart[]): PlacedPart[] {
  const all = [...set];
  for (const p of more) all.push(all.some((q) => clash(p, q)) ? nearestFree(p, all) : p);
  return all;
}

/** The place nearest to `p` that has room on all sides, and where no name stands on a part or on another
 *  name. */
function nearestFree(p: PlacedPart, others: readonly PlacedPart[]): PlacedPart {
  for (let far = 1; ; far++)
    for (let dx = -far; dx <= far; dx++)
      for (const dy of new Set([far - Math.abs(dx), Math.abs(dx) - far])) {
        const at = { ...p, x: p.x + dx, y: p.y + dy };
        const free = (q: PlacedPart): boolean => {
          const [w, h] = roomOf(p, q);
          if (Math.abs(q.x - at.x) < w + ROOM && Math.abs(q.y - at.y) < h + ROOM) return false;
          return !meets(areaOf(at), areaOf(q));
        };
        if (others.every(free)) return at;
      }
}
