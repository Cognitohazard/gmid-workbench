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
      const { graph } = circuit;
      if (a[0].circuit !== 'simplified' || simplified.has(graph)) return circuit;
      simplified.add(graph);
      graph.searched = [graph.searched.flat()];
      return circuit;
    },
  };
});

import { runSheet } from './index';
import { unwiredSheet, wholeOlder } from './file/older.fixtures';
import { table } from './library.fixtures';

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as const)('repetitions from the middle of each range, on %s', (device, tableOf) => {
  const REPETITIONS: Record<string, number | undefined> = {
    // Their params are searched one at a time on the full circuit: no group, nothing repeated.
    'multistage/fd-telescopic-ota': undefined,
    'multistage/two-stage-miller-ota': undefined,
    'otas/current-mirror-ota': undefined,
    // A pair is a search inside a search, which repeats nothing.
    'otas/five-transistor-ota': undefined,
    'multistage/two-stage-cascode-comp-ota': device === 'the simple device' ? 1 : 2,
    'otas/folded-cascode-ota': 3,
    'otas/telescopic-cascode-ota': 3,
  };
  it('are the ones the simplified start takes', () => {
    for (const [file, n] of Object.entries(REPETITIONS)) {
      const r = runSheet(
        { ...unwiredSheet(wholeOlder(file)), simplifications: ['no-channel-length-modulation'] },
        tableOf(),
      );
      expect(r.simplified?.outcome, file).toBe('not-separated');
      expect(r.simplified?.start?.from, file).toEqual([]);
      expect(r.simplified?.start?.repetitions, file).toBe(n);
    }
  });
});
