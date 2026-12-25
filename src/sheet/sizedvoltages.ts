// The searched voltages of a sheet that follow from known sizes. Each one is the voltage of a node around
// which every transistor has a known width and length. They are found together, as the operating points of
// that circuit (operatingpoints.ts), and not one after another.
//
// What a search finds besides a voltage, such as a current or a resistance, stays out, and so does each
// voltage that waits for such a value. Pure; zero DOM.

import type { Circuit } from './circuit';
import { circuitOfVoltages, type FromNode } from './driven';
import type { Range } from './currentspan';
import {
  openVoltages,
  type CircuitPart,
  type OpenVoltages,
  type OperatingPoints,
  type PointVoltage,
} from './operatingpoints';
import { solvedReadBy } from './structure';

/** The operating points of a sheet with the searched voltages that they give. */
export interface SizedVoltages extends Pick<OperatingPoints, 'isAll'> {
  /** For each operating point, the value of each of these voltages, by its path. */
  readonly points: readonly ReadonlyMap<string, PointVoltage>[];
}

/** The operating point of a sheet that has exactly one. Undefined too where not every range was tried, because
 *  there can be others. */
export const onlyPoint = (
  found: SizedVoltages | undefined,
): ReadonlyMap<string, PointVoltage> | undefined =>
  found?.isAll && found.points.length === 1 ? found.points[0] : undefined;

/** Every operating point as far as the searched values `among` need it, or undefined where none of them is a
 *  voltage that follows from known sizes. With `isBeyond`, they are the points with a node beyond the sources too
 *  (see openVoltages). */
export function sizedVoltages(
  circuit: Circuit,
  among: readonly string[],
  isBeyond = false,
): SizedVoltages | undefined {
  const of = openedFor(circuit, among, isBeyond);
  if (!of) return undefined;
  const { points, isAll } = of.open.pointsFor([...of.ways.values()].map(({ node }) => node));
  return { isAll, points: points.map((point) => valuesAt(of.ways, point)) };
}

/** The parts of a circuit that has no operating point, each by itself. */
export interface SizedParts {
  /** The values that have exactly one solution without the others. */
  readonly found: ReadonlyMap<string, PointVoltage>;
  /** The values of each part that has no solution, although every part that it depends on has one, and the nodes
   *  at its transistors. */
  readonly none: readonly {
    readonly names: readonly string[];
    readonly nodes: ReadonlySet<string>;
  }[];
  /** The range that every voltage was looked for in. */
  readonly range: Range;
}

/** Which parts of a circuit have no operating point, where the whole has none (sizedVoltages). */
export function sizedParts(circuit: Circuit, among: readonly string[]): SizedParts | undefined {
  const of = openedFor(circuit, among);
  if (!of) return undefined;
  const { open, ways } = of;
  const parts = new Map<string, CircuitPart & { names: string[] }>();
  for (const [name, { node }] of ways) {
    const part = open.partOf(node);
    const key = [...part.values].sort().join(' ');
    if (parts.has(key)) parts.get(key)!.names.push(name);
    else parts.set(key, { ...part, names: [name] });
  }
  const found = new Map<string, PointVoltage>();
  const none: (CircuitPart & { names: string[] })[] = [];
  for (const part of [...parts.values()].sort((a, b) => a.values.size - b.values.size)) {
    if (none.some(({ values }) => [...values].every((x) => part.values.has(x)))) continue;
    const own = new Map(part.names.map((name) => [name, ways.get(name)!]));
    const { points, isAll } = open.pointsFor([...own.values()].map(({ node }) => node));
    if (isAll && !points.length) none.push(part);
    if (isAll && points.length === 1)
      for (const [name, value] of valuesAt(own, points[0])) found.set(name, value);
  }
  return { found, none, range: open.range };
}

/** The circuit in which the searched voltages `among` are to be found, with the node that gives each of them. */
interface Opened {
  readonly open: OpenVoltages;
  readonly ways: ReadonlyMap<string, FromNode>;
}

function openedFor(
  circuit: Circuit,
  among: readonly string[],
  isBeyond = false,
): Opened | undefined {
  if ([...circuit.levels.values()].some((level) => level.bySimplification)) return undefined;
  const waitsFor = (name: string, left: readonly string[]): boolean =>
    solvedReadBy(circuit.graph, name).some((x) => among.includes(x) && !left.includes(x));
  let names = among;
  while (names.length) {
    const sized = circuitOfVoltages(circuit, names);
    const ways = new Map(names.map((name) => [name, sized.fromNode(`p:${name}`)]));
    const open = openVoltages(sized, isBeyond);
    const given = names.filter((name) => {
      const way = ways.get(name);
      return way && !waitsFor(name, names) && open?.given.has(way.node);
    });
    if (open && given.length === names.length)
      return { open, ways: ways as ReadonlyMap<string, FromNode> };
    // What waits for a value that is left out is left out too.
    names = given;
  }
  return undefined;
}

/** The values at one operating point. */
const valuesAt = (
  ways: ReadonlyMap<string, FromNode>,
  point: ReadonlyMap<string, PointVoltage>,
): ReadonlyMap<string, PointVoltage> =>
  new Map([...ways].map(([name, way]) => [name, valueOf(way, point)]));

/** A searched value that follows from the voltage of a node. */
function valueOf(
  { node, times, plus }: FromNode,
  point: ReadonlyMap<string, PointVoltage>,
): PointVoltage {
  const { at, low, high } = point.get(node)!;
  const [a, b] = [low, high].map((v) => times * v + plus);
  return { at: times * at + plus, low: Math.min(a, b), high: Math.max(a, b) };
}
