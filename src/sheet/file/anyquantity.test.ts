// A transistor that states any of its quantities, in a circuit that gives its current or leaves it open.

import { describe, expect, it } from 'vitest';
import { evaluateSheet } from '../eval';
import { foldedDemo } from '../../lookup/fold.fixtures';
import { table } from '../library.fixtures';
import type { SheetResult } from '../types';
import { linesOfFile } from './file.fixtures';
import type { FileSheet, FileTransistor } from './form';

const VDD = 1.8;
const I = 2e-5;
const L = 1e-6;
const line = (name: string, over: Partial<FileTransistor>): FileTransistor =>
  ({ name, type: 'n', g: `g_${name}`, s: 'gnd', b: 'gnd', region: 'none', L, ...over }) as never;
const run = (over: Partial<FileSheet>, transistors: FileTransistor[], on = table): SheetResult =>
  evaluateSheet(
    linesOfFile({
      formatVersion: 3,
      title: 'one transistor',
      ...over,
      transistors,
      imposed: {
        vdd: VDD,
        ...Object.fromEntries(transistors.map((t) => [t.g!, 'find'])),
        ...over.imposed,
      },
    } as FileSheet),
    on,
  );
const FED = [{ name: 'I1', kind: 'I', between: ['vdd', 'd'], value: I }] as never;
const VD = { name: 'VD', owner: 'choice', unit: 'V', value: 'find', range: { min: 0, max: VDD } };

describe('a transistor with a typed width and one more quantity', () => {
  // The transistor at a drain voltage in the middle, which each search has to find again.
  const at = run({ imposed: { d: 0.7 } }, [line('M1', { d: 'd', gm_id: 14, id: I })]).values;
  const W = at.M1__W;
  const kinds = ['gm_id', 'gm', 'gds', 'gm_gds', 'vgs'] as const;

  it.each(kinds)('finds the drain voltage at which a source gives its current, from %s', (q) => {
    const stated = at[`M1__${q}`];
    const { values, verdict } = run({ elements: FED }, [line('M1', { d: 'd', W, [q]: stated })]);
    expect(verdict!.verdict).toBe('compliant');
    expect(values.M1__id / I).toBeCloseTo(1, 6);
    expect(values[`M1__${q}`] / stated).toBeCloseTo(1, 5);
  });

  it.each(kinds)('meets the quantity and a required current together, from %s', (q) => {
    const stated = at[`M1__${q}`];
    const { values, verdict } = run(
      { imposed: { d: 'VD', d2: 0.7 }, params: [VD] as never, required: { 'M1.id': '2*M2.id' } },
      [line('M1', { d: 'd', W, [q]: stated }), line('M2', { d: 'd2', gm_id: 10, id: I / 2 })],
    );
    expect(verdict!.verdict).toBe('compliant');
    expect(values.M1__id / I).toBeCloseTo(1, 6);
    expect(values.M1__W).toBeCloseTo(W, 12);
    expect(values[`M1__${q}`] / stated).toBeCloseTo(1, 5);
  });

  it.each(['gm', 'gds', 'gm_gds', 'vgs'] as const)(
    'finds the drain voltage from its width, its current and %s',
    (q) => {
      const stated = at[`M1__${q}`];
      const { values, verdict } = run({ imposed: { d: 'VD' }, params: [VD] as never }, [
        line('M1', { d: 'd', W, id: I, [q]: stated }),
      ]);
      expect(verdict!.verdict).toBe('compliant');
      expect(values[`M1__${q}`] / stated).toBeCloseTo(1, 5);
    },
  );

  it.each(kinds)('gives its current where nothing else does, from %s', (q) => {
    const { values, verdict } = run({ imposed: { d: 0.7 } }, [
      line('M1', { d: 'd', W, [q]: at[`M1__${q}`] }),
    ]);
    expect(verdict!.verdict).toBe('compliant');
    // The gm and the gm/ID are columns of their own between the points of the table.
    expect(values.M1__id / I).toBeCloseTo(1, 2);
  });

  it('finds a drain voltage that only another gate voltage with the same quantity meets', () => {
    const vds = { min: 0, max: 1.5, step: 0.05 };
    const folded = foldedDemo(0.3, { vds, vsb: { min: 0, max: 0.9, step: 0.05 } });
    const M1 = (own: Partial<FileTransistor>) => [
      line('M1', { d: 'd', L: 0.18e-6, W: 7e-6, ...own }),
    ];
    // Three gate voltages have this gm/gds, and this one has the largest current.
    const { M1__gds, M1__gm_gds } = run({ imposed: { d: 0.7 } }, M1({ vgs: 0.35 }), folded).values;
    const sheet = { imposed: { d: 'VD' }, params: [VD] as never, required: { 'M1.gds': M1__gds } };
    const { values, verdict } = run(sheet, M1({ gm_gds: M1__gm_gds }), folded);
    expect(verdict!.verdict).toBe('compliant');
    expect(values.M1__gds / M1__gds).toBeCloseTo(1, 6);
    expect(values.M1__vgs).toBeCloseTo(0.35, 4);
  });
});
