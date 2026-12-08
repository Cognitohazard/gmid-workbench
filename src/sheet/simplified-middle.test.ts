// The full circuit started from the middle of each range on a sheet that declares a simplification:
// the order under the simplification made to leave every solved param together, so the simplified
// circuit is not searched and every search starts where it does with nothing declared. Each group
// then takes as many repetitions as it does from the simplified values.

import { describe, expect, it, vi } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';

vi.mock('./structure', async (importOriginal) => {
  const real = await importOriginal<typeof import('./structure')>();
  return {
    ...real,
    // Under a simplification only: the full circuit keeps its own order.
    searchOrder: (...a: Parameters<typeof real.searchOrder>) => {
      const sets = real.searchOrder(...a);
      return a[1]?.length ? [sets.flat()] : sets;
    },
  };
});

import { runSheet } from './index';
import { REFS, sheet, table } from './library.fixtures';

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as const)('repetitions from the middle of each range, on %s', (_device, tableOf) => {
  const REPETITIONS: Record<string, number | undefined> = {
    // Its params are searched one at a time on the full circuit: no group, nothing repeated.
    'multistage/fd-telescopic-ota.json': undefined,
    'multistage/two-stage-miller-ota.json': 2,
    'multistage/two-stage-cascode-comp-ota.json': 2,
    'otas/five-transistor-ota.json': 2,
    'otas/current-mirror-ota.json': 2,
    'otas/folded-cascode-ota.json': 3,
    'otas/telescopic-cascode-ota.json': 3,
  };
  it('are the ones the simplified start takes', () => {
    for (const [file, n] of Object.entries(REPETITIONS)) {
      const r = runSheet(
        { ...sheet(file), simplifications: ['no-channel-length-modulation'] },
        tableOf(),
        undefined,
        REFS,
      );
      expect(r.simplified?.outcome, file).toBe('not-separated');
      expect(r.simplified?.start?.from, file).toEqual([]);
      expect(r.simplified?.start?.repetitions, file).toBe(n);
    }
  });
});
