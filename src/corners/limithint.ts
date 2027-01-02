// The nearest design with an input inside the limit that it misses, at each point where a sheet is checked.
//
// Pure; zero DOM.

import { sameCondition } from '../condition';
import { nearestValues, type NearestValues, type Points } from '../sheet/limithint';
import type { LinedSheet } from '../sheet/lines';
import { withFound, withParams } from '../sheet/types';
import type { ConditionKey } from '../types';
import type { HeldOptions } from './held';
import {
  runConditions,
  solvedAgain,
  type CharacterizedDevice,
  type ConditionRun,
  type DeviceLookup,
} from './index';

/**
 * The typed values that bring an input of a sheet inside the limit that it misses, one or two for each input, each with
 * its nearest number and by itself. The design is sized at `key` and checked at every point of `runs`, or without them
 * at `key` and at each end of its operating range. An input for which no single value does it is not among them.
 *
 * It calculates up to ten designs for each typed value behind the voltage, so no verdict waits for it. Pure.
 */
export function nearestInLimit(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  { settings, runs }: Pick<HeldOptions, 'settings' | 'runs'> = {},
): NearestValues[] {
  const own =
    runs ?? runConditions(doc, primaryDevice, [key], deviceOf, key, { settings, trial: true });
  const sized = own.find((r) => sameCondition(r.key, key))?.result;
  if (!sized || !missedInputs(own).length) return [];
  // A run that has no result keeps its place, so each point is compared with the same one of another design.
  const ends = (sized.rangeEnds ?? []).map(({ name }) => name);
  const pointsOf = ({ result }: ConditionRun): Points => [
    result ?? {},
    ...ends.map((name) => result?.rangeEnds?.find((end) => end.name === name) ?? {}),
  ];
  const written = withFound(doc);
  const solved = solvedAgain(written, sized, primaryDevice, key, deviceOf, settings);
  const { res, solution } = solved.own;
  const points = own.flatMap(pointsOf);
  // One point alone is solved from its known solution, which takes a small part of the time of a whole run.
  if (points.length === 1)
    return nearestValues(written, { points: [res], solution }, (typed) => [solved.with(typed).res]);
  const keys = own.map((run) => run.key);
  return nearestValues(written, { points, solution }, (typed) =>
    runConditions(withParams(written, typed), primaryDevice, keys, deviceOf, key, {
      settings,
      trial: true,
    }).flatMap(pointsOf),
  );
}

/** The names of the inputs that miss their limits at some point of `runs`. */
export const missedInputs = (runs: readonly ConditionRun[]): string[] => [
  ...new Set(
    runs.flatMap(({ result }) =>
      [result, ...(result?.rangeEnds ?? [])].flatMap((point) =>
        (point?.inputs ?? []).flatMap(({ name, missed }) => (missed ? [name] : [])),
      ),
    ),
  ),
];
