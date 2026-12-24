// A circuit drawn from its connections: the place of each part, the lines of each node, and the dots,
// ports, rails and names, on one grid. The same circuit always gives the same drawing. Pure; zero DOM.

import type { FlatCircuit } from '../sheet/flat';
import { circuitToDraw, isTransistor } from './circuit';
import { keepPlaces, type Kept } from './keep';
import { layouts, mirrored, type Layout } from './place';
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

/** How many orders of the columns get their lines found. */
const TRIES = 24;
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

  const [first, ...others] = layouts(circuit, TRIES);
  let best = first;
  let least = Infinity;
  const offer = (l: Layout): void => {
    const under = least - l.cost;
    const r = route({ ...l, ...nodes, crossing: CROSSING.places, again: 0, under });
    if (!r || l.cost + r.cost >= least) return;
    best = l;
    least = l.cost + r.cost;
  };
  for (const l of [first, ...others]) offer(l);
  for (const { part } of best.parts) if (isTransistor(part)) offer(mirrored(circuit, best, part));

  const placed = keepPlaces(best, kept);
  const keptPorts = kept.ports;
  const last = { crossing: CROSSING.lines, again: AGAIN, under: Infinity, keptPorts };
  return { ...placed, ...(route({ ...placed, ...nodes, ...last }) as Routed), undrawn };
}
