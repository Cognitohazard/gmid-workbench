// The nearest design with an input inside the limit that it misses, at the condition where a sheet is sized.
//
// Pure; zero DOM.

import { sameCondition } from '../condition';
import { nearestValues, type NearestValues } from '../sheet/limithint';
import type { LinedSheet } from '../sheet/lines';
import { withFound } from '../sheet/types';
import type { ConditionKey } from '../types';
import type { HeldOptions } from './held';
import { runConditions, solvedAgain, type CharacterizedDevice, type DeviceLookup } from './index';

/**
 * The typed values that bring an input of a sheet inside the limit that it misses, one or two for each input, each with
 * its nearest number and by itself. The design is sized at `key`. An input for which no single value does it is not among
 * them.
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
  if (!sized?.inputs?.some(({ missed }) => missed)) return [];
  const written = withFound(doc);
  const solved = solvedAgain(written, sized, primaryDevice, key, deviceOf, settings);
  return nearestValues(written, solved(), (typed) => solved(typed).res);
}
