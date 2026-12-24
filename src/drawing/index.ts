// A circuit drawn from its connections: the place of each part, the lines of each node, and the dots,
// ports, rails and names, on one grid. The same circuit always gives the same drawing. Pure; zero DOM.

import type { FlatCircuit } from '../sheet/flat';
import { circuitToDraw, isTransistor } from './circuit';
import { keepPlaces, type Kept } from './keep';
import { layoutsOf, mirrored, type Layout } from './place';
import { route, type Routed } from './route';
import type { PlacedPart } from './symbols';

export type { Kept, KeptPlace, KeptPort } from './keep';

export interface Drawing extends Routed {
  readonly parts: readonly PlacedPart[];
  /** The left and the upper edge. Both are 0 unless a part lies beyond. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** The parts that name too few nodes to be drawn. */
  readonly undrawn: readonly string[];
}

/** How many orders of the columns get their lines found: at first those with the lowest estimates, and then
 *  in each round the best neighbours of the best one. */
const TRIES = { first: 16, near: 8 } as const;
/** How many times the lines of the best one are found again, each with the others in place. */
const AGAIN = 3;
/** What a crossing costs. The parts stand where few lines cross. Once they have their places, a line
 *  may cross others rather than give way to a name, because a jump shows that they do not join. */
const CROSSING = { places: 12, lines: 6 } as const;

/**
 * Draw a circuit. `kept` gives the places that the designer has set. Every other part stands where it
 * would stand without them, or at the nearest free place to it, and every other port finds its place.
 */
export function drawCircuit(flat: FlatCircuit, kept: Kept = {}): Drawing {
  const circuit = circuitToDraw(flat);
  const { supplies, grounds, ports, undrawn } = circuit;
  const byName = new Set(
    circuit.columns.flatMap((c) => (c.bias ? c.parts.flatMap((p) => [p.upper, p.lower]) : [])),
  );
  const nodes = { supplies, grounds, ports, byName };

  const layouts = layoutsOf(circuit);
  const [first, ...others] = layouts.best(TRIES.first);
  let best = first;
  let least = Infinity;
  /** Find the lines of a layout, and keep it where it costs less than the best one. */
  const offer = (l: Layout): boolean => {
    const under = least - l.cost;
    const r = route({ ...l, ...nodes, crossing: CROSSING.places, again: 0, under });
    if (!r || l.cost + r.cost >= least) return false;
    best = l;
    least = l.cost + r.cost;
    return true;
  };
  for (const l of [first, ...others]) offer(l);
  for (let better = true; better;) better = layouts.near(best, TRIES.near).filter(offer).length > 0;
  // A gate on its other side can make room for the next one to turn as well, so each has up to two tries.
  const gates = best.parts.map((q) => q.part).filter(isTransistor);
  for (let i = 0, still = 0; still < gates.length && i < 2 * gates.length; i++)
    still = offer(mirrored(circuit, best, gates[i % gates.length])) ? 0 : still + 1;

  const placed = keepPlaces(best, kept);
  const keptPorts = kept.ports;
  const last = { crossing: CROSSING.lines, again: AGAIN, under: Infinity, keptPorts };
  return { ...placed, ...(route({ ...placed, ...nodes, ...last }) as Routed), undrawn };
}
