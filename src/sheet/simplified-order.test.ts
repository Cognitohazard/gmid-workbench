// The simplified circuit searched in an order that misses a dependency: the structural analysis's
// order reversed. A search that reads a value of a later one finds nothing, and the simplified values
// are not used. The same holds where a relation no longer holds when it is read again after the last search.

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
      graph.searched = [...graph.searched].reverse();
      return circuit;
    },
  };
});
vi.mock('./graph', async (importOriginal) => {
  const real = await importOriginal<typeof import('./graph')>();
  return {
    ...real,
    searchPlan: (...a: Parameters<typeof real.searchPlan>) => {
      const steps = real.searchPlan(...a);
      return simplified.has(a[0]) ? [...steps].reverse() : steps;
    },
  };
});

import { lineText, runSheet, simplifiedText, solvedValuesIn, standardProblems } from './index';
import { linesOfFile } from './file/file.fixtures';
import { table, wholeFile } from './library.fixtures';

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as const)('an order that misses a dependency, on %s', (_device, tableOf) => {
  it('gives no value to a search that reads a later one, and the values are not used', () => {
    // One design point, without the ends of the operating range.
    const { metadata: _, ...file } = wholeFile('otas/telescopic-cascode-ota');
    const plain = runSheet(linesOfFile(file), tableOf());
    const r = runSheet(
      linesOfFile({ ...file, simplifications: ['no-channel-length-modulation'] }),
      tableOf(),
    );
    expect(solvedValuesIn(r)).toEqual(solvedValuesIn(plain));
    expect(r.values).toEqual(plain.values);
    expect(r.verdict).toEqual(plain.verdict);
    const s = r.simplified!;
    expect(s.outcome).toBe('not-found');
    expect(s.values).toEqual({});
    expect(s.order).toEqual(['V(tail)', 'V(br)', 'V(b)', 'V(ar)', 'V(a)']);
    const failed = s.items.flatMap((i) => (i.status === 'failed' ? [i.name] : []));
    expect(failed).toEqual(['V(ar)', 'V(br)']);
    const changed = failed.map((name) => ({ name, after: [] }));
    const text = simplifiedText({ ...s, outcome: 'order-failed', changed });
    expect(text.lines).toEqual([
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
      'On the simplified circuit, the engine searched V(tail), V(br), V(b), V(ar) and V(a) in turn.',
      'On the simplified circuit, the constraint of V(ar) no longer held when read again after the last search.',
      'On the simplified circuit, the constraint of V(br) no longer held when read again after the last search.',
      'The simplified solution is not used.',
      'The full circuit is solved apart from this.',
    ]);
    for (const l of text.segments) expect(standardProblems(l), lineText(l)).toEqual([]);
  });
});
