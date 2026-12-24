// The demo device with a gm/ID that turns back toward weak inversion, as the BSIM models of some
// short PMOS devices give it: from strong inversion it rises, falls, and then rises past where it
// turned. Shared by the lookup, sizing, chart and sheet suites. Lives outside the vitest glob (not
// *.test.ts) so importing it never re-registers another file's tests, and is not exported from the
// barrel.

import { type DemoOptions, generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import type { DeviceTable } from '../types';

/** gm times this, over vgs: 1 away from 0.3 V, and `1 - depth` there. */
const dent = (vgs: number, depth: number): number =>
  1 - depth * Math.exp(-(((vgs - 0.3) / 0.06) ** 2));

/** The demo device, folded at every length and bias. */
export function foldedDemo(depth = 0.3, opts: DemoOptions = {}): DeviceTable {
  const t = generateDemoDevice(opts);
  const { quantities: q } = t.grid;
  const vgs = q.get('vgs')!;
  return withColumns(t, { gm: q.get('gm')!.map((g, i) => g * dent(vgs[i], depth)) });
}

/** The same device as a signed PMOS table: vgs runs down from 0. */
export const foldedPmos = (): DeviceTable => signedMirrorDemo(foldedDemo());

/** The demo device with a gm/ID that falls toward zero at the low end of vgs and stays there, as
 *  leakage makes it. */
export function leakyDemo(): DeviceTable {
  const t = generateDemoDevice({ W: 10e-6 });
  const { quantities: q } = t.grid;
  const id = q.get('id')!;
  return withColumns(t, { id: id.map((i) => i + 1e-9) });
}
