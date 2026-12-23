// A circuit drawn from its connections: the place of each part, the lines of each node, and the dots,
// ports, rails and names, on one grid. The same circuit always gives the same drawing. Pure; zero DOM.

import type { FlatCircuit } from '../sheet/flat';
import { circuitToDraw, isTransistor } from './circuit';
import { keepPlaces, type KeptPlace, type Placed } from './keep';
import { layouts, mirrored, type Layout } from './place';
import { route, type Routed } from './route';
import type { PlacedPart } from './symbols';

export type { KeptPlace } from './keep';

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
 * Draw a circuit. `kept` gives the places that the designer has set, by the name of the part. Every
 * other part stands where it would stand without them, or at the nearest free place to it.
 */
export function drawCircuit(
  flat: FlatCircuit,
  kept: ReadonlyMap<string, KeptPlace> = new Map(),
): Drawing {
  const circuit = circuitToDraw(flat);
  const { supplies, grounds, ports, undrawn } = circuit;
  const byName = new Set(
    circuit.columns.flatMap((c) => (c.bias ? c.parts.flatMap((p) => [p.upper, p.lower]) : [])),
  );
  const lines = (l: Placed, crossing: number, again: number, under: number): Routed | undefined =>
    route({ ...l, supplies, grounds, ports, byName, crossing, again, under });

  const [first, ...others] = layouts(circuit, TRIES);
  let best = first;
  let least = Infinity;
  const offer = (l: Layout): void => {
    const r = lines(l, CROSSING.places, 0, least - l.cost);
    if (!r || l.cost + r.cost >= least) return;
    best = l;
    least = l.cost + r.cost;
  };
  for (const l of [first, ...others]) offer(l);
  for (const { part } of best.parts) if (isTransistor(part)) offer(mirrored(circuit, best, part));

  const placed: Placed = kept.size ? keepPlaces(best, kept) : best;
  const found = lines(placed, CROSSING.lines, AGAIN, Infinity) as Routed;
  return { ...placed, ...found, undrawn };
}
