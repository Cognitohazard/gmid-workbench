// A circuit drawn from its connections: the place of each part, the lines of each node, and the dots,
// ports, rails and names, on one grid. The same list of parts always gives the same drawing. Pure; zero DOM.

import { circuitToDraw, isTransistor, type DrawnPart } from './circuit';
import { keepPlaces, type Kept, type Placed } from './keep';
import type { Box, Circuit } from './parts';
import { layoutsOf, type Layout } from './place';
import { route, type Routed } from './route';
import type { PlacedPart } from './symbols';

export { circuitToDraw, sidesOf, type Column, type DrawnPart } from './circuit';
export type { Kept, KeptPlace, KeptPort } from './keep';
export { grouped, isMirror, isPair, matchesOf, type Match, type PlacedTransistor } from './matched';
export { GROUND, currentInto, idleResistors, isSupply } from './parts';
export type { Bipolar, Box, Circuit, Component, Part, Side, Terminal, Transistor } from './parts';
export { SHAPES, transformOf, type Shape } from './shapes';
export { svgOf } from './svg';
export type { BoxShape, PlacedPart } from './symbols';

export interface Drawing extends Routed {
  readonly parts: readonly PlacedPart[];
  /** As the circuit has them. */
  readonly rooms?: Circuit['rooms'];
  /** The left and the upper edge. Both are 0 unless a part lies beyond. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How many orders of the columns get their lines found: at first those with the lowest estimates, and then
 *  in each round the best neighbours of the best one. */
const TRIES = { first: 16, near: 8 } as const;
/** How many points of the grid the search for the best places may cover, each layout with all of its own.
 *  Only a circuit with more than about 50 transistors comes to it. */
const EFFORT = { orders: 8e5, sides: 4e5 } as const;
/** How many times the lines of the best one are found again, each with the others in place. */
const AGAIN = 3;
/** How many times the gaps can grow for the names in them. */
const WIDER = 3;
/** What a crossing costs. The parts stand where few lines cross. Once they have their places, a line
 *  may cross others rather than give way to a name, because a jump shows that they do not join. */
const CROSSING = { places: 12, lines: 6 } as const;

/**
 * Draw a circuit. `kept` gives the places that the designer has set. Every other part stands where it
 * would stand without them, or at the nearest free place to it, and every other port finds its place.
 */
export function drawCircuit(circuit: Circuit, kept: Kept = {}): Drawing {
  const toDraw = circuitToDraw(circuit);
  const { supplies, grounds, ports } = toDraw;
  const byName = new Set(
    toDraw.columns.flatMap((c) => (c.bias ? c.parts.flatMap((p) => [p.upper, p.lower]) : [])),
  );
  const { rooms } = circuit;
  const nodes = { supplies, grounds, ports, byName, rooms };

  const layouts = layoutsOf(toDraw);
  const [first, ...others] = layouts.best(TRIES.first);
  let best = first;
  let least = Infinity;
  let effort = 0;
  /** Find the lines of a layout, and keep it where it costs less than the best one. */
  const offer = (l: Layout): boolean => {
    effort += l.width * l.height;
    const under = least - l.cost;
    const r = route({ ...l, ...nodes, crossing: CROSSING.places, again: 0, under });
    if (!r || l.cost + r.cost >= least) return false;
    best = l;
    least = l.cost + r.cost;
    return true;
  };
  offer(first);
  for (const l of others) if (effort < EFFORT.orders) offer(l);
  for (let better = true; better && effort < EFFORT.orders;)
    better = layouts.near(best, TRIES.near).filter(offer).length > 0;
  // A gate on its other side can make room for the next one to turn as well, so each has up to two tries.
  const { mirrored } = layouts;
  effort = 0;
  for (
    let i = 0, still = 0;
    still < mirrored.length && i < 2 * mirrored.length && effort < EFFORT.sides;
    i++
  )
    still = offer(mirrored[i % mirrored.length](best)) ? 0 : still + 1;

  const finish = (l: Placed, keptPorts?: Kept['ports']): Routed =>
    route({ ...l, ...nodes, crossing: CROSSING.lines, again: AGAIN, under: Infinity, keptPorts })!;
  // Which nodes show a name is known only now, so a gap grows where one has too little room.
  let lines = finish(best);
  for (let i = 0; lines.tight.length && i < WIDER; i++) {
    best = layouts.wider(best, lines.tight);
    lines = finish(best);
  }
  const placed = keepPlaces(best, kept);
  if (kept.parts || kept.ports) lines = finish(placed, kept.ports);
  return { ...placed, ...lines, ...(rooms ? { rooms } : {}) };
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
  if (waysOf(now) !== waysOf(before.parts.map((p) => p.part))) return drawCircuit(circuit);
  return drawCircuit(circuit, {
    parts: new Map(before.parts.map(({ part, x, y, side }) => [part.name, { x, y, side }])),
    ports: new Map(before.ports.map(({ node, side, y }) => [node, { side, y }])),
  });
}
