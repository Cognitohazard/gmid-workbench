// An n-channel and a p-channel synthetic device, each at two conditions, for the tests of a design that
// is sized at one condition and checked at the other. The slow one has less current at each voltage.

import { scaleQuantities, signedMirrorDemo } from '../demo';
import { table } from '../sheet/library.fixtures';
import type { ConditionKey, DeviceTable } from '../types';
import { groupDevices, type DeviceLookup } from './index';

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
export const deviceOf: DeviceLookup = Object.assign((name: string) => devices[name as 'n' | 'p'], {
  byPolarity: (q: 'n' | 'p') => [q],
  nameOf: (x: string) => x,
});
