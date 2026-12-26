// A circuit drawn from its connections: the place of each part, the lines of each node, and the dots,
// ports, rails and names, on one grid. The same list of parts always gives the same drawing. Pure; zero DOM.

import type { Price } from './board';
import { circuitToDraw, type DrawnPart } from './circuit';
import { keepPlaces, type Kept, type Placed } from './keep';
import { sum } from './order';
import { isTransistor, type Box, type Circuit } from './parts';
import { layoutsOf, type Layout } from './place';
import { route, type Routed } from './route';

export { circuitToDraw, railsIn, sidesOf, type Column, type DrawnPart } from './circuit';
export type { Kept, KeptPlace, KeptPort } from './keep';
export { halvesOf, type Halves } from './halves';
export { grouped } from './grouped';
export {
  isMirror,
  isSameRatio,
  matchesOf,
  shareTail,
  type Match,
  type PlacedTransistor,
} from './matched';
export { GROUND, currentInto, idleResistors, isSupply } from './parts';
export type { Bipolar, Box, Circuit, Component, Part, Side, Terminal, Transistor } from './parts';
export { SHAPES, transformOf, type Shape } from './shapes';
export { svgOf } from './svg';
export type { BoxShape, PlacedPart } from './symbols';

/** How a circuit is drawn, where designers have different habits. */
export interface Style {
  /** The matched transistors on the two sides of a differential pair stand around its axis, also in an
   *  amplifier with one output. On unless it is `false`. */
  readonly symmetry?: boolean;
  /** One straight line joins the gates of a node in one row, through the symbols between them. On unless it is
   *  `false`. */
  readonly gateLines?: boolean;
  /** A small arc takes a line over each line that it crosses and does not join. Off unless it is `true`, because
   *  a dot marks each connection. */
  readonly lineJumps?: boolean;
}

export interface Drawing extends Routed {
  /** As the circuit has them. */
  readonly rooms?: Circuit['rooms'];
  /** As it was asked for. */
  readonly style?: Style;
  /** The left and the upper edge. Both are 0 unless a part lies beyond, or more ports stand at one edge than
   *  the rows of parts have room for. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How many orders of the columns get their lines found: at first those with the lowest estimates, and then
 *  in each round the best neighbours of the best one. */
const TRIES = { first: 16, near: 8 } as const;
/** How many points of the grid the search for the best places may cover, each layout with all of its own.
 *  Only a circuit with more than about 50 transistors comes to it. The turns are tried on finished drawings,
 *  which take longer, so a circuit with about 25 transistors comes to theirs. */
const EFFORT = { orders: 8e5, sides: 4e5, turns: 5e4 } as const;
/** How many times the lines of the best one are found again, each with the others in place. */
const AGAIN = 3;
/** How many times the gaps can grow for the names in them. */
const WIDER = 3;
/** What a line pays for what a reader sees less well. The order of the columns is chosen before the sides of
 *  the gates, so it pays nothing for a gate that can still turn. The parts stand where few lines cross. Once
 *  they have their places, a line crosses others rather than a name, because two lines that cross are still
 *  easy to read. Only then is it known which ends stay loose, so a line pays only then for passing right after
 *  one. */
const PRICE = {
  order: { crossing: 12, name: 6, loose: 0, behind: 0 },
  sides: { crossing: 12, name: 6, loose: 0, behind: 20 },
  lines: { crossing: 6, name: 24, loose: 48, behind: 20 },
} as const;
/** What each name in place of a line costs on top, where a pair can turn. A turn that only hides a line
 *  behind a name saves its length and its crossings, but the reader then looks for the node in two places. */
const TURNED_NAME = 16;

/**
 * Draw a circuit. `kept` gives the places that the designer has set. Every other part stands where it
 * would stand without them, or at the nearest free place to it, and every other port finds its place.
 */
export function drawCircuit(circuit: Circuit, kept: Kept = {}, style?: Style): Drawing {
  const { symmetry = true, gateLines = true } = style ?? {};
  const toDraw = circuitToDraw(circuit);
  const { supplies, grounds, ports } = toDraw;
  const byName = new Set(
    toDraw.columns.flatMap((c) => (c.bias ? c.parts.flatMap((p) => [p.upper, p.lower]) : [])),
  );
  const { rooms } = circuit;
  const nodes = { supplies, grounds, ports, byName, rooms, gateLines };

  const layouts = layoutsOf(toDraw, symmetry);
  const [first, ...others] = layouts.best(TRIES.first);
  let best = first;
  let least = Infinity;
  let effort = 0;
  /** Find the lines of a layout, and keep it where it costs less than the best one. */
  const offer = (l: Layout, price: Price): boolean => {
    effort += l.width * l.height;
    const under = least - l.cost;
    const r = route({ ...l, ...nodes, price, again: 0, under });
    if (!r || l.cost + r.cost >= least) return false;
    best = l;
    least = l.cost + r.cost;
    return true;
  };
  offer(first, PRICE.order);
  for (const l of others) if (effort < EFFORT.orders) offer(l, PRICE.order);
  for (let better = true; better && effort < EFFORT.orders;)
    better = layouts.near(best, TRIES.near).filter((l) => offer(l, PRICE.order)).length > 0;
  /** A gate on its other side can make room for the next one to turn as well, so each has up to two tries. */
  const tryEach = (count: number, most: number, isBetter: (i: number) => boolean): void => {
    effort = 0;
    for (let i = 0, still = 0; still < count && i < 2 * count && effort < most; i++)
      still = isBetter(i % count) ? 0 : still + 1;
  };
  const { mirrored, turned } = layouts;
  least = Infinity;
  offer(best, PRICE.sides);
  tryEach(mirrored.length, EFFORT.sides, (i) => offer(mirrored[i](best), PRICE.sides));

  const finish = (l: Placed, price: Price, keptPorts?: Kept['ports']): Routed =>
    route({ ...l, ...nodes, price, again: AGAIN, under: Infinity, keptPorts })!;
  // Which nodes show a name is known only now, so a gap grows where one has too little room.
  // A line can keep its distance to a part, and a wider gap then gives the name no more room.
  const missing = (r: Routed): number => sum(r.tight.map((t) => t.by));
  const withRoom = (l: Layout, price: Price): { places: Layout; found: Routed } => {
    let wider = l;
    let found = finish(l, price);
    let roomy = { places: l, found };
    let short = missing(found);
    for (let i = 0; found.tight.length && i < WIDER; i++) {
      wider = layouts.wider(wider, found.tight);
      found = finish(wider, price);
      if (missing(found) >= short) continue;
      roomy = { places: wider, found };
      short = missing(found);
    }
    return roomy;
  };
  // The two gates of a differential pair turn together, so that they stay mirror images. The side search
  // turns one gate at a time, so it does not find this. The finished drawing with the lower cost stays.
  const finished = (l: Layout): { best: Layout; places: Layout; cost: number } => {
    // The first lines cross a name rather than another line, so they show which gaps are narrow. The lines
    // that the drawing gets run elsewhere, and can come to another name.
    const { places, found } = withRoom(withRoom(l, PRICE.sides).places, PRICE.lines);
    return { best: l, places, cost: places.cost + found.cost + TURNED_NAME * found.names.length };
  };
  let chosen = finished(best);
  tryEach(turned.length, EFFORT.turns, (i) => {
    const other = turned[i](chosen.best);
    if (!other) return false;
    effort += other.width * other.height;
    const then = finished(other);
    if (then.cost >= chosen.cost) return false;
    chosen = then;
    return true;
  });
  const placed = keepPlaces(chosen.places, kept);
  const lines = finish(placed, PRICE.lines, kept.ports);
  return { ...placed, ...lines, ...(rooms ? { rooms } : {}), ...(style ? { style } : {}) };
}

/** Each transistor with the node that is drawn above it. */
const waysOf = (parts: readonly (DrawnPart | Box)[]): string =>
  JSON.stringify(
    parts
      .flatMap((p) => ('upper' in p && isTransistor(p) ? [[p.name, p.upper]] : []))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * Draw a circuit again after its parts changed, for example when the type of a transistor is known now.
 * Every part and port stays where `before` has it, so a reader finds it again. Where current now passes a
 * transistor the other way, the old places no longer suit the circuit, and the drawing is a new one.
 */
export function drawAgain(circuit: Circuit, before: Drawing): Drawing {
  const { columns, bridges } = circuitToDraw(circuit);
  const now = [...columns.flatMap((c) => c.parts), ...bridges.flat()];
  if (waysOf(now) !== waysOf(before.parts.map((p) => p.part)))
    return drawCircuit(circuit, {}, before.style);
  const kept = {
    parts: new Map(before.parts.map(({ part, x, y, side }) => [part.name, { x, y, side }])),
    ports: new Map(before.ports.map(({ node, side, y }) => [node, { side, y }])),
  };
  return drawCircuit(circuit, kept, before.style);
}
