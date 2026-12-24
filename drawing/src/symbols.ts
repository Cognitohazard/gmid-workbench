// The size of a drawn part on the grid: where its terminals, its body and its name are. Pure; zero DOM.

import type { DrawnPart } from './circuit';

/** How far the terminals of a part stand from its middle. */
export const REACH = 2;
/** The width of a letter of a name. */
export const LETTER = 0.75;

/** Where a part stands: its middle, on the grid. */
export interface Place {
  readonly x: number;
  readonly y: number;
  /** The side of the gate: 1 is the right side. */
  readonly side: 1 | -1;
  /** Set for a part that lies down: 1 where its upper terminal is on the left, -1 on the right. */
  readonly turned?: 1 | -1;
}
export interface PlacedPart extends Place {
  readonly part: DrawnPart;
}

/** A terminal of a placed part. */
export interface Pin {
  readonly node: string;
  readonly x: number;
  readonly y: number;
  readonly gate: boolean;
  /** The way out of the part, where it is to the right (1) or to the left (-1). */
  readonly out: 1 | -1 | 0;
}

export function terminalsOf({ part, x, y, side, turned }: PlacedPart): Pin[] {
  const [dx, dy] = turned ? [REACH * turned, 0] : [0, REACH];
  const pins: Pin[] = [
    { node: part.upper, x: x - dx, y: y - dy, gate: false, out: turned ? (-turned as 1 | -1) : 0 },
    { node: part.lower, x: x + dx, y: y + dy, gate: false, out: turned ?? 0 },
  ];
  if (part.gate !== undefined)
    pins.push({ node: part.gate, x: x + REACH * side, y, gate: true, out: side });
  return pins;
}

/** The points that no line may use: the body of a part, and both sides of the drain and the source, so
 *  that a line reaches these from straight above or below. A part that lies down has its name over it,
 *  where a line from its terminals would pass, so the name is closed too. */
export function bodyOf(p: PlacedPart): [number, number][] {
  const { x, y, turned } = p;
  const out: [number, number][] = [];
  for (let along = 1 - REACH; along < REACH; along++)
    for (let over = -1; over <= 1; over++)
      out.push(turned ? [x + along, y + over] : [x + over, y + along]);
  const { x1, x2, y1 } = nameBox(p);
  if (turned) for (let i = Math.ceil(x1); i <= x2; i++) out.push([i, y1]);
  else for (const j of [-REACH, REACH]) out.push([x - 1, y + j], [x + 1, y + j]);
  return out;
}

/** Where the name of a part stands: away from the gate of a transistor, over a part that lies down,
 *  and on the right of any other. There is room for a second line of text under it. */
export function nameBox({ part, x, y, side, turned }: PlacedPart): {
  readonly x1: number;
  readonly x2: number;
  readonly y1: number;
  readonly y2: number;
} {
  const long = part.name.length * LETTER;
  if (turned) return { x1: x - long / 2, x2: x + long / 2, y1: y - 2, y2: y - 2 };
  const [y1, y2] = [y - 1, y + 1];
  if (part.gate === undefined) return { x1: x + 2, x2: x + 2 + long, y1, y2 };
  return side === 1
    ? { x1: x - 1 - long, x2: x - 1, y1, y2 }
    : { x1: x + 1, x2: x + 1 + long, y1, y2 };
}
