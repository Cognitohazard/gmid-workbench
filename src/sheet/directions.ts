// Which way the current of each transistor flows, as far as the circuit shows it. A MOSFET conducts both ways,
// from the higher one of its drain and source to the lower one, however the sheet draws it. A proof can only
// use a direction that is known. Pure; zero DOM.
//
// A transistor with one end at the highest supply conducts away from it, if its other end can't rise above that
// supply. The same holds at ground. Kirchhoff's current law then gives the direction of the next current, and
// this shows where more of the nodes can be. The two steps repeat. The current can also be zero. What the sheet
// types for the transistors comes after that, so a typed current that contradicts the circuit doesn't hide what
// the circuit shows.

import { typedBounds, type Bounds, type Direction, type Directions } from './bounds';
import { currentsAt, type DirectionOf } from './balances';
import { CURRENT_ROUNDING } from './checks';
import { asStated, type Circuit } from './circuit';
import { componentId } from './currents';
import { flatCircuit, type FlatElement } from './flat';
import { flowsEitherWay, type LinedSheet } from './lines';
import { relationsIn } from './relations';
import { freeNodesWithSources } from './sources';
import { GROUND } from './types';
import { nodeId } from './voltages';

/** What the typed values of a sheet and its circuit say of its values. */
export interface SheetBounds extends Bounds {
  /** Which way the current of a transistor flows, where that is known. */
  readonly directionOf: DirectionOf;
  /** Each current whose direction is known, by its unknown. */
  readonly directions: Directions;
  /** Each transistor whose current is known to flow against its line, by its path, with the nodes that the
   *  current flows between. The line of a switch that is off says no direction. */
  readonly exchanged: ReadonlyMap<string, readonly [from: string, to: string]>;
  /** The nodes that the current of a transistor flows between, as its line draws it. */
  readonly drawnBetween: (path: string) => readonly [from: string, to: string] | undefined;
}

const KNOWN = new WeakMap<LinedSheet, Map<string, SheetBounds>>();

/** The bounds of the values of a sheet. `flows` says which way some currents flow. An example is the current of a source
 *  where the tables give it. */
export function boundsOf(sheet: LinedSheet, flows: Directions = new Map()): SheetBounds {
  const known = KNOWN.get(sheet) ?? new Map<string, SheetBounds>();
  KNOWN.set(sheet, known);
  const key = [...flows].join();
  let bounds = known.get(key);
  if (!bounds) known.set(key, (bounds = made(sheet, flows)));
  return bounds;
}

/** The bounds of the values of a circuit, as its file states them, without the searches (boundsOf). */
export const boundsIn = ({ top }: Circuit, flows?: Directions): SheetBounds =>
  boundsOf(asStated(top.at as LinedSheet), flows);

function made(sheet: LinedSheet, flows: Directions): SheetBounds {
  const all = relationsIn(sheet);
  const flat = flatCircuit(all.tree.levels.values());
  /** The nodes that each current flows from and to, where it flows as it is drawn. */
  const places = new Map<string, (readonly [from: string, to: string])[]>();
  for (const [w, currents] of currentsAt(flat))
    for (const c of currents) {
      if (c.into > 0 || ('element' in c && c.element.element.kind !== 'R')) continue;
      const id = 'device' in c ? currentOf(c.device.at.path) : componentId(c.element);
      const to = 'device' in c ? c.device.on[c.end === 'd' ? 's' : 'd'] : c.element.to;
      places.set(id, [...(places.get(id) ?? []), [w, to]]);
    }
  const directions = new Map<string, Direction>(flows);
  const directionOf: DirectionOf = (path) => directions.get(currentOf(path));
  const learned = (id: string, isForward: boolean, isBackward: boolean): boolean => {
    if (isForward === isBackward) return false;
    directions.set(id, isForward ? 1 : -1);
    return true;
  };

  /** Adds each direction that the bounds of the currents give, and says whether there is one. A bound that is smaller
   *  than the rounding, but not zero, can have either sign. It gives no direction, because a very small current also
   *  flows from the higher node to the lower one. */
  const learnFromCurrents = ({ of }: Bounds, rounding: number): boolean => {
    const isAtLeastZero = (x: number): boolean => x === 0 || x > rounding;
    return [...places.keys()]
      .filter((id) => !directions.has(id))
      .map((id) => {
        const [least, most] = of(id);
        return learned(id, isAtLeastZero(least), isAtLeastZero(-most));
      })
      .includes(true);
  };

  /** The same for the voltages of the nodes. */
  const learnFromVoltages = ({ of }: Bounds): boolean => {
    const numberOf = (id: string): number | undefined => {
      const [least, most] = of(id);
      return least === most ? least : undefined;
    };
    const voltageOf = (w: string): number | undefined => (w === GROUND ? 0 : numberOf(nodeId(w)));
    // Only the sign of the current of a source is read.
    const sourceOf = (e: FlatElement): number | undefined =>
      numberOf(componentId(e)) ?? directions.get(componentId(e));
    const freeFrom = freeNodesWithSources(flat, sourceOf, voltageOf, directionOf);
    const known = new Set([GROUND, ...all.nodes.keys()].flatMap((w) => voltageOf(w) ?? []));
    const isKept = (wire: string, side: 'below' | 'above', limit: number): boolean =>
      !freeFrom(wire, side, (w) => {
        const v = voltageOf(w);
        return v === undefined ? undefined : side === 'above' ? v <= limit : v >= limit;
      });
    /** Whether one node can't be below the other. */
    const isHigher = (high: string, low: string): boolean =>
      [...known].some((v) => isKept(high, 'below', v) && isKept(low, 'above', v));
    return [...places]
      .filter(([id]) => !directions.has(id))
      .map(([id, at]) =>
        learned(
          id,
          at.some(([from, to]) => isHigher(from, to)),
          at.some(([from, to]) => isHigher(to, from)),
        ),
      )
      .includes(true);
  };

  let rounding = 0;
  const boundsNow = (isWiring: boolean): Bounds => {
    const bounds = typedBounds(all, {
      ...{ rounding, directions },
      without: isWiring ? ['transistors', 'required'] : [],
    });
    const ends = [...places.keys()].flatMap(bounds.of).filter(Number.isFinite);
    rounding = Math.max(rounding, ...ends.map((x) => CURRENT_ROUNDING * Math.abs(x)));
    return bounds;
  };
  /** The last bounds, where the rounding that they rest on is the last one too. */
  let bounds: Bounds | undefined;
  for (const isWiring of [true, false])
    for (let isNew = true; isNew;) {
      const before = rounding;
      const now = boundsNow(isWiring);
      bounds = rounding === before ? now : undefined;
      isNew = learnFromCurrents(now, rounding);
      if (!isNew) isNew = learnFromVoltages(now);
    }
  const drawnBetween: SheetBounds['drawnBetween'] = (path) => places.get(currentOf(path))?.[0];
  const exchanged = new Map(
    flat.devices.flatMap(({ at: { path }, line }) => {
      const [from, to] = (!flowsEitherWay(line) && drawnBetween(path)) || [];
      const isKnown = from !== undefined && to !== undefined && directionOf(path) === -1;
      return isKnown ? [[path, [to, from] as const] as const] : [];
    }),
  );
  return { ...(bounds ?? boundsNow(false)), directionOf, directions, exchanged, drawnBetween };
}

/** The unknown that stands for the current of a transistor. */
const currentOf = (path: string): string => `d:${path}id`;
