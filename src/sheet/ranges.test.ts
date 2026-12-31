// The range that a value to find is searched in. A node voltage that states no range takes the one
// that its wiring gives, and a length takes the lengths that its table holds. Anything else, the
// scale of the design, needs a typed range. A node voltage with a typed range is searched there first,
// and then in the range of its wiring.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { runSheet } from './index';
import { constrained, follower } from './followers.fixtures';
import { ldo } from './ldo.fixtures';
import { linesWithLibrary, loadLibrary, sheet, table } from './library.fixtures';
import { linesOfFile, sought, sizesOf } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import type { FileSheet } from './file';
import type { SheetElement, SheetResult, TreeReports } from './types';

/** Every transistor's width in a result, by its path. */
const widths = (r: TreeReports): string[] =>
  [...sizesOf(r)].map(([path, { W }]) => `${path} ${W.toPrecision(6)}`);

const errors = (r: SheetResult): string[] =>
  r.warnings.filter((w) => w.severity === 'error').map((w) => w.message);

describe('a node voltage that states no range', () => {
  it('is searched between the nodes around it, at the design point and at each range end', () => {
    const r = runSheet(sheet('otas/five-transistor-ota.json'), table);
    expect(errors(r)).toEqual([]);
    expect(r.solve).toEqual({ kind: 'settled' });
    const range = r.ranges?.find((x) => x.param === 'V(tail)');
    expect(range).toMatchObject({ from: 'wiring', range: [0, 0.9] });
    expect(range?.author).toBeUndefined();
    const tail = r.rangeEnds?.map((e) => e.items?.find((i) => i.name === 'V(tail)')?.status);
    expect(tail).toEqual(['ok', 'ok']);
  });

  it('is found inside the range of its wiring on each library circuit', () => {
    // The design point only. The searches of a range end are at fixed sizes.
    const p = signedMirrorDemo(table);
    const searched = loadLibrary().flatMap(({ file, doc }) => {
      const r = runSheet({ ...doc, operatingAxes: [] }, table, (n) => ({ n: table, p })[n]);
      const nodes = (r.ranges ?? []).filter(({ param }) => param.startsWith('V('));
      for (const { param, range, from, author } of nodes) {
        const at = `${file} ${param}`;
        expect([at, from, author]).toEqual([at, 'wiring', undefined]);
        expect(r.values[param], at).toBeGreaterThan(range[0]);
        expect(r.values[param], at).toBeLessThan(range[1]);
      }
      return nodes.length ? [file] : [];
    });
    expect(searched).toHaveLength(22);
  });

  it('lands where each transistor is in its region, and else where it comes the closest to that', () => {
    // The current sink is in saturation from 0.28 V, and the follower to about 0.7 V.
    const landing = (...roots: number[]): number => {
      // The last factor keeps a relation with one root from being solved without a search.
      const factors = [...roots.map((x) => `(V(out) - ${x})`), '(1 + V(out)^2)'];
      const r = runSheet(constrained(factors.join('*'), 0), table);
      expect(r.solve).toEqual({ kind: 'settled' });
      return r.values['V(out)'];
    };
    expect(landing(0.05, 0.5, 0.85)).toBeCloseTo(0.5, 4);
    expect(landing(0.05, 0.85)).toBeCloseTo(0.85, 4);
    expect(landing(0.05, 0.85, 0.88)).toBeCloseTo(0.85, 4);
    expect(landing(0.27, 0.88)).toBeCloseTo(0.27, 4);
    expect(landing(0.85)).toBeCloseTo(0.85, 4);
  });

  it('takes a range from the nodes beyond a node whose voltage is not known either', () => {
    // Through the channels, node net1 is next to net2 and net3 only, and their voltages follow from it.
    const r = runSheet(ldo, table, (n) => (n === 'p' ? signedMirrorDemo(table) : table));
    expect(r.ranges!.find((x) => x.param === 'V(net1)')).toMatchObject({
      range: [0, 1.8],
      from: 'wiring',
    });
  });

  it('inside a block, is found with the same design as on its own', () => {
    const path = 'otas/differential-pair-tail';
    const pair = runSheet(sheet(`${path}.json`), table);
    const wrapped = runSheet(
      linesWithLibrary({ formatVersion: 3, title: 'top', blocks: [{ name: 'pair', ref: path }] }),
      table,
    );
    expect(errors(wrapped)).toEqual([]);
    const [block] = wrapped.blocks!;
    expect(block.solve).toEqual({ kind: 'settled' });
    expect(block.values!['V(tail)']).toBeCloseTo(pair.values['V(tail)'], 6);
    expect(widths(block)).toEqual(widths(pair));
  });
});

describe('a node that a source can take above the supplies', () => {
  const nmos = (name: string, nodes: string) => ({
    ...wired(name, 'n', `${nodes} gnd`),
    ...{ L: 5e-7, W: 1e-6, region: 'none' as const },
  });
  const diodes = [nmos('M1', 'top top mid'), nmos('M2', 'mid mid gnd')];
  const part = (kind: SheetElement['kind'], from: string, to: string, value: number) => ({
    ...{ name: `${kind}_${from}`, kind, value },
    between: [from, to] as [string, string],
  });
  /** The voltage of a node of two diodes in series, with other parts. */
  const levelIn = (node: string, circuit: Partial<FileSheet>): number => {
    const file: FileSheet = {
      ...{ formatVersion: 3, title: 'two diodes', transistors: diodes },
      ...circuit,
    };
    const { verdict, nodes } = runSheet(linesOfFile(file), table);
    expect(verdict?.verdict).toBe('compliant');
    return nodes!.levels[node]!.level;
  };

  it('has the same voltage under a current of the test bench with a supply and without one', () => {
    const load = { ...part('I', 'gnd', 'top', 1e-6), testbench: true };
    // The typed gate voltage of M3 is no supply.
    const transistors = [...diodes, nmos('M3', 'top low gnd')];
    const alone = levelIn('top', { transistors, imposed: { low: 0.3 }, elements: [load] });
    expect(alone).toBeGreaterThan(0.6);
    const supplied = levelIn('top', {
      ...{ transistors, imposed: { low: 0.3, vdd: 1.8 } },
      elements: [load, part('R', 'vdd', 'gnd', 1e6)],
    });
    expect(supplied).toBeCloseTo(alone, 6);
  });

  it('can be above the supply where a voltage source stands on it', () => {
    const elements = [part('V', 'x', 'vdd', 0.3), part('R', 'x', 'top', 100)];
    expect(levelIn('top', { imposed: { vdd: 1.2 }, elements })).toBeGreaterThan(1.2);
  });

  it('can be beyond the supplies where a voltage source is between two nodes', () => {
    const elements = [
      ...[part('R', 'vdd', 'top', 1e4), part('V', 'a', 'b', 2)],
      ...[part('R', 'a', 'vdd', 1e4), part('R', 'b', 'gnd', 1e5)],
    ];
    expect(levelIn('b', { imposed: { vdd: 1.2 }, elements })).toBeLessThan(0);
  });
});

describe('a node voltage with a typed range', () => {
  const swept = generateDemoDevice({
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.05 },
  });
  /** The follower with a supply of 1.8 V. The voltage V_b of its gate is to find from `min` to `max`. */
  const biased = (min: number, max: number, required: FileSheet['required']) =>
    follower('V_b', {
      params: [sought('V_b', min, max, 'V')],
      imposed: { vdd: 1.8, vb: 0.55 },
      required,
    });
  // V(out) = 0.4 V puts the gate near 0.92 V.
  const out = { 'V(out)': 0.4 };
  const found = 0.4 + lookupVgs();
  const search = (r: SheetResult) =>
    (r.items ?? []).find((i) => i.kind === 'search' && i.name === 'V_b');
  const rangeOf = (r: SheetResult) => r.ranges?.find((x) => x.param === 'V_b');

  /** The gate-source voltage of the follower, from a run with its output at 0.4 V. */
  function lookupVgs(): number {
    const r = runSheet(follower('find', { imposed: { vdd: 1.8, vb: 0.55 }, required: out }), swept);
    return r.values['V(in)'] - r.values['V(out)'];
  }

  it('is the limit of the voltage, and a note says that it is searched there', () => {
    const r = runSheet(biased(0.8, 1.2, out), swept);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)).toEqual({
      param: 'V_b',
      range: [0.8, 1.2],
      from: 'wiring',
      author: [0.8, 1.2],
      wires: ['in'],
      wiring: { range: [0.8, 1.2], below: '', above: '', limit: { min: 0.8, max: 1.2 } },
      note: expect.any(String),
    });
    expect(r.warnings.filter((w) => w.rule === 'sheet-range' && w.location === 'V_b')).toHaveLength(
      1,
    );
  });

  it.each([
    [0.7, 1.1, 0.9],
    [1.1, 1.5, 1.3],
  ])('from %s V to %s V picks the root at %s V, where the statement has two', (min, max, root) => {
    const r = runSheet(biased(min, max, { '(V_b - 0.9)*(V_b - 1.3)': 0 }), swept);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.V_b).toBeCloseTo(root, 5);
  });

  it.each([
    ['below the root', 0.3, 0.5, 'max', 0.5],
    // Only its low end is at a voltage that the circuit allows.
    ['that touches the range of the wiring at one point', 1.8, 2.5, 'min', 1.8],
  ])('%s: the value found and the end that it misses are named', (_, min, max, end, limit) => {
    const r = runSheet(biased(min, max, out), swept);
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)?.outside).toBe(r.values.V_b);
    expect(search(r)).toMatchObject({
      status: 'failed',
      cause: { kind: 'outside-range', data: { value: r.values.V_b, end, limit } },
    });
    expect(r.verdict?.verdict).toBe('non-compliant');
  });

  it('wider than its wiring is searched as typed, and a root where the circuit has no voltage is dropped', () => {
    const r = runSheet(biased(-0.5, 2.5, out), swept);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)).toMatchObject({ range: [-0.5, 2.5], author: [-0.5, 2.5] });
    // One root is at -0.2 V, where the transistor carries no current.
    const two = runSheet(biased(-0.5, 2.5, { '(V_b + 0.2)*(V_b - 1)': 0 }), swept);
    expect(two.verdict?.verdict).toBe('compliant');
    expect(two.values.V_b).toBeCloseTo(1, 6);
  });

  it('holds a gate above every source, because nothing in the circuit limits a gate', () => {
    const above = runSheet(biased(0, 2.5, { 'V_b*V_b': 4 }), swept);
    expect(above.values.V_b).toBeCloseTo(2, 6);
    expect(above.verdict?.verdict).toBe('compliant');
    // The one root is at 4 V, above the typed range and above what the tables hold.
    const none = runSheet(biased(0, 2.5, { 'V_b*V_b': 16 }), swept);
    expect(none.solve).toMatchObject({ kind: 'no-solution', unknown: 'V_b', range: [0, 2.5] });
    expect(errors(none)[0]).toMatch(/^No V_b between 0\sV and 2\.5\sV gives V_b\*V_b = 16\sV²\./);
    expect(none.verdict?.verdict).toBe('non-compliant');
  });

  it('wholly outside its wiring gives the value, and says that it is outside the typed range', () => {
    const r = runSheet(biased(2, 2.5, out), swept);
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)).toMatchObject({ range: [2, 2.5], author: [2, 2.5], outside: r.values.V_b });
    // The same answer as for a typed range that shares a part with the wiring's and does not hold it.
    const part = runSheet(biased(found + 0.2, 2.5, out), swept);
    expect(part.values.V_b).toBeCloseTo(found, 6);
    for (const { verdict } of [r, part])
      expect(verdict).toMatchObject({
        verdict: 'non-compliant',
        failed: [{ name: 'V_b', cause: { kind: 'outside-range' } }],
      });
  });

  it('keeps its value where the table ends inside the range of its wiring', () => {
    // The table stops at a source-body voltage of 0.9 V, and node out can take 1.8 V.
    const t = generateDemoDevice({
      vds: { min: 0, max: 1.8, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    const r = runSheet(biased(0.8, 1.2, { '(V_b - 0.9)*(V_b - 1.3)': 0 }), t);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values['V(out)']).toBeGreaterThan(0.3);
  });

  describe('inside a block', () => {
    /** The biased follower as a block, whose supply is a port. */
    const inBlock = (min: number, max: number, required: FileSheet['required']): SheetResult => {
      const sheet: FileSheet = {
        formatVersion: 3,
        title: 'Follower',
        ports: ['vdd'],
        params: [sought('V_b', min, max, 'V')],
        transistors: [
          { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, W: 1e-5, id: 2e-5 },
          { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7 },
        ],
        imposed: { in: 'V_b', vb: 0.55 },
        required,
        provides: ['V_b'],
      };
      return runSheet(
        linesOfFile({
          formatVersion: 3,
          title: 'Parent',
          imposed: { vdd: 1.8 },
          sheets: [{ name: 's', sheet }],
          blocks: [{ name: 'f', ref: 's', ports: { vdd: 'vdd' } }],
        }),
        swept,
      );
    };

    it('is searched in the typed range first, and a value beyond it is named as on the top sheet', () => {
      const r = inBlock(0.8, 1.2, out);
      expect(r.verdict?.verdict).toBe('compliant');
      expect(r.values.f__V_b).toBeCloseTo(found, 6);
      const beyond = inBlock(0.3, 0.5, out);
      expect(search(beyond)).toMatchObject({
        path: ['f'],
        status: 'failed',
        cause: {
          kind: 'outside-range',
          data: { value: beyond.values.f__V_b, end: 'max', limit: 0.5 },
        },
      });
      expect(beyond.values.f__V_b).toBeCloseTo(found, 6);
      expect(beyond.verdict?.verdict).toBe('non-compliant');
    });

    it('is found above every source where the typed range holds it, because nothing in the circuit limits a gate', () => {
      const r = inBlock(0, 2.5, { 'V_b*V_b': 4 });
      expect(search(r)).toMatchObject({ path: ['f'], status: 'ok' });
      expect(r.values.f__V_b).toBeCloseTo(2, 6);
      expect(r.verdict?.verdict).toBe('compliant');
    });
  });

  it('beside a proof: another value with no root in its typed range changes no verdict', () => {
    // The gate at 0.2 V is too low for the follower, which is proved. Z shows nothing about the values
    // outside its range.
    const r = runSheet(
      follower(0.2, { params: [sought('Z', 0, 1)], required: { 'Z*Z': -1 } }),
      swept,
    );
    const failed = (r.items ?? []).filter((i) => i.kind === 'search' && i.status === 'failed');
    expect(failed.map((i) => [i.name, i.status === 'failed' && i.cause.kind])).toEqual([
      ['Z', 'none-in-range'],
      ['V(out)', 'no-solution'],
    ]);
    expect(r.verdict?.verdict).toBe('no-operating-point');
  });
});

describe('a length that states no range', () => {
  const devBias = generateDemoDevice({
    vds: { min: 0, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.05 },
  });
  /** A diode of 0.5 µm width that carries 1.6 µA, with its length to find for the gate voltage. */
  const bias = (gate: number) =>
    linesOfFile({
      formatVersion: 3,
      title: 'diode at a set drop, at a set width',
      params: [{ name: 'L_d', owner: 'choice', value: 'find', unit: 'm' }],
      imposed: { d: gate },
      transistors: [{ ...wired('M1', 'n', 'd d gnd gnd'), L: 'L_d', id: 1.6e-6 }],
      required: { 'M1.W': 0.5e-6 },
    });

  it("is searched over the lengths its table holds, from the process's shortest", () => {
    // The gate-source voltage of this diode at 1 µm, which the table stores.
    const r = runSheet(bias(0.53831), devBias);
    expect(errors(r)).toEqual([]);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(Math.abs(r.values.M1__W / 0.5e-6 - 1)).toBeLessThan(1e-4);
    const range = r.ranges?.find((x) => x.param === 'L_d');
    const lengths = devBias.grid.axes.find((a) => a.name === 'l')!.values;
    expect(range).toMatchObject({
      from: 'table',
      range: [lengths[0], lengths[lengths.length - 1]],
    });
  });

  it('says the table does not reach, not that the design fails, where no length it holds will do', () => {
    const r = runSheet(bias(0.7), devBias);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).toMatchObject({ kind: 'no-solution', unknown: 'L_d', from: 'table' });
    expect(r.solve && 'message' in r.solve ? r.solve.message : '').toMatch(
      /^V_GS of M1 700\smV\s\/\s609\smV\s\+91\smV at L_d = 2\sµm\. The tool found no L_d that gives M1 the V_GS that it needs\. Load a table that holds a wider range of lengths\.$/,
    );
  });
});
