// The size of a drawn part on the grid: where its terminals, its body and its name are. Pure; zero DOM.

import type { DrawnPart } from './circuit';
import type { Box, Side } from './parts';
import { roomFor, widthOf } from './text';

/** How far the terminals of a part stand from its middle. */
export const REACH = 2;

/** Where a part stands: its middle, on the grid. */
export interface Place {
  readonly x: number;
  readonly y: number;
  /** The side of the gate: 1 is the right side. */
  readonly side: 1 | -1;
  /** Set for a part that lies down: 1 where its upper terminal is on the left, -1 on the right. The gate of a
   *  transistor that lies down is at the lower side. */
  readonly turned?: 1 | -1;
  /** Set for a transistor where the line of its gate runs through the symbol. Its name then stands over that
   *  line, and any other text under it. */
  readonly through?: true;
}
/** A part at its place. A box has a shape: its size and the places of its terminals. */
export type PlacedPart = Place &
  (
    | { readonly part: DrawnPart; readonly shape?: undefined }
    | { readonly part: DrawnPart | Box; readonly shape: BoxShape }
  );

/** A terminal of a box, by its place from the middle of the box. */
export interface BoxPin {
  readonly name: string;
  readonly node: string;
  readonly side: Side;
  readonly x: number;
  readonly y: number;
}
export interface BoxShape {
  /** Half the width and half the height. The terminals stand one step outside. */
  readonly w: number;
  readonly h: number;
  readonly pins: readonly BoxPin[];
}

/** The least half height of a box. It has room for its name, a second line, and the name of a terminal over
 *  and under these. */
export const BOX = 3;

/** A box with its terminals at the given sides, and at least the half height `least`. The terminals at one
 *  side stand in the order of `rank`. */
export function boxShape(
  { name, text = '', terminals }: Box,
  sides: readonly Side[],
  least = BOX,
  rank: (terminal: number) => number = (i) => i,
): BoxShape {
  const at = (side: Side): number[] =>
    terminals.flatMap((_, i) => (sides[i] === side ? [i] : [])).sort((a, b) => rank(a) - rank(b));
  const long = (is: readonly number[]): number =>
    Math.max(0, ...is.map((i) => widthOf(terminals[i].name, 'small')));
  const [left, right, top, bottom] = (['left', 'right', 'top', 'bottom'] as const).map(at);
  /** How far apart the terminals of an upper or lower side stand. Their names have room inside, and the
   *  names of their nodes outside, where each can stand at a rail. An even number of terminals has its
   *  middle between two, so the distance is even too. */
  const pitch = (is: readonly number[]): number => {
    const nodes = is.map((i) => widthOf(terminals[i].node, 'node'));
    const room = Math.max(2, Math.ceil(Math.max(long(is), ...nodes)) + 1);
    return room + (is.length % 2 ? 0 : room % 2);
  };
  const row = (is: readonly number[]): number => (is.length - 1) * pitch(is) + long(is);
  const own = Math.max(widthOf(name, 'name'), widthOf(text, 'small'));
  const middle = Math.max(own, row(top), row(bottom)) / 2;
  const beside = Math.max(long(left), long(right));
  const w = Math.max(BOX, Math.ceil(middle + beside + (beside ? 1 : 0.5)));
  const h = Math.max(least, left.length, right.length);
  const place = (i: number): { x: number; y: number } => {
    const side = sides[i];
    const own = at(side);
    const step = own.indexOf(i) - (own.length - 1) / 2;
    if (side === 'left' || side === 'right')
      return { x: side === 'left' ? -w - 1 : w + 1, y: 2 * step };
    return { x: step * pitch(own), y: side === 'top' ? -h - 1 : h + 1 };
  };
  return {
    w,
    h,
    pins: terminals.map((t, i) => ({ name: t.name, node: t.node, side: sides[i], ...place(i) })),
  };
}

/** The shape of a box that stands in a column or lies between two, with its first terminal at the upper
 *  end or at the lower one. */
export function shapeBetween(p: DrawnPart, turned?: 1 | -1): BoxShape | undefined {
  if (!p.box) return undefined;
  const ends: readonly [Side, Side] = turned
    ? turned === 1
      ? ['left', 'right']
      : ['right', 'left']
    : ['top', 'bottom'];
  return boxShape(p.box, p.first === p.upper ? ends : [ends[1], ends[0]]);
}

/** How far a part reaches from its middle, its terminals included: to the sides, and up and down. */
export const extentOf = ({ shape }: PlacedPart): readonly [number, number] =>
  shape ? [shape.w + 1, shape.h + 1] : [REACH, REACH];

/** A terminal of a placed part. */
export interface Pin {
  readonly node: string;
  readonly x: number;
  readonly y: number;
  /** Whether it points to the side, as a gate does. No line goes from there straight to a rail. */
  readonly level: boolean;
  /** The way out of the part, where it is to the right (1) or to the left (-1). */
  readonly out: 1 | -1 | 0;
}

const OUT = { left: -1, right: 1, top: 0, bottom: 0 } as const;

export function terminalsOf({ part, x, y, side, turned, shape }: PlacedPart): Pin[] {
  if (shape)
    return shape.pins.map((p) => {
      const out = OUT[p.side];
      return { node: p.node, x: x + p.x, y: y + p.y, level: out !== 0 && !turned, out };
    });
  const { upper, lower, gate } = part;
  const [dx, dy] = turned ? [REACH * turned, 0] : [0, REACH];
  const pins: Pin[] = [
    { node: upper, x: x - dx, y: y - dy, level: false, out: turned ? (-turned as 1 | -1) : 0 },
    { node: lower, x: x + dx, y: y + dy, level: false, out: turned ?? 0 },
  ];
  if (gate !== undefined && turned)
    pins.push({ node: gate, x, y: y + REACH, level: false, out: 0 });
  else if (gate !== undefined)
    pins.push({ node: gate, x: x + REACH * side, y, level: true, out: side });
  return pins;
}

/** The point right after a terminal, straight on from its part. */
export const after = (p: PlacedPart, t: Pin): readonly [number, number] =>
  t.out ? [t.x + t.out, t.y] : [t.x, t.y + Math.sign(t.y - p.y)];

/** The points that no line may use: the body of a part, and both sides of each terminal that points up or
 *  down, so that a line reaches it from straight above or below. A part that lies down has its name over
 *  it, where a line from its terminals would pass, so the name is closed too. */
export function bodyOf(p: PlacedPart): [number, number][] {
  const { x, y, turned, shape } = p;
  const out: [number, number][] = [];
  const beside = (px: number, py: number): void => void out.push([px - 1, py], [px + 1, py]);
  if (shape) {
    const { w, h, pins } = shape;
    for (let j = -h; j <= h; j++) for (let i = -w; i <= w; i++) out.push([x + i, y + j]);
    for (const q of pins) if (!OUT[q.side]) beside(x + q.x, y + q.y);
    return out;
  }
  for (let along = 1 - REACH; along < REACH; along++)
    for (let over = -1; over <= 1; over++)
      out.push(turned ? [x + along, y + over] : [x + over, y + along]);
  const { x1, x2, y1 } = nameBox(p);
  if (turned) {
    for (let i = Math.ceil(x1); i <= x2; i++) out.push([i, y1]);
    if (p.part.gate !== undefined) beside(x, y + REACH);
  } else for (const j of [-REACH, REACH]) beside(x, y + j);
  return out;
}

/** Whether the symbol of a MOS transistor joins its body to its drain or its source. */
export const isTied = ({ kind, body, upper, lower }: DrawnPart): boolean =>
  body !== undefined && /^(n|p|mos)$/.test(kind) && (body === upper || body === lower);

/** The text under the name of a transistor: the node of its body or its substrate, where the drawing has to
 *  say it and the symbol does not. */
export function bodyText(p: DrawnPart): string | undefined {
  if (p.body === undefined || isTied(p)) return undefined;
  return `${/^(n|p|mos)$/.test(p.kind) ? 'b' : 's'}: ${p.body}`;
}

/** How far a value stands from the name before it, on one line. */
export const SPACE = 0.5;
/** How long the name of a node is, with room for a value of some letters after it. */
export const nodeLong = (node: string, letters = 0): number =>
  widthOf(node, 'node') + (letters && SPACE + roomFor(letters));
/** How long the texts of a part that lies down are, one after the other. */
export const lyingLong = (p: DrawnPart): number => {
  const long = textsOf(p, true).map((line) => line.long);
  return long.reduce((a, b) => a + SPACE + b);
};

/** A line of text at a part. A value without a text is the room for it. */
interface TextLine {
  readonly as: 'name' | 'small' | 'value';
  readonly text?: string;
  readonly long: number;
}
/** A name of some words stands on two lines, so that it takes less room between two columns. */
function inTwo(name: string): string[] {
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index);
  if (!spaces.length) return [name];
  const middle = (name.length - 1) / 2;
  const at = spaces.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
  return [name.slice(0, at), name.slice(at + 1)];
}
/** The texts of a part: its name, its body or its model, and its value. They stand under one another, or on
 *  one line at a part that lies down. */
export function textsOf(p: DrawnPart, isOneLine = false): TextLine[] {
  const small = bodyText(p);
  const name = p.label ?? p.name;
  return [
    ...(isOneLine ? [name] : inTwo(name)).map(
      (text) => ({ as: 'name', text, long: widthOf(text, 'name') }) as const,
    ),
    ...(small === undefined
      ? []
      : [{ as: 'small', text: small, long: widthOf(small, 'small') } as const]),
    ...(p.room ? [{ as: 'value', text: p.value, long: p.room } as const] : []),
  ];
}

export interface Area {
  readonly x1: number;
  readonly x2: number;
  readonly y1: number;
  readonly y2: number;
}
/** Whether two areas share more than an edge. */
export const meets = (a: Area, b: Area): boolean =>
  a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** Where the lines of text of a part stand: away from the gate of a transistor, over a part that lies down, inside
 *  a box, and on the right of any other. There is always room for a second line under the name. */
export function nameBox({ part, x, y, side, turned, through, shape }: PlacedPart): Area {
  if (shape) {
    const half = widthOf(part.name, 'name') / 2;
    return { x1: x - half, x2: x + half, y1: y - 1, y2: y + 1 };
  }
  if (turned) {
    const half = lyingLong(part) / 2;
    return { x1: x - half, x2: x + half, y1: y - 2, y2: y - 2 };
  }
  const lines = textsOf(part);
  const long = Math.max(...lines.map((line) => line.long));
  const high = Math.max(1, lines.length - 1);
  const [y1, y2] = [y - (through ? 1 : high), y + high];
  if (part.gate === undefined) return { x1: x + 2, x2: x + 2 + long, y1, y2 };
  return side === 1
    ? { x1: x - 1 - long, x2: x - 1, y1, y2 }
    : { x1: x + 1, x2: x + 1 + long, y1, y2 };
}

/** A part with its terminals and its name. */
export function areaOf(p: PlacedPart): Area {
  const [w, h] = extentOf(p);
  const name = nameBox(p);
  return {
    x1: Math.min(p.x - w, name.x1),
    x2: Math.max(p.x + w, name.x2),
    y1: Math.min(p.y - h, name.y1 - (p.turned ? 1 : 0)),
    y2: Math.max(p.y + h, name.y2),
  };
}
