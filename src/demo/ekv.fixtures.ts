// The second synthetic device at its default grid, built once for the suites that read it. Its
// own file, outside the vitest glob, so a suite that does not import it never pays for it: the
// full grid is about 560 thousand points (4 lengths × 37 vds × 21 vsb × 181 vgs), some 76 MB
// across its seventeen columns, axes included.

import { generateEkvDevice } from './ekv';
import { signedMirrorDemo } from './index';
import type { DeviceTable } from '../types';

let nmos: DeviceTable | undefined;
let pmos: DeviceTable | undefined;

/** The n-type table at the default grid, built on first use and shared after. */
export function ekvTable(): DeviceTable {
  return (nmos ??= generateEkvDevice({ drainCapacitances: true }));
}

/** Both types with three lengths and from a V_GS of 0.6 V, so a transistor that is off is outside its table. */
export function ekvTablesFrom0V6(): { readonly n: DeviceTable; readonly p: DeviceTable } {
  const vgs = { min: 0.6, max: 1.8, step: 0.02 };
  const n = generateEkvDevice({ vgs, lengths: [0.25e-6, 0.5e-6, 1e-6] });
  return { n, p: signedMirrorDemo(n) };
}

/** The p-type table: the n-type one with vgs and vds negated, as the simpler device's is. */
export function ekvTableP(): DeviceTable {
  return (pmos ??= signedMirrorDemo(ekvTable()));
}
