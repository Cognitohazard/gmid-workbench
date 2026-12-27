// The lengths of a sheet that the tables of a device don't store, over several of its conditions.
//
// Pure; zero DOM.

import type { LinedSheet } from '../sheet';
import { devicesOf } from '../sheet/devices';
import { fingerOf } from '../sheet/fingers';
import { lengthsNotStored, type LengthBetween, type LengthsOf } from '../sheet/lengths';
import { withFound, blockPath } from '../sheet/types';
import type { ConditionKey } from '../types';
import { boundForRun, tableAt, type CharacterizedDevice, type DeviceLookup } from './index';

/** Every length of `doc` that a transistor's table does not store at one of the conditions `keys` (see
 *  lengthsNotStored). */
export function lengthsBetween(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  { result }: { readonly result?: LengthsOf } = {},
): LengthBetween[] {
  const { doc: sheet } = boundForRun(withFound(doc), primaryDevice, deviceOf);
  const on = devicesOf(sheet);
  return lengthsNotStored(
    sheet,
    (lv) => {
      const binding = on.get(blockPath(lv.path))?.device;
      const device = binding === undefined ? primaryDevice : deviceOf(binding);
      return keys.flatMap((key) => {
        const table = device && tableAt(device, key, fingerOf(lv.line));
        return table ? [{ key, table }] : [];
      });
    },
    result,
  );
}
