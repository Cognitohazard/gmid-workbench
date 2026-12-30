// The points where the requirements of a design are worst, with the tables there, for the functions that move a choice
// of the sheet (sheet/sensitivity.ts, sheet/reasons.ts). Pure; zero DOM.

import { conditionKeyId, sameCondition } from '../condition';
import type { CheckPoint, ConditionTables, LinedSheet } from '../sheet';
import type { ConditionKey } from '../types';
import { projectedAt, type CharacterizedDevice, type DeviceLookup, type PointAt } from './index';

/** The points `at` of some checks, for sheetSensitivities and sheetReason, by the keys of the checks. `base` is the
 *  condition that the sheet is sized at, on whose tables these two functions are asked. A check at the design point
 *  is left out, because they read it there anyway. */
export function checkPoints(
  at: Iterable<PointAt & { readonly id: string }>,
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  deviceOf: DeviceLookup,
  base: ConditionKey,
): Map<string, CheckPoint> {
  const points = new Map<string, CheckPoint>();
  const conditions = new Map<string, ConditionTables>();
  const tablesAt = (key: ConditionKey): ConditionTables => {
    const id = conditionKeyId(key);
    let on = conditions.get(id);
    if (!on) {
      const [table, resolveDevice] = projectedAt(doc, primaryDevice, key, deviceOf);
      conditions.set(id, (on = { table, resolveDevice }));
    }
    return on;
  };
  const known = new Map<string, CheckPoint>();
  for (const { id, key, rangeEnd } of at) {
    const isHome = sameCondition(key, base);
    if (isHome && rangeEnd === undefined) continue;
    const place = JSON.stringify([conditionKeyId(key), rangeEnd]);
    let point = known.get(place);
    if (!point) {
      point = {
        ...(rangeEnd === undefined ? {} : { rangeEnd }),
        ...(isHome ? {} : { on: tablesAt(key) }),
      };
      known.set(place, point);
    }
    points.set(id, point);
  }
  return points;
}
