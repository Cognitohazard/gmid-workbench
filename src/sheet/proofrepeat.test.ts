// A proof is repeated on shifted tables to see how far the error of the tables moves its miss. The repeat
// calculates only a part of the circuit, and goes to one end of the range alone. So a repeat on the same
// table has to give the miss of the search itself. Otherwise that difference would count as an error.

import { beforeEach, expect, it, vi } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { evaluateLines } from './eval';
import { readSheet, type FileSheet } from './file';
import { converted, ota } from './file/circuits.fixtures';
import { olderFollower } from './followers.fixtures';
import { evaluateSheet, runSheet, withParams } from './index';
import { libraryEntries, REFS, sheet, table } from './library.fixtures';
import { heldDocument } from './lines.fixtures';
import type * as Margin from './proofmargin';
import type { SheetResult } from './types';

/** The miss of each search with a proof, and the one that its repeat gives on the table as it is. */
const repeats = vi.hoisted(() => [] as { miss: number; again: number | 'unproved' | undefined }[]);
vi.mock('./proofmargin', async (original) => {
  const own = await original<typeof Margin>();
  const withinTableError: typeof Margin.withinTableError = (miss, devices, again) => {
    if (devices.length) {
      const shift = { axis: 'none', by: 'near' } as const;
      repeats.push({ miss, again: again({ table: devices[0].table, shift }) });
    }
    return own.withinTableError(miss, devices, again);
  };
  return { ...own, withinTableError };
});
beforeEach(() => void repeats.splice(0));

/** The five-transistor OTA with a resistor as its tail and typed voltages, so the resistor gives the current
 *  of both sides, and M1.id [µA] takes its part of the 10 µA. */
const withResistor = (id: number): SheetResult => {
  const file = ota({
    params: [],
    required: { 'M1.id': id * 1e-6, 'V(tail)': 0.2 },
    transistors: ota().transistors!.flatMap((t) => {
      const { gm_id: _g, W: _W, ...rest } = t as unknown as Record<string, unknown>;
      return t.name === 'M5' ? [] : [t.name === 'M1' || t.name === 'M2' ? rest : t];
    }),
    ports: ['vdd', 'inp', 'inn'],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
    elements: [{ name: 'R_t', kind: 'R', between: ['tail', 'gnd'], value: 2e4 }],
  });
  return evaluateLines(readSheet(file).lines!, table, undefined, { rangePoint: 'none' });
};

/** A library sheet, converted to a sheet file, at a supply voltage. */
const atSupply = (path: string, vdd: number): SheetResult => {
  const { doc } = libraryEntries().find((e) => e.path === path)!;
  const file = structuredClone(converted(path, doc)) as FileSheet;
  file.params!.find((p) => p.name === 'VDD')!.value = vdd;
  return evaluateLines(readSheet(file).lines!, table, undefined, { rangePoint: 'none' });
};

/** The five-transistor OTA with its input close to the supply, on the realistic device. */
const nearSupply = (): SheetResult => {
  const doc = sheet('otas/five-transistor-ota.json');
  const params = doc.params.map((p) => (p.name === 'CM_dc' ? { ...p, value: 1.75, max: 1.8 } : p));
  return runSheet({ ...doc, params }, ekvTable(), undefined, REFS);
};

/** The folded cascode at 1.2 V, where one search is inside another. */
const foldedCascode = (): SheetResult =>
  runSheet(withParams(sheet('otas/folded-cascode-ota.json'), { VDD: 1.2 }), table, undefined, REFS);

/** Each repeat gave the miss of its search. */
const expectSame = (): void => {
  expect(repeats.length).toBeGreaterThan(0);
  for (const { miss, again } of repeats) expect(again).toBeCloseTo(miss, 9);
};

it.each<[string, () => SheetResult]>([
  ['a fully differential two-stage OTA', () => atSupply('multistage/fd-two-stage-ota', 0.9)],
  ['a two-stage OTA', () => atSupply('multistage/two-stage-miller-ota', 0.9)],
  ['a current-mirror OTA', () => atSupply('otas/current-mirror-ota', 0.9)],
  ['a telescopic OTA', () => atSupply('otas/telescopic-cascode-ota', 1.2)],
  ['a common-source stage', () => atSupply('stages/cs-amp-resistive-load', 0.6)],
  ['a pair of searches', foldedCascode],
  // The drain of the input transistor is at its source at the end of the range, where it has no size.
  ['a transistor at 0 V of its drain-source voltage', nearSupply],
  // The relation reads the typed current of M1 and nothing else of it, and M1 still needs its gate voltage.
  ['a typed current below its part', () => withResistor(4)],
  ['a typed current above its part', () => withResistor(6)],
])('is the same proof on the same table, for %s', (_, run) => {
  expect(run().verdict?.verdict).toBe('infeasible');
  expectSame();
});

it('is the same proof on the same table, for a circuit with fixed sizes', () => {
  const base = evaluateSheet(olderFollower(0.6), table, undefined);
  const { doc } = heldDocument(olderFollower(0.2), base);
  const held = evaluateSheet(doc, table, undefined, { cornerCheck: true });
  expect(held.designPoint?.verdict).toBe('no-operating-point');
  expectSame();
});
