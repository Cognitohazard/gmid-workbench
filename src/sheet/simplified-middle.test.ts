// The full circuit started from the middle of each range on a sheet that declares a simplification:
// the order under the simplification made to leave every solved param together, so the simplified
// circuit is not searched and every search starts where it does with nothing declared. Each group
// then takes as many repetitions as it does from the simplified values.

import { describe, expect, it, vi } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';

/** The graphs of simplified circuits. The full circuit keeps its own order. */
const simplified = vi.hoisted(() => new WeakSet<object>());
vi.mock('./circuit', async (importOriginal) => {
  const real = await importOriginal<typeof import('./circuit')>();
  return {
    ...real,
    openCircuit: (...a: Parameters<typeof real.openCircuit>) => {
      const circuit = real.openCircuit(...a);
      if (a[0].circuit === 'simplified') simplified.add(circuit.graph);
      return circuit;
    },
  };
});
vi.mock('./structure', async (importOriginal) => {
  const real = await importOriginal<typeof import('./structure')>();
  return {
    ...real,
    searchSets: (...a: Parameters<typeof real.searchSets>) => {
      const sets = real.searchSets(...a);
      return simplified.has(a[0]) ? [sets.flat()] : sets;
    },
  };
});

import { runSheet } from './index';
import { REFS, sheet, table, unwiredSheet } from './library.fixtures';

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as const)('repetitions from the middle of each range, on %s', (device, tableOf) => {
  const REPETITIONS: Record<string, number | undefined> = {
    // Their params are searched one at a time on the full circuit: no group, nothing repeated.
    'multistage/fd-telescopic-ota.json': undefined,
    'multistage/two-stage-miller-ota.json': undefined,
    'otas/current-mirror-ota.json': undefined,
    // A pair is a search inside a search, which repeats nothing.
    'otas/five-transistor-ota.json': undefined,
    'multistage/two-stage-cascode-comp-ota.json': device === 'the simple device' ? 1 : 2,
    'otas/folded-cascode-ota.json': 3,
    'otas/telescopic-cascode-ota.json': 3,
  };
  it('are the ones the simplified start takes', () => {
    for (const [file, n] of Object.entries(REPETITIONS)) {
      const r = runSheet(
        { ...unwiredSheet(sheet(file)), simplifications: ['no-channel-length-modulation'] },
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
