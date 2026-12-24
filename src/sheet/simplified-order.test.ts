// The simplified circuit searched in an order that misses a dependency: the structural analysis's
// order reversed. Read again after the last search, a relation no longer holds, and the simplified
// values are not used.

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
      return simplified.has(a[0]) ? [...sets].reverse() : sets;
    },
    searchPlan: (...a: Parameters<typeof real.searchPlan>) => {
      const steps = real.searchPlan(...a);
      return simplified.has(a[0]) ? [...steps].reverse() : steps;
    },
  };
});

import { lineText, runSheet, simplifiedText, standardProblems } from './index';
import { REFS, sheet, table, unwiredSheet } from './library.fixtures';

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as const)('an order that misses a dependency, on %s', (_device, tableOf) => {
  it('is found when the relations are read again, and the values are not used', () => {
    // One design point, without the ends of the operating range.
    const { operatingAxes: _axes, ...doc } = unwiredSheet(
      sheet('otas/telescopic-cascode-ota.json'),
    );
    const plain = runSheet(doc, tableOf(), undefined, REFS);
    const r = runSheet(
      { ...doc, simplifications: ['no-channel-length-modulation'] },
      tableOf(),
      undefined,
      REFS,
    );
    // The full circuit's result: without the simplified circuit's report, and how it read each
    // block's device.
    const full = JSON.stringify({ ...r, simplified: undefined }, (k, v: unknown) =>
      k === 'simplification' ? undefined : v,
    );
    expect(full).toBe(JSON.stringify(plain));
    const s = r.simplified!;
    expect(s.outcome).toBe('order-failed');
    expect(s.order).toEqual(['V_br', 'V_ar', 'V_b', 'V_a', 'V_tail', 'out_share']);
    expect(s.values).toEqual({});
    expect(s.changed?.map((c) => c.name)).toEqual(['V_ar', 'V_br']);
    const text = simplifiedText(s);
    expect(text.lines).toEqual([
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
      'On the simplified circuit, the engine searched V_br, V_ar, V_b, V_a, V_tail and out_share in turn.',
      'On the simplified circuit, the constraint of V_ar no longer held when read again after the last search.',
      'On the simplified circuit, the constraint of V_br no longer held when read again after the last search.',
      'The simplified solution is not used.',
      'On the full circuit, each member of a group was kept at the middle of its range until found.',
      'The full circuit is solved apart from this.',
    ]);
    for (const l of text.segments) expect(standardProblems(l), lineText(l)).toEqual([]);
  });
});
