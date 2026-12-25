// The searched voltages of a sheet that follow from known sizes. Each one is the voltage of a node around
// which every transistor has a known width and length. They are found together, as the operating points of
// that circuit (operatingpoints.ts), and not one after another.
//
// What a search finds besides a voltage, such as a current or a resistance, stays out, and so does each
// voltage that waits for such a value. Pure; zero DOM.

import type { Circuit } from './circuit';
import { circuitOfVoltages, type FromNode } from './driven';
import { openVoltages, type OperatingPoints, type PointVoltage } from './operatingpoints';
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
    if (open && given.length === names.length) {
      const { points, isAll } = open.pointsFor([...ways.values()].map((way) => way!.node));
      return {
        isAll,
        points: points.map(
          (point) => new Map([...ways].map(([name, way]) => [name, valueOf(way!, point)])),
        ),
      };
    }
    // What waits for a value that is left out is left out too.
    names = given;
  }
  return undefined;
}

/** A searched value that follows from the voltage of a node. */
function valueOf(
  { node, times, plus }: FromNode,
  point: ReadonlyMap<string, PointVoltage>,
): PointVoltage {
  const { at, low, high } = point.get(node)!;
  const [a, b] = [low, high].map((v) => times * v + plus);
  return { at: times * at + plus, low: Math.min(a, b), high: Math.max(a, b) };
}
