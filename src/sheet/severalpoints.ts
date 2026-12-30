// Which operating point of a circuit a run takes, where its known sizes give several (sizedvoltages.ts). Pure;
// zero DOM.

import { nodeOfName } from '../expr';
import { sheetOf } from './meaning';
import type { Range } from './span';

/** The voltage of a node at an operating point, with the narrow range that holds it. */
export interface PointVoltage {
  readonly at: number;
  readonly low: number;
  readonly high: number;
}

/** The most operating points that a sheet is calculated at. Five latches in one circuit have 243 of them. */
export const MOST_POINTS = 32;

/** The values of some solved params at one operating point, by their paths. */
export type PointVoltages = ReadonlyMap<string, PointVoltage>;

/** Where a run can start to land on one solution of several: a part of its range for each param that it names, by
 *  its path in the tree. */
export type StartIn = ReadonlyMap<string, Range>;

/** Some points by the value of the first param, in the order of the names, at which two of them differ. */
export function inOrder(points: readonly PointVoltages[]): PointVoltages[] {
  const names = [...(points[0]?.keys() ?? [])].sort();
  return [...points].sort((a, b) => {
    const name = names.find((x) => a.get(x)!.at !== b.get(x)!.at);
    return name === undefined ? 0 : a.get(name)!.at - b.get(name)!.at;
  });
}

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

/** The most that a voltage can differ between two calculations of one operating point [V]. */
const SAME_POINT = 1e-3;

/** Whether some voltages are those that a calculation gives at this operating point. */
export const isSamePoint = (
  voltages: Readonly<Record<string, number>>,
  valueOf: (name: string) => number,
): boolean =>
  Object.entries(voltages).every(([name, v]) => Math.abs(valueOf(name) - v) < SAME_POINT);

/** The operating points of the sizes of a design, with the place of its own one, whose voltages `valueOf` gives. KCL
 *  holds at this one. So it is added where the rounding of a size takes it away from the others. */
export function withPoint(
  points: readonly PointVoltages[],
  valueOf: (name: string) => number,
): { readonly points: readonly PointVoltages[]; readonly own: number } {
  if (!points.length) return { points, own: 0 };
  const known = Object.fromEntries([...points[0].keys()].map((name) => [name, valueOf(name)]));
  const own = nearest(points, known);
  if (isSamePoint(voltagesOf(points[own]), valueOf)) return { points, own };
  const point = Object.entries(known).map(
    ([name, v]) => [name, { low: v, high: v, at: v }] as const,
  );
  return { points: [...points, new Map(point)], own: points.length };
}

/** Whether a value to find is the voltage of a node, by its path. */
export const isVoltage = (name: string): boolean =>
  nodeOfName(name.slice(sheetOf(name).length)) !== undefined;

/** How far two values of a param are apart, in volts or as a part of the value. */
const between = (name: string, a: number, b: number): number =>
  Math.abs(a - b) / (isVoltage(name) ? 1 : Math.max(Math.abs(a), Math.abs(b)) || 1);

/** The place of the point whose values are the nearest to `known`. */
function nearest(
  points: readonly PointVoltages[],
  known: Readonly<Record<string, number>>,
): number {
  const far = points.map((point) =>
    Math.max(...[...point].map(([name, { at }]) => between(name, at, known[name] ?? NaN))),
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
