// An n-channel and a p-channel synthetic device, each at two conditions, for the tests of a design that
// is sized at one condition and checked at the other. The slow one has less current at each voltage.

import { scaleQuantities, signedMirrorDemo } from '../demo';
import { makeGrid, numbersOf } from '../grid';
import { table } from '../sheet/library.fixtures';
import type { ConditionKey, DeviceTable } from '../types';
import { groupDevices, type CharacterizedDevice, type DeviceLookup } from './index';

export const TYPICAL: ConditionKey = { corner: 'tt', temp: 27 };
export const SLOW: ConditionKey = { corner: 'ss', temp: 27 };
const slower = scaleQuantities(table, { id: 0.8, gm: 0.8, gds: 0.8, gmb: 0.8 });
const device = (name: string, channel: (t: DeviceTable) => DeviceTable) =>
  groupDevices(
    [[table, TYPICAL] as const, [slower, SLOW] as const].map(([t, condition]) => ({
      ...channel(t),
      id: { device: name, condition },
    })),
  )[0];
export const devices = { n: device('n', (t) => t), p: device('p', signedMirrorDemo) };
/** One device of each type, which each transistor of a sheet finds by its type. */
export const lookupOf = (of: Readonly<Record<'n' | 'p', CharacterizedDevice>>): DeviceLookup =>
  Object.assign((name: string) => of[name as 'n' | 'p'], {
    byPolarity: (q: 'n' | 'p') => [q],
    nameOf: (x: string) => x,
  });
export const deviceOf = lookupOf(devices);

/** The same device with its threshold moved by `dv`: everything the table held at a gate voltage
 *  is now found `dv` higher. The vgs axis is shifted and the vth column with it — a process
 *  condition that changes nothing else. */
export function shiftedThreshold(t: DeviceTable, dv: number): DeviceTable {
  const axisNames = new Set(t.grid.axes.map((a) => a.name));
  const axes = t.grid.axes.map((a) =>
    a.name === 'vgs' ? { name: a.name, values: a.values.map((v) => v + dv) } : a,
  );
  const quantities = new Map(
    [...t.grid.quantities]
      .filter(([k]) => !axisNames.has(k))
      .map(([k, c]) => [k, k === 'vth' ? numbersOf(c).map((v) => v + dv) : c] as const),
  );
  return { ...t, grid: makeGrid(axes, quantities) };
}
