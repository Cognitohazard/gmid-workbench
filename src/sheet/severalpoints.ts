// Which operating point of a circuit a run takes, where its known sizes give several (sizedvoltages.ts). Pure;
// zero DOM.

import type { PointVoltage } from './operatingpoints';
import type { Range } from './span';

/** The most operating points that a sheet is calculated at. Five latches in one circuit have 243 of them. */
export const MOST_POINTS = 32;

/** The values of some solved params at one operating point, by their paths. */
export type PointVoltages = ReadonlyMap<string, PointVoltage>;

/** Where a run can start to land on one solution of several: a part of its range for each param that it names, by
 *  its path in the tree. */
export type StartIn = ReadonlyMap<string, Range>;

/** The start that lands on one operating point. */
export const startAt = (point: PointVoltages): StartIn =>
  new Map([...point].map(([name, { low, high }]) => [name, [low, high]]));

/** The voltages of an operating point, by the paths of their params. */
export const voltagesOf = (point: PointVoltages): Readonly<Record<string, number>> =>
  Object.fromEntries([...point].map(([name, { at }]) => [name, at]));

/** What a caller of a run says of the point that it wants (SolveOptions). */
interface Wanted {
  readonly parts?: StartIn;
  readonly near?: Readonly<Record<string, number>>;
  readonly nearPoints?: readonly Readonly<Record<string, number>>[];
}

/** The point of `points` that a run is asked for, or undefined where nothing says which one is meant. */
export function wantedPoint(
  { parts, near, nearPoints }: Wanted,
  points: readonly PointVoltages[],
): PointVoltages | undefined {
  if (parts)
    return points.find((point) =>
      [...point].every(([name, { at }]) => {
        const [low, high] = parts.get(name) ?? [NaN, NaN];
        return at >= low && at <= high;
      }),
    );
  if (!near) return undefined;
  if (nearPoints) {
    const places = new Set(nearPoints.map((known) => nearest(points, known)));
    if (points.length !== nearPoints.length || places.size !== points.length) return undefined;
  }
  return points[nearest(points, near)];
}

/** The place of the point whose voltages are the nearest to `known`. */
function nearest(
  points: readonly PointVoltages[],
  known: Readonly<Record<string, number>>,
): number {
  const far = points.map((point) =>
    Math.max(...[...point].map(([name, { at }]) => Math.abs(at - (known[name] ?? NaN)))),
  );
  return far.indexOf(Math.min(...far));
}

/** The params whose voltages are not the same at every point, with the largest difference first. */
export function apartAt(points: readonly PointVoltages[]): string[] {
  const names = [...points[0].keys()].filter((name) => {
    const all = points.map((point) => point.get(name)!);
    return Math.max(...all.map(({ low }) => low)) > Math.min(...all.map(({ high }) => high));
  });
  return mostApartFirst(names, (name) => points.map((point) => point.get(name)!.at));
}

/** Names of voltages by the difference of their values, the largest first. Two whose differences are the same
 *  number of millivolts go by name, because the two sides of a latch differ only by rounding. `first` then
 *  stands before the others. */
export function mostApartFirst(
  names: readonly string[],
  valuesOf: (name: string) => readonly number[],
  first?: string,
): string[] {
  const spreadOf = (name: string): number => {
    const values = valuesOf(name);
    return Math.round((Math.max(...values) - Math.min(...values)) * 1e3);
  };
  return names
    .map((name) => ({ name, spread: spreadOf(name) }))
    .sort(
      (a, b) =>
        b.spread - a.spread ||
        Number(b.name === first) - Number(a.name === first) ||
        (a.name < b.name ? -1 : 1),
    )
    .map(({ name }) => name);
}
