// A transistor that states any of its quantities, in a circuit that gives its current or leaves it open.

import { describe, expect, it } from 'vitest';
import { evaluateSheet } from '../eval';
import { ekvTable } from '../../demo/ekv.fixtures';
import { foldedDemo } from '../../lookup/fold.fixtures';
import { table } from '../library.fixtures';
import { sizedFrom, type SheetResult } from '../types';
import { linesOfFile } from './file.fixtures';
import type { FileDesign, FileSheet, FileTransistor } from './form';
import { split } from './split';

const VDD = 1.8;
const I = 2e-5;
const L = 1e-6;
const line = (name: string, over: Partial<FileTransistor>): FileTransistor =>
  ({ name, type: 'n', g: `g_${name}`, s: 'gnd', b: 'gnd', region: 'none', L, ...over }) as never;
const run = (
  over: Partial<FileSheet>,
  transistors: FileTransistor[],
  on = table,
  opts?: Parameters<typeof evaluateSheet>[3],
  limits?: FileDesign['values'],
): SheetResult => {
  const file = {
    formatVersion: 3,
    title: 'one transistor',
    ...over,
    transistors,
    imposed: {
      vdd: VDD,
      ...Object.fromEntries(transistors.map((t) => [t.g!, 'find'])),
      ...over.imposed,
    },
  } as FileSheet;
  // A limit is a part of a design, which then holds every number.
  const { sheet, design } = limits ? split(file) : { sheet: file };
  const limited = design && { ...design, values: { ...design.values, ...limits } };
  return evaluateSheet(linesOfFile(sheet, limited), on, undefined, opts);
};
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

  it.each(kinds)('finds the drain voltage from its width, its current and %s', (q) => {
    const stated = at[`M1__${q}`];
    const { values, verdict } = run({ imposed: { d: 'VD' }, params: [VD] as never }, [
      line('M1', { d: 'd', W, id: I, [q]: stated }),
    ]);
    expect(verdict!.verdict).toBe('compliant');
    expect(values[`M1__${q}`] / stated).toBeCloseTo(1, 5);
  });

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

describe('another transistor that fits', () => {
  const folded = foldedDemo(0.3, { vds: { min: 0, max: 1.8, step: 0.1 } });
  const M1 = (own: Partial<FileTransistor>) => [line('M1', { d: 'd', L: 0.18e-6, ...own })];
  const HELD = { imposed: { d: 0.9 } };
  const READ = { calculated: true };
  const areaOf = (W: number): number => W * 0.18e-6;

  describe('for a quantity that the transistor states', () => {
    const stated = M1({ gm_gds: 40, id: 1e-5 });
    const read = run(HELD, stated, folded, READ);
    const { sizing, values: own } = read.transistors![0];
    const others = sizing!.others!.values.map((o) => ({ ...o, own: o.devices![0].values }));

    it('has the same values and a larger current times area than the one that is used', () => {
      expect(read.verdict!.verdict).toBe('compliant');
      expect(others).toHaveLength(2);
      for (const { own: values, breaks, hasOtherSizes, cost } of others) {
        expect([breaks, hasOtherSizes]).toEqual([undefined, true]);
        expect(values.gm_gds / 40).toBeCloseTo(1, 4);
        expect(values.id / 1e-5).toBeCloseTo(1, 6);
        expect(values.W).toBeGreaterThan(own!.W);
        expect(cost!.area! / areaOf(values.W)).toBeCloseTo(1, 6);
      }
    });

    it('says how far the quantity goes between two neighbours', () => {
      const byGate = [...others].sort(
        (a, b) => Math.abs(a.own.vgs - own!.vgs) - Math.abs(b.own.vgs - own!.vgs),
      );
      const [{ between }, last] = byGate;
      expect(between).toMatchObject({ quantity: 'gm_gds', isHigher: between!.value > 40 });
      expect(Math.abs(between!.value - 40)).toBeGreaterThan(0.1);
      // The quantity has the typed value again on the way to the last one.
      expect(last.between).toBeUndefined();
    });

    it('is compared only where a reader asks for the whole calculation', () => {
      const { values } = run(HELD, stated, folded).transistors![0].sizing!.others!;
      expect(values).toHaveLength(2);
      expect(values.flatMap((o) => [o.between, o.cost])).toEqual(Array(4).fill(undefined));
    });

    it.each([0, 1])('is used once a limit on its gate voltage leaves only it (%i)', (i) => {
      const { vgs, W } = others[i].own;
      const range = { min: vgs - 0.005, max: vgs + 0.005 };
      const { transistors, verdict } = run(HELD, stated, folded, {}, { 'M1.vgs': { range } });
      expect(verdict!.verdict).toBe('compliant');
      expect(transistors![0].values!.W / W).toBeCloseTo(1, 6);
    });
  });

  describe('for a cascode whose current is found after the voltage at its source', () => {
    /** M2 sets V(x) by its gm/ID, and the current of M1 follows from V(y), which is found after V(x). */
    const cascode = (most: number) => {
      const wide = { g: 'in', L: 1e-6, W: 1e-6 };
      const file: Partial<FileSheet> = {
        imposed: { d: 1.5, in: 0.8, g_M2: 1 },
        checks: [{ id: 'most', kind: 'critical', lhs: 'M1.id', op: '<=', rhs: most }],
      };
      const transistors = [
        line('M3', { ...wide, d: 'y' }),
        line('M1', { ...wide, d: 'x', s: 'y', b: 'y' }),
        line('M2', { d: 'd', s: 'x', b: 'x', L: 0.18e-6, gm_id: 20 }),
      ];
      return run(file, transistors, folded, READ);
    };
    const read = cascode(1e-3);

    it('is wider than the one that is used', () => {
      const { sizing, values } = read.transistors!.find((t) => t.name === 'M2')!;
      const others = sizing!.others!.values.map((o) => o.devices!.find((d) => d.device === 'M2')!);
      expect(read.verdict!.verdict).toBe('compliant');
      expect(values!.vgs).toBeCloseTo(0.433, 3);
      expect(others).toHaveLength(2);
      for (const other of others) expect(other.values.W).toBeGreaterThan(5 * values!.W);
    });

    it('does not change V(x) where a requirement fails with each of them', () => {
      const { verdict, values } = cascode(1e-7);
      expect(verdict!.verdict).toBe('non-compliant');
      expect(values['V(x)']).toBe(read.values['V(x)']);
    });
  });

  describe('for a result that sets a gate voltage', () => {
    const GBW = { name: 'GBW', expr: 'M1.gm/(2*pi*(20f + M1.cgg))', unit: 'Hz' };
    const at = (gbw: number, limits?: FileDesign['values']) =>
      run(
        { ...HELD, equations: [GBW], required: { GBW: gbw } },
        [line('M1', { d: 'd', L: 1e-6, id: 1e-5 })],
        table,
        READ,
        limits,
      );
    const read = at(4.5e8);
    const [other] = read.ranges!.flatMap((r) => r.others ?? []);
    const wide = other.devices![0].values;

    it('is the one in weaker inversion, whose capacitance takes the larger gm', () => {
      const { W, gm_id } = read.transistors![0].values!;
      expect(read.verdict!.verdict).toBe('compliant');
      expect(wide.W).toBeGreaterThan(3 * W);
      expect(wide.gm_id).toBeGreaterThan(gm_id);
      expect(other.cost!.area! / (wide.W * 1e-6)).toBeCloseTo(1, 6);
    });

    it('comes with the highest value between the two', () => {
      const { value, isHigher, gmId } = other.between!;
      expect(isHigher).toBe(true);
      // No gate voltage gives more, and a value just below the top still has two transistors around it.
      expect(at(1.01 * value).verdict!.verdict).not.toBe('compliant');
      const near = at(0.99 * value).transistors![0].values!.gm_id;
      expect(near).toBeLessThan(gmId.M1);
      expect(gmId.M1).toBeLessThan(wide.gm_id);
    });

    it('is used once a limit on the gm/ID leaves only it', () => {
      const min = Math.ceil(other.between!.gmId.M1);
      const limited = at(4.5e8, { 'M1.gm_id': { range: { min } } });
      expect(limited.verdict!.verdict).toBe('compliant');
      expect(limited.transistors![0].values!.W / wide.W).toBeCloseTo(1, 6);
    });
  });
});

describe('a transistor with a typed gm and a typed gds, and its gate to find', () => {
  // Its W is that of its gm and of its gds at one gate voltage. The other W and the current follow from it.
  const typed = { gm: 1.5e-4, gds: 2e-5 };
  const above = (name: string, g: string, d: string, s: string, W: string) =>
    line(name, { g, d, s, W });

  it.each([
    ['one transistor above it', { b: 1.1 }, [above('M2', 'b', 'vdd', 'x', '2*M1.W')]],
    [
      'two above it',
      { b: 1, c: 1.5 },
      [above('M2', 'b', 'y', 'x', '2*M1.W'), above('M3', 'c', 'vdd', 'y', '3*M1.W')],
    ],
  ])('has both with a W that others are tied to: %s', (_, imposed, others) => {
    const file = {
      ...{ formatVersion: 3, title: 'stack' },
      transistors: [line('M1', { d: 'x', ...typed }), ...others].map((t) => ({ ...t, L: 1.8e-7 })),
      imposed: { vdd: VDD, g_M1: 'find', ...imposed },
    } as unknown as FileSheet;
    const { verdict, values } = evaluateSheet(linesOfFile(file), ekvTable());
    expect(verdict!.verdict).toBe('compliant');
    for (const [q, value] of Object.entries(typed))
      expect(values[`M1__${q}`] / value).toBeCloseTo(1, 3);
    expect(values.M2__W / values.M1__W).toBeCloseTo(2, 9);
    for (const { name } of others) expect(values[`${name}__id`] / values.M1__id).toBeCloseTo(1, 3);
  });
});

describe('the two quantities that set a transistor among those that it states', () => {
  it.each([
    [
      ['id', 'W', 'gm'],
      ['W', 'id'],
    ],
    [
      ['W', 'id', 'gm_id'],
      ['gm_id', 'id'],
    ],
    [
      ['gm_gds', 'gm', 'id'],
      ['id', 'gm'],
    ],
    [
      ['ft', 'gm', 'W'],
      ['W', 'gm'],
    ],
    [
      ['ft', 'gm', 'gds'],
      ['ft', 'gm'],
    ],
  ])('of %s are %s, because one gate voltage gives both where some two have one', (stated, set) =>
    expect([...sizedFrom(stated)].sort()).toEqual([...set].sort()),
  );
});
