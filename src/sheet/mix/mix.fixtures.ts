// Finished designs as the places of a search from targets, for the tests of its parts.

import { scaleQuantities, signedMirrorDemo } from '../../demo';
import { generateEkvDevice, type EkvOptions } from '../../demo/ekv';
import { storedAt } from '../../read/stored.fixtures';
import type { DeviceTable } from '../../types';
import type { Pass } from '../calculate';
import type { Ranges } from '../divide';
import type { LinedSheet } from '../lines';
import { finished, openedIn } from '../opensheet.fixtures';
import { DesignPlaces, rangesOf, type Opened, type Point } from './design';
import type { SaidAt } from '../unknowns';
import { asProof, placesOf, type Aim, type Aims, type Place, type Places } from './places';

const resolverOf = (n: DeviceTable, p: DeviceTable): Point['resolve'] =>
  Object.assign((name: string) => (name === 'p' ? p : n), {
    byPolarity: (q: 'n' | 'p') => [q],
    nameOf: (x: string) => x,
  });

/** The places of V_DS in the tables. Near 0 V they have fine steps, as the table of a process has them. */
const DRAINS = [0, 0.025, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8];

/** The realistic synthetic device. Its points are far apart, because a mix reads all of them. */
export const sweptAt = (drains = DRAINS, options: EkvOptions = {}): DeviceTable =>
  storedAt(
    generateEkvDevice({
      vgs: { min: 0, max: 1.8, step: 0.02 },
      vds: { min: 0, max: 1.8, step: 0.025 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
      drainCapacitances: true,
      ...options,
    }),
    'vds',
    drains,
  );

/** The devices at which each design has its own sizes, and the slow ones. */
export const table = sweptAt();
export const slow = scaleQuantities(table, { id: 0.8, gm: 0.85, gds: 0.8 });
export const TYPICAL: Point = { table, resolve: resolverOf(table, signedMirrorDemo(table)) };
export const SLOW: Point = { table: slow, resolve: resolverOf(slow, signedMirrorDemo(slow)) };

/** A finished design with its choices open. */
export interface OpenDesign {
  readonly pass: Pass;
  readonly places: Places;
  /** The ranges of its choices, and what the other values can be. */
  readonly ranges: Ranges;
  /** The values of the design itself. */
  readonly at: Float64Array;
}

/** A design of a sheet where each choice can be up to `span` times larger or smaller, at its design point and at other
 *  points. `aimsOf` changes what the design has to do. */
export function opened(
  doc: LinedSheet,
  span: number,
  others: readonly Point[] = [],
  aimsOf: (aims: Aims) => Aims = (aims) => aims,
): OpenDesign {
  const { pass } = finished(doc, TYPICAL.table, TYPICAL.resolve, {});
  return openedAt(doc, pass, span, others, aimsOf);
}

function openedAt(
  doc: LinedSheet,
  pass: Pass,
  span: number,
  others: readonly Point[],
  aimsOf: (aims: Aims) => Aims,
): OpenDesign {
  const choices: Opened = new Map(
    [...openedIn(pass.of.circuit)].map(([id, [low, high]]) => {
      const middle = Math.sqrt(low * high);
      return [id, [middle / span, middle * span]];
    }),
  );
  const design = new DesignPlaces(doc, pass, choices);
  const made = design.first();
  if ('why' in made) throw new Error(made.why);
  const first = { ...made, ...aimsOf(made) };
  const all: Place[] = [first];
  const at = [...first.conditions.placeOf(pass.of.numbersIn(pass))!];
  for (const point of others) {
    const place = design.at(point, first);
    if ('why' in place) throw new Error(place.why);
    all.push({ ...place, ...aimsOf(place) });
    const there = design.passAt(point)!;
    at.push(...place.conditions.placeOf(there.of.numbersIn(there))!);
  }
  const places = placesOf(all, design.small);
  const { values } = places.problem;
  const own = rangesOf(first, choices);
  const [low, high] = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
    Float64Array.from(of),
  );
  low.set(own.low);
  high.set(own.high);
  return { pass, places, ranges: { low, high }, at: Float64Array.from(at) };
}

/** The values of one place among those of all places. */
export const atPlace = ({ starts }: Places, place: number, at: Float64Array): Float64Array =>
  at.slice(starts[place], starts[place + 1]);

/** The same design where each target asks for what the design reaches. Limits and regions that it misses are left out. So
 *  the design meets everything. */
export function asReached(of: OpenDesign): OpenDesign {
  const { places, at } = of;
  const all = places.all.map((place, i): Place => {
    const read = place.conditions.expressionsAt(atPlace(places, i, at));
    const numberOf = (side: SaidAt): number => {
      const found = read(side);
      if ('why' in found) throw new Error(found.why);
      return (found.value[0] + found.value[1]) / 2;
    };
    const isMet = ({ left, op, right }: Aim): boolean =>
      (op === '>=' ? 1 : -1) * (numberOf(left) - numberOf(right)) >= 0;
    return {
      ...place,
      targets: place.targets.map((aim) => ({
        ...aim,
        right: { expr: String(numberOf(aim.left)), at: aim.right.at, binds: {} },
      })),
      limits: place.limits.filter(isMet),
      regions: place.regions.filter(isMet),
    };
  });
  return { ...of, places: placesOf(all, places.small) };
}

/** A design that meets everything, where its proof reads other tables than those of the design. */
export function proofWith(
  doc: LinedSheet,
  span: number,
  tableOf: (table: DeviceTable) => DeviceTable,
): OpenDesign {
  const { pass } = finished(doc, TYPICAL.table, TYPICAL.resolve, {});
  const as = (aims: Aims): Aims => aims;
  const design = asReached(openedAt(doc, pass, span, [], as));
  const others = new Map<DeviceTable, DeviceTable>();
  for (const level of pass.of.circuit.levels.values()) {
    const { table } = level;
    if (!table) continue;
    if (!others.has(table)) others.set(table, tableOf(table));
    Object.assign(level, { table: others.get(table) });
  }
  const { places, ranges } = openedAt(doc, pass, span, [], as);
  const all = design.places.all.map((place, i): Place => ({
    ...place,
    conditions: places.all[i].conditions,
  }));
  const whole = { places: placesOf(all, design.places.small), ranges };
  return { ...design, ...asProof(whole) };
}
