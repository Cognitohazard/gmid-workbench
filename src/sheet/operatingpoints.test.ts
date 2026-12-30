// The operating points of circuits whose transistors have a typed width and length.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns, withoutColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { ekvTable, ekvTablesFrom0V6 } from '../demo/ekv.fixtures';
import { openCircuit, withSearches, type Circuit } from './circuit';
import {
  describe as textOf,
  lineText,
  findingsOf,
  nearProofLine,
  noPointLine,
  textOf as reasonOf,
} from './describe';
import { evaluateSheet, type EvaluateOptions } from './eval';
import { runSheet } from './index';
import { listedReports, runVerdict } from './items';
import { heldOn, wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { split, type FileElement, type FileSheet } from './file';
import type { LinedSheet } from './lines';
import type { Item, Verdict } from './states';
import { checkedAt } from './trial.fixtures';
import type { SheetBlockReport } from './types';
import { pointBeyond, sizedVoltages, type SizedVoltages } from './sizedvoltages';
import { columnOf } from '../read';

const n = ekvTable();
const p = signedMirrorDemo(n);
const byName = Object.assign((name: string) => ({ n, p })[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const linesOf = (file: Partial<FileSheet>): LinedSheet =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...file });
function circuitOf(file: Partial<FileSheet>): Circuit {
  const doc = linesOf(file);
  const asked = { doc, table: n, resolveDevice: byName };
  return openCircuit({ ...asked, doc: withSearches(asked) });
}
/** The operating points of a circuit, as far as its searched voltages need them. */
const pointsOf = (file: Partial<FileSheet>): SizedVoltages | undefined => {
  const circuit = circuitOf(file);
  return sizedVoltages(circuit, circuit.graph.searched.flat());
};
const sized = (name: string, type: 'n' | 'p', nodes: string, W: number, L = 5e-7) => ({
  ...wired(name, type, nodes),
  L,
  W,
});
const valuesOf = (found: SizedVoltages | undefined, name: string): number[] =>
  found!.points.map((point) => point.get(`V(${name})`)!.at).sort((a, b) => a - b);

const resistors = (...all: readonly [from: string, to: string, ohms: number][]) =>
  all.map(([from, to, value], i) => ({
    name: `R${i + 1}`,
    kind: 'R' as const,
    between: [from, to] as [string, string],
    value,
  }));

/** A five-transistor OTA as a follower. */
const follower = (input: number): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, in: input, vb: 0.55 },
  transistors: [
    sized('M1', 'n', 'x in tail gnd', 1e-5),
    sized('M2', 'n', 'out out tail gnd', 1e-5),
    sized('M3', 'p', 'x x vdd vdd', 5e-6),
    sized('M4', 'p', 'out x vdd vdd', 5e-6),
    sized('M5', 'n', 'tail vb gnd gnd', 1e-5, 1e-6),
  ],
});

/** Two inverters, each with its input on the output of the other. */
const latch: Partial<FileSheet> = {
  imposed: { vdd: 1.8 },
  transistors: [
    sized('M1', 'n', 'a b gnd gnd', 1e-6),
    sized('M2', 'p', 'a b vdd vdd', 1e-6),
    sized('M3', 'n', 'b a gnd gnd', 1e-6),
    sized('M4', 'p', 'b a vdd vdd', 1e-6),
  ],
};

describe('the operating points of a circuit with typed sizes', () => {
  it('are one for an OTA', () => {
    const found = pointsOf(follower(0.9));
    expect(found).toMatchObject({ isAll: true, points: [{}] });
    // The normal calculation finds the same voltages, and an output close to the input.
    const { values } = evaluateSheet(linesOf(follower(0.9)), n, byName);
    for (const name of ['x', 'tail'])
      expect(valuesOf(found, name)[0]).toBeCloseTo(values[`V(${name})`], 6);
    expect(values['V(out)']).toBeCloseTo(0.9, 1);
  });

  it('are all found for two inverters in a loop', () => {
    const found = pointsOf(latch);
    expect(found).toMatchObject({ isAll: true, points: [{}, {}, {}] });
    const [low, middle, high] = valuesOf(found, 'a');
    expect(low).toBeLessThan(0.01);
    expect(high).toBeGreaterThan(1.79);
    // The two inverters are alike, so they share their voltages.
    valuesOf(found, 'b').forEach((v, i) => expect(v).toBeCloseTo([low, middle, high][i], 9));
    // One output is high where the other one is low.
    for (const point of found!.points)
      expect(point.get('V(a)')!.at + point.get('V(b)')!.at).toBeCloseTo(
        point.get('V(a)')!.at === middle ? 2 * middle : low + high,
        9,
      );
  });

  it('are found where the width of a transistor follows from those of others', () => {
    const { transistors = [], ...all } = latch;
    const [m1, m2, m3, m4] = transistors;
    // The width of M4 waits for that of M3, and no width needs a voltage.
    const tied = [m1, { ...m2, W: 'wide' }, { ...m3, W: 'M1.W' }, { ...m4, W: 'M3.W' }];
    const found = pointsOf({
      ...all,
      transistors: tied,
      equations: [{ name: 'wide', expr: 'M1.W' }],
    });
    const typed = valuesOf(pointsOf(latch), 'a');
    expect(valuesOf(found, 'a')).toHaveLength(3);
    valuesOf(found, 'a').forEach((v, i) => expect(v).toBeCloseTo(typed[i], 9));
  });

  it('are none where no voltage between the supplies gives the current', () => {
    const found = pointsOf({
      imposed: { vdd: 1.8, in: 0.3 },
      transistors: [sized('M1', 'n', 'vdd in out gnd', 1e-6)],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    });
    expect(found).toMatchObject({ isAll: true, points: [] });
  });

  it('give the one with every transistor in saturation where a circuit has several', () => {
    const file: Partial<FileSheet> = {
      imposed: { vdd: 0.6 },
      transistors: [
        sized('M1', 'n', 'a b gnd gnd', 3.9e-7),
        sized('M2', 'p', 'a b vdd vdd', 1.1e-6),
        sized('M3', 'n', 'b a gnd gnd', 4.6e-7),
        sized('M4', 'p', 'b a vdd vdd', 9.2e-7),
      ],
    };
    const { points } = pointsOf(file)!;
    expect(points).toHaveLength(3);
    // The first point has one output at ground. The balanced one lies between the two others.
    expect(points[0].get('V(a)')!.at).toBeLessThan(0.01);
    expect(evaluateSheet(linesOf(file), n, byName).values['V(a)']).toBeCloseTo(0.3123, 3);
  });

  it('are left to the searches where not every range could be tried', () => {
    // The current is the same at each V_DS, so each output voltage holds the balance of the two transistors.
    const demo = generateDemoDevice({ vds: { min: 0, max: 1.8, step: 0.05 } });
    const { shape } = demo.grid;
    const row = shape[2];
    const flat = columnOf(demo.grid, 'id')!.map(
      (_, i, id) => id[i + (18 - (Math.floor(i / row) % shape[1])) * row],
    );
    const table = withoutColumns(withColumns(demo, { id: flat }), ['gds']);
    const tables = { n: table, p: signedMirrorDemo(table) };
    const byItsName = Object.assign((name: string) => tables[name as 'n' | 'p'], {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    });
    const inverter = {
      imposed: { vdd: 1 / 64, in: 1 / 128 },
      transistors: [
        { ...sized('M1', 'n', 'out in gnd gnd', 1e-6), region: 'none' as const },
        { ...sized('M2', 'p', 'out in vdd vdd', 1e-6), region: 'none' as const },
      ],
    };
    const doc = linesOf(inverter);
    const asked = { doc, table, resolveDevice: byItsName };
    const circuit = openCircuit({ ...asked, doc: withSearches(asked) });
    const found = sizedVoltages(circuit, ['V(out)']);
    // No voltage is the only one, so none is taken. The search then finds one, and the result says it.
    expect(found).toMatchObject({ isAll: false, points: [] });
    const { values, warnings } = evaluateSheet(doc, table, byItsName);
    expect(values['V(out)']).toBeDefined();
    expect(warnings).toContainEqual({
      rule: 'sheet-operating-points',
      severity: 'info',
      message: 'Not every value of V(out) was tried. Another operating point is possible.',
    });
    // A voltage that was not tried can meet a requirement that the found one misses.
    const required = (lhs: string, rhs: number) => {
      const checks = [{ id: 'c', kind: 'critical' as const, lhs, op: '>=' as const, rhs }];
      return evaluateSheet(linesOf({ ...inverter, checks }), table, byItsName);
    };
    expect(required('V(out)', values['V(out)'] - 1e-3).designPoint!.verdict).toBe('compliant');
    const open = required('V(out)', 1);
    expect(open.designPoint!.verdict).toBe('undetermined');
    // The numbers are those of the closest point that was found.
    expect(open.values['V(out)']).toBeGreaterThanOrEqual(values['V(out)']);
    expect(open.values['M1__gm']).toBeDefined();
    expect(open.nodes!.state).toBe('checked-clean');
    expect(lineText(noPointLine(open.designPoint!)!)).toBe('another operating point is possible');
    const [reason] = open.designPoint!.failed;
    expect(reasonOf(reason.cause, reason).body.map(lineText)).toEqual([
      'The tool found one operating point, and it misses a requirement or a typed range.',
      'Not every value of V(out) was tried. Another operating point is possible.',
    ]);
    // It changes nothing that this requirement reads.
    expect(required('V(in)', 1).designPoint!.verdict).toBe('non-compliant');
  });

  describe('of which another one can meet what the found one misses', () => {
    const critical = (id: string, lhs: string, op: '<=' | '>=', rhs: number | string) => ({
      ...{ id, kind: 'critical' as const, lhs, op, rhs },
    });
    const tables = ekvTablesFrom0V6();
    const pick = Object.assign((name: string) => tables[name as 'n' | 'p'], {
      byPolarity: byName.byPolarity,
    });
    const pair = heldOn();
    const run = (file: Partial<FileSheet>) => runSheet(linesOf(file), tables.n, pick);
    const failed = ({ verdict }: { readonly verdict?: Verdict }): [string, string][] =>
      verdict!.failed.map((f) => [f.name, f.cause.kind]);
    const open = ['V(b)', 'V(a)'].map((name) => [name, 'several-points']);

    it('leave the verdict to what fails at every point', () => {
      // The length of M9 is not a stored one, so its gm has an error.
      const beside = sized('M9', 'n', 'vdd bias9 gnd gnd', 2e-6, 7e-7);
      const both = {
        ...pair,
        imposed: { ...pair.imposed, bias9: 0.8 },
        transistors: [...pair.transistors, { ...beside, region: 'none' as const }],
      };
      const { values, verdict } = run(both);
      expect(verdict!.verdict).toBe('compliant');
      const out = critical('out', 'V(b)', '<=', 1);
      const gm = (times: number) => critical('gm', 'M9.gm', '>=', values['M9__gm'] * times);
      // Within the error of the table alone, and with the other one that is open.
      expect(run({ ...both, checks: [gm(1.0002)] }).verdict!.verdict).toBe('borderline');
      const within = run({ ...both, checks: [out, gm(1.0002)] });
      expect(within.verdict!.verdict).toBe('undetermined');
      expect(failed(within)).toEqual(open);
      const clear = run({ ...both, checks: [out, gm(5)] });
      expect(clear.verdict!.verdict).toBe('non-compliant');
      expect(failed(clear)).toEqual([['gm', 'fails']]);
      // Each requirement still has its numbers.
      expect(clear.checks.map(({ id, status }) => [id, status])).toEqual([
        ['out', 'fail'],
        ['gm', 'fail'],
      ]);
      expect(clear.values['V(b)']).toBe(values['V(b)']);
    });

    it('leave the typed range of a voltage open', () => {
      const ranged = (max: number, checks: FileSheet['checks'] = []) => {
        const { sheet, design } = split({ formatVersion: 3, title: 'A', ...pair, checks });
        const values = { ...design.values, 'V(b)': { value: 'find', range: { max } } } as const;
        return runSheet(linesOfFile(sheet, { ...design, values }), tables.n, pick);
      };
      const wide = ranged(1.8);
      expect(wide.verdict!.verdict).toBe('compliant');
      // The range has the same verdict as a requirement at the same limit.
      expect(ranged(1.8, [critical('out', 'V(b)', '<=', 1)]).verdict!.verdict).toBe('undetermined');
      const narrow = ranged(1);
      expect([narrow.verdict!.verdict, failed(narrow)]).toEqual(['undetermined', [open[1]]]);
      expect(narrow.values['V(b)']).toBeCloseTo(wide.values['V(b)'], 6);
    });

    it('leave a requirement open in the sheet of a block and in the sheet above it', () => {
      const { imposed, transistors, elements } = pair;
      const out = [critical('out', 'V(b)', '<=', 1)];
      const ports = { vdd: 'vdd', c: 'c', b: 'b' };
      const cell = { ports: Object.keys(ports), transistors, elements: elements.slice(0, 1) };
      const above = (sheet: object, over: object) => {
        const block = { formatVersion: 3, title: 'inside', ...sheet };
        return run({ sheets: [{ name: 'inside', sheet: block }], ...over } as Partial<FileSheet>);
      };
      const blocks = [{ name: 'a', ref: 'inside', ports }];
      const around = { imposed, elements: elements.slice(1), blocks };
      for (const r of [
        above(cell, { ...around, checks: out }),
        above({ ...cell, checks: out }, around),
      ]) {
        expect(r.verdict!.verdict).toBe('undetermined');
        expect(failed(r)).toEqual(open);
        expect(r.values['V(b)']).toBeGreaterThan(1);
        const a = r.blocks!.find((b) => b.name === 'a')!;
        expect(a.verdict!.verdict).toBe('undetermined');
        expect(failed(a)).toEqual([open[1]]);
      }
      // A block that only reads the voltage has none of the two in its own list.
      const reader = {
        params: [{ name: 'Vx', owner: 'spec', value: 1, unit: 'V' }],
        checks: [critical('low', 'Vx', '<=', 1)],
      };
      const readers = [{ name: 'r', ref: 'inside', params: { Vx: 'V(b)' } }];
      const r = above(reader, { ...pair, blocks: readers }).blocks!.find((b) => b.name === 'r')!;
      expect(r.checks.map(({ status }) => status)).toEqual(['fail']);
      expect(r.verdict!.verdict).toBe('undetermined');
      expect(failed(r)).toEqual([['low', 'several-points']]);
    });
  });

  it('are those inside the tables, where the limits past an end of a table leave others open', () => {
    // Without the low drain-source voltages, the table says little of a transistor that conducts there.
    const high = generateEkvDevice({ vds: { min: 0.3, max: 1.8, step: 0.05 } });
    const tables = { n: high, p: signedMirrorDemo(high) };
    const pick = Object.assign((name: string) => tables[name as 'n' | 'p'], {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    });
    const doc = linesOf(latch);
    const asked = { doc, table: high, resolveDevice: pick };
    const circuit = openCircuit({ ...asked, doc: withSearches(asked) });
    const names = circuit.graph.searched.flat();
    expect(sizedVoltages(circuit, names)!.isAll).toBe(false);
    expect(sizedVoltages(circuit, names, 'in-table')).toMatchObject({ isAll: true, points: [{}] });
    const { values, warnings } = evaluateSheet(doc, high, pick);
    expect(values['V(a)']).toBeCloseTo(0.9, 0);
    expect(warnings.filter(({ rule }) => rule === 'sheet-operating-points')).toEqual([]);
  });

  it('compare the voltage across a source with the error of the tables, where it rests on several', () => {
    // The gate of M6 is above the output of the follower by a V_GS, and so above the 1.2 V of the source.
    const file = follower(0.9);
    const { verdict } = evaluateSheet(
      linesOf({
        ...file,
        imposed: { ...file.imposed, low: 1.2 },
        transistors: [...file.transistors!, sized('M6', 'n', 'vc vc out gnd', 1e-6)],
        elements: [{ name: 'I1', kind: 'I', between: ['low', 'vc'], value: 1e-6 }],
      }),
      n,
      byName,
    );
    expect(verdict).toMatchObject({
      verdict: 'no-operating-point',
      failed: [{ name: 'voltage across I1' }],
    });
  });

  it('can lie beyond the supplies, where an ideal current source takes a node there', () => {
    // A follower with its body on its source. Where its gate and its drain are 0.7 V lower, so is its output.
    const lowered = (by: number): Partial<FileSheet> => ({
      imposed: { vdd: 1.7 - by, in: 1 - by },
      transistors: [sized('M1', 'n', 'vdd in out out', 1e-6)],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    });
    const out = valuesOf(pointsOf(lowered(0)), 'out')[0] - 0.7;
    expect(out).toBeLessThan(-0.1);
    expect(pointsOf(lowered(0.7))).toMatchObject({ isAll: true, points: [] });
    const circuit = circuitOf(lowered(0.7));
    const { values, source } = pointBeyond(circuit, circuit.graph.searched.flat())!;
    expect(values.get('V(out)')!.at).toBeCloseTo(out, 9);
    expect(source!.element.name).toBe('I1');
    // The search for V(out) stays between the supplies, and it shows that no such voltage is there.
    const { verdict } = evaluateSheet(linesOf(lowered(0.7)), n, byName);
    expect(verdict).toMatchObject({ verdict: 'no-operating-point', failed: [{ name: 'V(out)' }] });
  });

  it('give the numbers of a sheet in which an ideal source takes a gate above the supply', () => {
    const { values, verdict } = evaluateSheet(
      linesOf({
        imposed: { vdd: 1, in: 0.6 },
        transistors: [
          sized('M1', 'n', 'x in gnd gnd', 1e-6),
          sized('M2', 'n', 'vdd vc x x', 1e-6),
          sized('M3', 'n', 'vc vc gnd gnd', 2e-7),
        ],
        elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'vc'], value: 5e-5 }],
      }),
      n,
      byName,
    );
    expect(values['V(vc)']).toBeGreaterThan(1.1);
    expect(values['V(x)']).toBeCloseTo(0.508, 3);
    expect(verdict).toMatchObject({
      verdict: 'no-operating-point',
      failed: [{ name: 'voltage across I1' }],
    });
  });

  it('are found where a node hardly sets the current of any transistor', () => {
    // An input stage with both polarities before a folded cascode. At a low input, the lower pair is off.
    const stage = (input: number): Partial<FileSheet> => ({
      imposed: { vdd: 1.2, in: input, vbn: 0.55, vbp: 0.65, vcn: 0.8, vcp: 0.4 },
      transistors: [
        ...['l', 'r'].flatMap((side) => {
          const out = side === 'l' ? 'x' : 'out';
          return [
            sized(`N${side}`, 'n', `fp${side} in tn gnd`, 1e-5),
            sized(`P${side}`, 'p', `fn${side} in tp vdd`, 1e-5),
            sized(`PS${side}`, 'p', `fp${side} x vdd vdd`, 1.2e-5),
            sized(`PC${side}`, 'p', `${out} vcp fp${side} vdd`, 6e-6),
            sized(`NC${side}`, 'n', `${out} vcn fn${side} gnd`, 6e-6),
            sized(`NS${side}`, 'n', `fn${side} vbn gnd gnd`, 1.2e-5),
          ];
        }),
        sized('NT', 'n', 'tn vbn gnd gnd', 4e-6),
        sized('PT', 'p', 'tp vbp vdd vdd', 4e-6),
      ].map((t) => ({ ...t, region: 'none' as const })),
    });
    const [low, , high] = [0.2, 0.6, 1].map((input) => {
      const { values, verdict } = evaluateSheet(linesOf(stage(input)), n, byName);
      expect(verdict!.verdict).toBe('compliant');
      expect(values['V(out)']).toBeCloseTo(values['V(x)'], 6);
      return values;
    });
    expect(low['V(tn)']).toBeLessThan(1e-3);
    expect(high['V(tp)']).toBeGreaterThan(1.199);
  });

  /** Resistors, each with its two nodes and its resistance. */
  it('are found where a small resistor joins two nodes with large ones', () => {
    // KCL over the two nodes together doesn't read the current of the small resistor.
    const joined = (ohms: number): number => {
      const found = pointsOf({
        imposed: { vdd: 1.2, in: 0.6 },
        transistors: [
          { ...sized('M1', 'n', 'a in gnd gnd', 1e-6), region: 'none' },
          { ...sized('M2', 'n', 'b b gnd gnd', 1e-6), region: 'none' },
        ],
        elements: resistors(['vdd', 'a', 64e3], ['a', 'b', ohms], ['b', 'gnd', 128e3]),
      });
      expect(found).toMatchObject({ isAll: true, points: [{}] });
      return (valuesOf(found, 'a')[0] - valuesOf(found, 'b')[0]) / ohms;
    };
    // Almost the same current passes a small resistor of any value.
    for (const ohms of [0.01, 0.1, 125]) expect(joined(ohms) / joined(1)).toBeCloseTo(1, 2);
  });

  describe('of a pair with a resistor at each source', () => {
    /** The second side is a copy of the first one, so the sheet also states that both carry one current. */
    const pair = (Rs: string, value: number): Partial<FileSheet> => ({
      imposed: { vdd: 1.8, in: 1.05, vb: 0.55 },
      params: [{ name: 'x', owner: 'choice', value }],
      equations: [{ name: 'Rs', expr: Rs, unit: 'Ohm' }],
      transistors: [
        { ...sized('M1', 'n', 'vdd in sp gnd', 1e-5), region: 'none' },
        { ...wired('M2', 'n', 'vdd in sn gnd'), placed: 'M1' },
        { ...sized('MT', 'n', 'tail vb gnd gnd', 1e-5), region: 'none' },
      ],
      elements: ['sp', 'sn'].map((node) => ({
        name: `R_${node}`,
        kind: 'R',
        between: [node, 'tail'],
        value: 'Rs',
      })),
    });
    const tailOf = (doc: LinedSheet): number => {
      const { values, verdict } = evaluateSheet(doc, n, byName);
      expect(verdict!.verdict).toBe('compliant');
      return values['V(tail)'];
    };
    // The same pair with both sources on the tail.
    const direct = tailOf(
      linesOf({
        imposed: { vdd: 1.8, in: 1.05, vb: 0.55 },
        transistors: [
          { ...sized('M1', 'n', 'vdd in tail gnd', 2e-5), region: 'none' },
          { ...sized('MT', 'n', 'tail vb gnd gnd', 1e-5), region: 'none' },
        ],
      }),
    );

    it('are found for a resistor of any size', () => {
      for (const Rs of [0, 1e-6, 1e-3, 1])
        expect(tailOf(linesOf(pair('x', Rs)))).toBeCloseTo(direct, 4);
    });

    it('read a resistance that the typed values make 0 as a wire', () => {
      const { values } = evaluateSheet(linesOf(pair('1e4*(x - 1)', 1)), n, byName);
      expect(values['V(sp)']).toBe(values['V(tail)']);
      expect(values['V(tail)']).toBeCloseTo(direct, 4);
    });

    it('do not take a resistance for typed that reads a value to find', () => {
      // At 0 Ohm the other branch would hold, so this one is not a wire.
      const file = pair('Rx > 1 ? 10 : 0', 0);
      const found = { name: 'Rx', owner: 'choice', value: 'find', unit: 'Ohm' } as const;
      const params = [...file.params!, { ...found, range: { min: 10, max: 1e5 } }];
      const elements = [
        ...file.elements!,
        {
          name: 'RD',
          kind: 'R' as const,
          between: ['vdd', 'ref'] as [string, string],
          value: 'Rx',
        },
      ];
      const doc = linesOf({
        ...file,
        params,
        elements,
        required: { 'V(ref)': 0.9 },
        transistors: [
          ...file.transistors!,
          { ...sized('MR', 'n', 'ref vb gnd gnd', 1e-6), region: 'none' },
        ],
      });
      const { values, verdict } = evaluateSheet(doc, n, byName);
      expect(verdict!.verdict).toBe('compliant');
      expect(values['V(sp)'] - values['V(tail)']).toBeGreaterThan(1e-6);
    });

    it('read such a wire in any order of the equations', () => {
      const file = pair('Ry', 0);
      const others = [
        { name: 'Ry', expr: 'Rx', unit: 'Ohm' },
        { name: 'Rx', expr: '1e3*x', unit: 'Ohm' },
      ];
      const equations = [...file.equations!, ...others];
      for (const list of [equations, [...equations].reverse()])
        expect(tailOf(linesOf({ ...file, equations: list }))).toBeCloseTo(direct, 4);
    });
  });

  it('are found where rounding hides that one node sum follows from the others', () => {
    // The conductances are from 1e-11 S to 0.02 S.
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8 },
      transistors: [
        sized('M1', 'n', 'a b gnd gnd', 4.06e-6),
        sized('M2', 'n', 'b a gnd gnd', 4.06e-6),
        sized('M3', 'n', 'd c gnd gnd', 1.73e-5),
      ].map((t) => ({ ...t, region: 'none' as const })),
      elements: [
        ...resistors(
          ['a', 'vdd', 2.65e9],
          ['b', 'a', 7.38e8],
          ['c', 'a', 1.86e9],
          ['d', 'c', 8.48e5],
          ['e', 'b', 9.66e10],
          ['vdd', 'b', 48.8],
          ['a', 'b', 1040],
          ['d', 'e', 87],
        ),
        { name: 'I1', kind: 'I', between: ['vdd', 'a'], value: 3.88e-7 },
      ],
    };
    expect(pointsOf(file)).toMatchObject({ isAll: true, points: [{}] });
  });

  it('are found where a very large resistor sets the voltage of a gate', () => {
    // Only 28.2 GOhm gives node x its voltage. No current passes it, so node x is at the voltage of the drain.
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8 },
      transistors: [{ ...sized('M1', 'n', 'a g gnd gnd', 1.26e-5), region: 'none' }],
      elements: resistors(['vdd', 'a', 2.1e4], ['a', 'x', 2.82e10], ['x', 'g', 2.51]),
    };
    expect(pointsOf(file)).toMatchObject({ isAll: true, points: [{}] });
    const { values, verdict } = evaluateSheet(linesOf(file), n, byName);
    expect(verdict!.verdict).toBe('compliant');
    for (const node of ['x', 'g']) expect(values[`V(${node})`]).toBeCloseTo(values['V(a)'], 9);
  });

  it('are found where resistors join nodes without a current', () => {
    // No current passes nodes n1 to n4, so each one is at the supply.
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.2 },
      transistors: [{ ...sized('M1', 'n', 'a a gnd gnd', 2e-6), region: 'none' }],
      elements: resistors(
        ['vdd', 'a', 0.082],
        ['vdd', 'n4', 0.0197],
        ['n4', 'n3', 424e3],
        ['n3', 'n2', 2990],
        ['n2', 'n1', 9010],
        ['n2', 'n3', 0.135],
        ['n1', 'n3', 94100],
      ),
    };
    expect(pointsOf(file)).toMatchObject({ isAll: true, points: [{}] });
    const { values, verdict } = evaluateSheet(linesOf(file), n, byName);
    expect(verdict!.verdict).toBe('compliant');
    for (const name of ['n1', 'n2', 'n3', 'n4']) expect(values[`V(${name})`]).toBeCloseTo(1.2, 10);
  });

  it('are found close to the width at which a comparator starts to keep its state', () => {
    // Each output drives a diode and the load of the other output.
    const core = (ratio: number, checks: FileSheet['checks'] = []): Partial<FileSheet> => ({
      imposed: { vdd: 1.2, in: 0.7, vb: 0.55 },
      transistors: [
        sized('M1', 'n', 'a in tail gnd', 4e-6),
        sized('M2', 'n', 'b in tail gnd', 4e-6),
        sized('MT', 'n', 'tail vb gnd gnd', 4e-6),
        sized('M3', 'p', 'a a vdd vdd', 4e-6),
        sized('M4', 'p', 'b b vdd vdd', 4e-6),
        sized('M5', 'p', 'a b vdd vdd', 4e-6 * ratio),
        sized('M6', 'p', 'b a vdd vdd', 4e-6 * ratio),
      ].map((t) => ({ ...t, region: 'none' as const })),
      checks,
    });
    const counts = [1.02, 1.04, 1.07, 1.2].map((ratio) => pointsOf(core(ratio))!);
    expect(counts.map(({ isAll, points }) => [isAll, points.length])).toEqual([
      [true, 1],
      [true, 1],
      [true, 3],
      [true, 3],
    ]);
    // A requirement picks one of the three, and each voltage of it is known.
    const [low, balanced, high] = valuesOf(counts[2], 'b');
    const rhs = (low + balanced) / 2;
    const checks = [{ id: 'c', kind: 'critical' as const, lhs: 'V(b)', op: '<=' as const, rhs }];
    const { values, verdict } = evaluateSheet(linesOf(core(1.07, checks)), n, byName);
    expect(verdict!.verdict).toBe('compliant');
    expect(values['V(b)']).toBeCloseTo(low, 9);
    expect(values['V(a)']).toBeCloseTo(high, 9);
  });

  it('take the input of a loop above the supply, where the circuit needs it there', () => {
    // M2 is much narrower than M1 and has to carry the same current.
    const { values, verdict } = evaluateSheet(
      linesOf({
        imposed: { vdd: 1.8, inp: 1.7, vb: 0.55 },
        required: { 'V(out)': 1.3 },
        feedback: { out: 'inn' },
        transistors: [
          sized('M1', 'n', 'x inp tail gnd', 2e-5),
          sized('M2', 'n', 'out inn tail gnd', 2e-6),
          sized('M3', 'p', 'x x vdd vdd', 1e-5),
          sized('M4', 'p', 'out x vdd vdd', 1e-5),
          sized('M5', 'n', 'tail vb gnd gnd', 5e-6),
        ],
      }),
      n,
      byName,
    );
    expect(verdict!.verdict).toBe('compliant');
    expect(values['V(inn)']).toBeCloseTo(1.849, 3);
  });

  it('do not depend on the names and the order of the parts', () => {
    const file = follower(0.7);
    const [found, turned] = [file, { ...file, transistors: [...file.transistors!].reverse() }].map(
      (f) => pointsOf(f)!,
    );
    for (const name of ['x', 'tail'])
      expect(valuesOf(turned, name)[0]).toBeCloseTo(valuesOf(found, name)[0], 10);
  });

  it('are found for the two halves of a circuit that share their feedback', () => {
    // The mean of the outputs sets the gate of both loads.
    const [half, other] = [
      ['a inp', 'outp', 'M1', 'M3'],
      ['b inn', 'outn', 'M2', 'M4'],
    ].map(([pair, out, first, load]) => [
      sized(first, 'n', `${out} ${pair.split(' ')[1]} tail gnd`, 1e-5),
      sized(load, 'p', `${out} vp vdd vdd`, 5e-6),
    ]);
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 0.55 },
      required: { '(V(outp) + V(outn))/2': 0.9 },
      feedback: { outp: 'vp', outn: 'vp' },
      transistors: [...half, ...other, sized('M5', 'n', 'tail vb gnd gnd', 1e-5, 1e-6)],
    };
    const found = pointsOf(file);
    expect(found).toMatchObject({ isAll: true, points: [{}] });
    expect(valuesOf(found, 'outn')[0]).toBeCloseTo(0.9, 9);
  });

  it('leave out a voltage that was not found on almost the same tables', () => {
    const stage = (out: string, M: string): object[] => [
      sized(`${M}n`, 'n', `${out} in gnd gnd`, 1e-6),
      sized(`${M}p`, 'p', `${out} ${out} vdd vdd`, 1e-6),
    ];
    const file = {
      imposed: { vdd: 1.8, in: 0.6 },
      transistors: [...stage('a', 'M1'), ...stage('b', 'M2')],
    } as Partial<FileSheet>;
    const run = (notFound: readonly string[]): (number | undefined)[] => {
      const { values } = evaluateSheet(linesOf(file), n, byName, { notFound });
      return ['V(a)', 'V(b)'].map((name) => values[name]);
    };
    const [a, b] = run([]);
    expect(a).toBeCloseTo(b!, 9);
    expect(run(['V(a)'])).toEqual([undefined, b]);
  });

  it('leave out a voltage beside a transistor whose table is not loaded', () => {
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8, in: 0.6 },
      transistors: [
        sized('M1n', 'n', 'a in gnd gnd', 1e-6),
        sized('M1p', 'n', 'vdd vdd a gnd', 1e-6),
        sized('M2n', 'n', 'b in gnd gnd', 1e-6),
        sized('M2p', 'p', 'b b vdd vdd', 1e-6),
      ],
    };
    const circuit = circuitOf(file);
    const levels = new Map(circuit.levels);
    levels.set('M2p.', { ...levels.get('M2p.')!, table: undefined });
    const found = sizedVoltages({ ...circuit, levels }, ['V(a)', 'V(b)'])!;
    expect(found.points.map((point) => [...point.keys()])).toEqual([['V(a)']]);
  });

  it('are found beside a bias transistor with a typed gm/ID, whose width needs no searched voltage', () => {
    const file = follower(0.9);
    const { vb: _, ...imposed } = file.imposed!;
    const bias = { ...wired('M6', 'n', 'vb vb gnd gnd'), L: 1e-6, gm_id: 12, id: 2e-6 };
    const mirrored = file.transistors!.map((t) => (t.name === 'M5' ? { ...t, W: 'M6.W*4' } : t));
    const elements = [{ name: 'I1', kind: 'I', between: ['vdd', 'vb'], value: 2e-6 }];
    const found = pointsOf({
      ...file,
      imposed,
      transistors: [...mirrored, bias],
      elements,
    } as never);
    expect(found).toMatchObject({ isAll: true, points: [{}] });
  });

  it('leave out a voltage that waits for a size', () => {
    const file = follower(0.9);
    const [first, ...rest] = file.transistors!;
    const { W: _, ...open } = first as Record<string, unknown>;
    expect(
      pointsOf({ ...file, transistors: [{ ...open, gm_id: 15 }, ...rest] as never }),
    ).toBeUndefined();
  });
});

describe('a circuit without an operating point', () => {
  const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
  const run = (file: Partial<FileSheet>, options: EvaluateOptions = {}, table = n) => {
    const pick = Object.assign((name: string) => ({ n: table, p })[name], {
      byPolarity: byName.byPolarity,
    });
    const result = evaluateSheet(linesOf(file), table, pick, options);
    const { items, verdict, designPoint, values, solve, warnings } = result;
    const failed = items!.flatMap((i) => (i.status === 'failed' ? [i] : []));
    const line = noPointLine(verdict!);
    return {
      ...{ values, solve, failed, warnings },
      verdict: verdict!.verdict,
      point: designPoint!.verdict,
      names: failed.flatMap(({ cause, path, name }) =>
        cause.kind === 'no-point' ? [[...path, name].join('.')] : [],
      ),
      texts: failed.map((item) => plain(textOf(item).lines.join(' '))),
      line: line && plain(lineText(line)),
      stopped: verdict!,
    };
  };
  /** Transistors in series that carry 1 mA from an ideal source. They are far too small for it, at any voltage. */
  const stack = (nodes: readonly string[]): Partial<FileSheet> => ({
    imposed: { vdd: 1.8, in: 0.6, vb: 1.2 },
    transistors: nodes.map((low, i) =>
      sized(`M${i}`, 'n', `${nodes[i + 1] ?? 'out'} ${i ? 'vb' : 'in'} ${low} gnd`, 1e-6),
    ),
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 1e-3 }],
  });
  it('has no operating point, and the reason names the voltages that depend on one another', () => {
    const { verdict, values, solve, names, texts, line } = run(stack(['gnd', 'x']));
    expect(verdict).toBe('no-operating-point');
    expect(names).toEqual(['V(x)', 'V(out)']);
    expect(names.map((name) => values[name])).toEqual([undefined, undefined]);
    expect(solve).toMatchObject({ kind: 'not-settled', unknowns: names, why: 'no-point' });
    expect(new Set(texts)).toEqual(new Set(['KCL has no solution for V(x) and V(out) together.']));
    // The word of the verdict says it.
    expect(line).toBeUndefined();
  });

  it('names four voltages at most', () => {
    const { texts } = run(stack(['gnd', 'x', 'y', 'z', 'u']));
    expect(texts[0]).toContain('for V(x), V(y), V(z), V(u) and 1 more together.');
  });

  it('gives the voltages of each part that has an operating point', () => {
    const { transistors, elements, imposed } = stack(['gnd', 'x']);
    const { values, names, failed } = run({
      imposed,
      elements,
      transistors: [
        ...transistors!,
        sized('N1', 'n', 'a in gnd gnd', 1e-6),
        sized('N2', 'p', 'a a vdd vdd', 1e-6),
      ],
    });
    expect(values['V(a)']).toBeGreaterThan(1);
    expect(names).toEqual(['V(x)', 'V(out)']);
    const { rows } = textOf(failed[0]).why!;
    expect(rows.map(({ name, value }) => plain(`${lineText(name)} ${value}`))).toEqual([
      'V(x) searched 0 V to 1.8 V',
      'V(out) searched 0 V to 1.8 V',
      'the other nodes found',
    ]);
  });

  /** Two transistors in series that carry 0.218 mA or more from an ideal source. */
  const pair = (id: number, L = 5e-7): Partial<FileSheet> => ({
    imposed: { vdd: 1.8, in: 0.9, vb: 1.5 },
    transistors: [
      sized('M0', 'n', 'x in gnd gnd', 2e-6, L),
      sized('M1', 'n', 'out vb x gnd', 2e-6, L),
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: id }],
  });

  it('names the voltage that lies outside the range, where only a node beyond the sources gives a solution', () => {
    const { verdict, texts, line } = run(pair(2.18e-4));
    expect(verdict).toBe('no-operating-point');
    expect(texts[0]).toBe(
      'KCL has no solution for V(x) and V(out) together. ' +
        'With V(out) at 1.96 V there is a solution, but the source I1 would then need less than 0 V across it.',
    );
    expect(line).toBeUndefined();
  });

  it('is borderline, where the error of the tables between two stored lengths allows a solution', () => {
    const { verdict, texts, line, stopped } = run(pair(4e-4, 4.2e-7));
    expect(verdict).toBe('borderline');
    expect(texts[0]).toBe(
      'KCL has no solution for V(x) and V(out) together. ' +
        'The error of the tables allows a solution. ' +
        'M0 and M1 have an L of 420 nm, between the stored 180 nm and 500 nm.',
    );
    // The list behind "why" has the lines that follow the sentence.
    const [{ text }] = findingsOf(stopped);
    expect(text.why?.notes?.map((l) => plain(lineText(l)))).toEqual([
      'The error of the tables allows a solution.',
      'M0 and M1 have an L of 420 nm, between the stored 180 nm and 500 nm.',
    ]);
    expect(line).toBe('no operating point found, but the table error allows one');
    expect(plain(lineText(nearProofLine(stopped)))).toBe(line);
    expect(plain(lineText(nearProofLine(stopped, 'ss, 125 °C')))).toBe(
      'no operating point found at ss, 125 °C, but the table error allows one',
    );
    expect(run(pair(3e-3, 4.2e-7)).verdict).toBe('no-operating-point');
  });

  it('is undetermined, where a table does not show its error', () => {
    const vds = { min: 0, max: 1.8, step: 0.05 };
    const cases = [
      [
        { vds: { ...vds, step: 1.8 } },
        'A table with only two drain-source voltages does not show its error.',
      ],
      [
        { vds },
        'The table of transistor M1 has only one source-body voltage, so it does not show its error.',
      ],
    ] as const;
    for (const [axes, why] of cases) {
      const { verdict, texts, line } = run(pair(3e-3), {}, generateDemoDevice(axes));
      expect(verdict).toBe('undetermined');
      expect(texts[0]).toContain(`The error of the tables may still allow a solution. ${why}`);
      expect(line).toBe('no operating point found');
    }
  });

  it('is undetermined, where a width comes from a table', () => {
    // The gate of M1 has the voltage of the diode MB, whose width follows from its gm/ID.
    const biased = (id: number) => {
      const { imposed, transistors, elements } = pair(id);
      const { W: _, ...bias } = { ...sized('MB', 'n', 'vb2 vb2 gnd gnd', 1e-6), gm_id: 10 };
      return run({
        imposed,
        transistors: [
          ...transistors!.map((t, i) => (i ? t : { ...t, g: 'vb2' })),
          bias as (typeof transistors & object)[number],
        ],
        elements: [...elements!, { name: 'I2', kind: 'I', between: ['vdd', 'vb2'], value: 1e-5 }],
      });
    };
    const { verdict, texts } = biased(1e-4);
    expect(verdict).toBe('undetermined');
    expect(texts[0]).toContain(
      'The width of transistor MB comes from a table, so it can be off too.',
    );
    // No voltage of that gate up to the supply is enough for 3 mA, so the width doesn't matter.
    expect(biased(3e-3).verdict).toBe('no-operating-point');
  });

  it('leaves a single voltage to its own search, and proves that it has none', () => {
    const { verdict, failed, names, line } = run(stack(['gnd']));
    expect(verdict).toBe('no-operating-point');
    expect(failed.map(({ name }) => name)).toEqual(['V(out)']);
    expect(names).toEqual([]);
    expect(line).toBeUndefined();
  });

  /** An OTA whose loop has to hold the output below the tail node. */
  const ota: Partial<FileSheet> = {
    imposed: { vdd: 1.8, inp: 0.9, vb: 0.55 },
    required: { 'V(out)': 0.2 },
    feedback: { out: 'inn' },
    transistors: follower(0.9).transistors!.map((t) => {
      const of = t as unknown as { name: string; g: string };
      return { ...t, g: { M1: 'inp', M2: 'inn' }[of.name] ?? of.g } as typeof t;
    }),
  };

  it('names the voltage that the loop has to hold, and its input', () => {
    const { texts, line } = run(ota);
    // A table read gives V(inn) from the current of M2, so the tool does not search for it.
    expect(texts[0]).toBe('V(out) is 0.36 V with V(inn) at 1.8 V, and 1.8 V with V(inn) at 0 V.');
    expect(line).toBe('no V(inn) gives V(out) = 0.2 V');
    const { feedback: _, ...open } = ota;
    const without = run({ ...open, imposed: { ...ota.imposed, inn: 'find' } });
    expect([without.texts[0], without.line]).toEqual([
      'KCL has no solution with V(out) at 0.2 V.',
      'no operating point with V(out) = 0.2 V',
    ]);
  });

  it('names a V_DS past the end of a table before a V_GS below its start', () => {
    const at = (vds: number) => {
      const table = generateEkvDevice({ vds: { min: 0, max: vds, step: 0.1 } });
      const { failed, texts } = run({ ...ota, required: { 'V(out)': 1.2 } }, {}, table);
      return failed.length && [plain(texts[0]), plain(textOf(failed[0]).fixText ?? '')];
    };
    expect(at(0.8)).toEqual([
      expect.stringMatching(/^V_DS of M1 over 0\.8 V, the end of its table\./),
      'Load a table that goes over V_DS = 0.8 V.',
    ]);
    expect(at(1.2)).toBe(0);
  });

  it('names the voltage of a transistor that would have to go past an end of its table', () => {
    const short = generateEkvDevice({ vgs: { min: 0, max: 1, step: 0.01 } });
    const at = (output: number) => {
      const { verdict, failed, texts, line } = run(
        ...([{ ...ota, required: { 'V(out)': output } }, {}, short] as const),
      );
      return { verdict, text: texts[0], fix: plain(textOf(failed[0]).fixText ?? ''), line };
    };
    expect(at(0.36)).toEqual({
      verdict: 'undetermined',
      text:
        'V_GS of M2 over 1 V, the end of its table. ' +
        'Where every transistor is inside its table, there is no solution with V(out) at 0.36 V.',
      fix: 'Load a table that goes over V_GS = 1 V.',
      line: 'no V(inn) found for V(out) = 0.36 V',
    });
    // No current passes M4 with its drain on the supply, so M2 may carry none.
    expect(at(1.8).text).toContain('V_GS of M2 below 0 V, the start of its table.');
    // Below the tail node, no V_GS gives this output.
    expect(at(0.34).verdict).toBe('non-compliant');
  });

  it('names a transistor that is outside its table at the only operating point', () => {
    // A resistor divider holds node a, and no current passes the resistor of the gates.
    const short = generateEkvDevice({ vsb: { min: 0, max: 0.9, step: 0.1 } });
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8 },
      transistors: [
        { ...sized('M0', 'n', 'vdd g a gnd', 2e-5), region: 'none' },
        { ...sized('M1', 'n', 'x g gnd gnd', 1.5e-6), region: 'none' },
      ],
      elements: resistors(
        ['g', 'a', 1.2],
        ['a', 'gnd', 423e3],
        ['a', 'vdd', 362e3],
        ['x', 'vdd', 1e4],
      ),
    };
    const { verdict, failed, texts, values } = run(file, {}, short);
    expect(verdict).toBe('undetermined');
    expect(values['V(a)']).toBeUndefined();
    expect(failed.map(({ name }) => name)).toEqual(['V(a)', 'V(x)']);
    expect(texts[0]).toBe(
      'V_SB of M0 over 0.9 V, the end of its table. ' +
        'Where every transistor is inside its table, there is no solution for V(a) and V(x) together.',
    );
  });

  it('names the transistor that is the farthest outside its table, in any order of the file', () => {
    const short = generateEkvDevice({ vgs: { min: 0.6, max: 1.8, step: 0.01 } });
    const latch = [
      { ...sized('M1', 'n', 'a b gnd gnd', 1e-5), region: 'none' as const },
      { ...sized('M2', 'n', 'b a gnd gnd', 2e-5), region: 'none' as const },
    ];
    const elements = resistors(['a', 'vdd', 1e5], ['b', 'vdd', 1e5]);
    const named = [latch, [...latch].reverse()].map((transistors) => {
      const { verdict, failed } = run({ imposed: { vdd: 0.8 }, transistors, elements }, {}, short);
      expect(verdict).toBe('undetermined');
      return failed.map(({ cause }) =>
        'outside' in cause.data && cause.data.outside ? cause.data.outside : cause.kind,
      );
    });
    expect(named[0]).toEqual(named[1]);
    expect(named[0]![0]).toMatchObject({ device: 'M1', quantity: 'vgs' });
  });

  it('says that there can be other points where no searched voltage tells two of them apart', () => {
    // The large current of the resistors at node c hides the current that sets nodes a and b.
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8 },
      transistors: [
        { ...sized('M0', 'p', 'gnd g0 vdd vdd', 3.8e-5), region: 'none' },
        { ...sized('M1', 'p', 'b g1 c vdd', 5.8e-6), region: 'none' },
        { ...sized('M2', 'n', 'a b gnd gnd', 1.4e-6), region: 'none' },
      ],
      elements: resistors(
        ['c', 'vdd', 0.085],
        ['c', 'gnd', 0.121],
        ['a', 'vdd', 85.8e3],
        ['b', 'gnd', 1e8],
        ['g0', 'c', 4e6],
        ['g1', 'a', 1.55e7],
        ['g0', 'gnd', 1e15],
        ['g1', 'gnd', 1e15],
      ),
    };
    const messagesOf = (of: Partial<FileSheet>) => {
      const { verdict, warnings } = evaluateSheet(linesOf(of), n, byName);
      expect(verdict!.verdict).toBe('undetermined');
      return warnings.map(({ message }) => message);
    };
    // M1 is off at the third one.
    expect(messagesOf(file)[0]).toContain('The tool found 3 operating points');
    // Beside a gate voltage that a required gm gives, the sheet searches fewer voltages. Two of the points are the
    // same at all of them.
    const beside: Partial<FileSheet> = {
      ...file,
      imposed: { ...file.imposed, in: 'find' },
      required: { 'M3.gm': 2e-5 },
      transistors: [
        ...file.transistors!,
        { ...sized('M3', 'n', 'y in gnd gnd', 2e-6), region: 'none' },
      ],
      elements: [...file.elements!, { name: 'Ry', kind: 'R', between: ['y', 'vdd'], value: 1e4 }],
    };
    expect(messagesOf(beside)).toContainEqual(
      expect.stringContaining('Another operating point is possible.'),
    );
  });

  describe('with a small resistor to a node that only gates connect to', () => {
    // The current of the small resistor is known to about 1 nA. It hides the pA that set the voltage of its node.
    it('finds the voltage at which the currents of the two nodes together balance', () => {
      const file: Partial<FileSheet> = {
        imposed: { vdd: 1.8 },
        transistors: [
          { ...sized('M0', 'p', 'gnd g vdd vdd', 1.7e-5), region: 'none' },
          { ...sized('M1', 'n', 'vdd g b gnd', 1.1e-5), region: 'none' },
          { ...sized('M2', 'n', 'a g b gnd', 3.3e-6), region: 'none' },
        ],
        elements: resistors(
          ['g', 'a', 9.8e6],
          ['g', 'a', 189],
          ['b', 'gnd', 240],
          ['a', 'vdd', 8.4e11],
          ['b', 'vdd', 367],
        ),
      };
      const { verdict, values } = run(file);
      expect(verdict).toBe('compliant');
      expect(values['V(g)']).toBeCloseTo(values['V(a)'], 9);
      // The current of M2 can come only through R4.
      expect((1.8 - values['V(a)']) / 8.4e11 / values['M2__id']).toBeCloseTo(1, 9);
    });

    it('finds the voltage of a node that only leakage currents reach', () => {
      const file: Partial<FileSheet> = {
        imposed: { vdd: 1.8 },
        transistors: [{ ...sized('M0', 'n', 'a g b gnd', 8.7e-6), region: 'none' }],
        elements: resistors(
          ['g', 'b', 490],
          ['a', 'vdd', 3.6e5],
          ['a', 'gnd', 8e5],
          ['b', 'gnd', 4.2e10],
        ),
      };
      const { verdict, values } = run(file);
      expect(verdict).toBe('compliant');
      expect(values['V(g)']).toBeCloseTo(values['V(b)'], 9);
      expect(values['V(b)'] / 4.2e10 / values['M0__id']).toBeCloseTo(1, 9);
    });

    it('takes the current of a resistor from its voltage, where a found resistance sets it', () => {
      // R3 takes the difference of two currents of 54 mA, which are known to about 50 nA.
      const found = { owner: 'choice', value: 'find', unit: 'Ohm' } as const;
      const file: Partial<FileSheet> = {
        imposed: { vdd: 1.8 },
        params: [
          { ...found, name: 'Ra', range: { min: 0.7, max: 16.3 } },
          { ...found, name: 'Rb', range: { min: 1.3, max: 129 } },
        ],
        required: { 'V(a)': 1.53285, 'V(b)': 1.23039 },
        transistors: [
          { ...sized('M0', 'n', 'vdd g gnd gnd', 1.9e-5), region: 'none' },
          { ...sized('M1', 'n', 'b c gnd gnd', 1e-5), region: 'none' },
        ],
        elements: [
          ...resistors(
            ['g', 'c', 5.3e6],
            ['g', 'c', 1018],
            ['c', 'a', 6.6e9],
            ['a', 'vdd', 4.935],
            ['c', 'gnd', 1.56e10],
          ),
          { name: 'Rab', kind: 'R', between: ['b', 'a'], value: 'Ra' },
          { name: 'Rbg', kind: 'R', between: ['b', 'gnd'], value: 'Rb' },
        ],
      };
      const { verdict, values } = evaluateSheet(linesOf(file), n, byName);
      expect(verdict!.verdict).toBe('compliant');
      // R3 and R5 divide V(a), because no current passes the resistors of the gates.
      expect(values['V(c)']).toBeCloseTo((1.53285 * 1.56) / (0.66 + 1.56), 9);
      expect(values['V(g)']).toBe(values['V(c)']);
    });
  });

  it('adds up the currents over the two nodes of a closed switch', () => {
    // The two resistors divide the supply, and the switch between them has no voltage across it.
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8 },
      transistors: [{ ...sized('M0', 'n', 'c vdd b gnd', 1e-5), region: 'none' }],
      elements: resistors(['c', 'vdd', 2e11], ['b', 'gnd', 2e11]),
    };
    const { verdict, values } = run(file);
    expect(verdict).toBe('compliant');
    expect(values['V(b)']).toBeCloseTo(0.9, 6);
    // Within the tolerance of the two voltages, the current of the switch changes by nA. The resistors carry pA,
    // so each node alone is as good as balanced at any voltage of the two.
    const off = checkedAt(linesOf(file), n, byName, { 'V(b)': 0.6, 'V(c)': 0.6 + 1e-9 });
    expect(off.warnings.map(({ message }) => message)).toContainEqual(
      expect.stringContaining('the currents at nodes b, c together do not balance'),
    );
    const failed = off.items!.filter((i) => i.status === 'failed');
    expect(failed.map((item) => textOf(item).lines.join(' '))).toEqual([
      'The currents do not balance at nodes b and c together, so these values are not a solution of ' +
        'the circuit.',
    ]);
  });

  it('keeps each voltage that the sheet calculates without the one past an end of a table', () => {
    // An OTA with a cascode on one side, whose gate takes node x above the last source-body voltage.
    const short = generateEkvDevice({ vsb: { min: 0, max: 0.9, step: 0.1 } });
    const cascoded = (cascode: number) => {
      const file: Partial<FileSheet> = {
        imposed: { vdd: 1.8, inp: 0.8, vc: cascode },
        required: { 'V(out)': 0.6 },
        feedback: { out: 'inn' },
        transistors: [
          sized('M1', 'n', 'out inp tail gnd', 1e-5),
          sized('M2', 'n', 'x inn tail gnd', 1e-5),
          sized('M3', 'n', 'm vc x gnd', 1e-5),
          sized('M4', 'p', 'm m vdd vdd', 3e-5),
          sized('M5', 'p', 'out m vdd vdd', 3e-5),
        ],
        elements: [{ name: 'I0', kind: 'I', between: ['tail', 'gnd'], value: 2e-5 }],
      };
      return run(file, {}, short);
    };
    const [inside, past] = [cascoded(1.4), cascoded(1.7)];
    expect(inside.verdict).toBe('compliant');
    expect(past.verdict).toBe('undetermined');
    expect(past.failed.map(({ name }) => name)).toEqual(['V(x)']);
    expect(past.values['V(tail)']).toBeCloseTo(inside.values['V(tail)'], 6);
  });

  it('makes a sized design non-compliant at another point', () => {
    const at = (file: Partial<FileSheet>) => {
      const { verdict, line } = run(file, { cornerCheck: true });
      return [verdict, line];
    };
    const line = 'no V(inn) gives V(out) = 0.2 V';
    // The circuit has an operating point there, but not with this output voltage.
    expect(at(ota)).toEqual(['non-compliant', line]);
    expect(at(pair(3e-3))).toEqual(['no-operating-point', undefined]);
    // The bias has none, so the circuit has none with any output voltage.
    const bias = sized('MB', 'n', 'y inb gnd gnd', 1e-6);
    const source = { name: 'IB', kind: 'I' as const, between: ['vdd', 'y'] as never, value: 1e-3 };
    const both = {
      ...ota,
      imposed: { ...ota.imposed, inb: 0.6 },
      transistors: [...ota.transistors!, bias],
      elements: [source],
    };
    expect(at(both)).toEqual(['no-operating-point', undefined]);
  });

  it('names the voltage that the loop has to hold where one node alone has no solution', () => {
    const at = (id: number, output: number) => {
      const { imposed, elements, ...rest } = pair(id);
      const transistors = rest.transistors!.map((t) => ({ ...t, region: 'none' as const }));
      const { vb: _, ...given } = imposed!;
      const held = { required: { 'V(out)': output }, feedback: { out: 'vb' } };
      return run({ transistors, elements, ...held, imposed: given }, { cornerCheck: true });
    };
    const { verdict, failed, texts, line } = at(2e-4, 0.2);
    expect(failed.map(({ name, cause }) => [name, cause.kind])).toEqual([['V(x)', 'no-solution']]);
    expect(verdict).toBe('non-compliant');
    expect(line).toBe('no V(vb) gives V(out) = 0.2 V');
    expect(texts[0]).toContain('No V(x) balances the currents of I1 and M0.');
    expect(at(2e-4, 0.9).verdict).toBe('compliant');
    // M0 can't carry this current at any output voltage.
    const none = at(3e-3, 0.9);
    expect([none.verdict, none.line]).toEqual(['no-operating-point', undefined]);
  });

  it('fails each sheet that has some of the voltages', () => {
    const at = (names: readonly string[]) =>
      ota.transistors!.filter((t) => names.includes((t as { name: string }).name));
    const sheet = (ports: string[], names: string[]) => ({
      ...{ formatVersion: 3, title: 'Part', ports },
      transistors: at(names),
    });
    const [pair, load] = [
      ['x', 'out', 'inp', 'inn', 'vb'],
      ['x', 'out', 'vdd'],
    ];
    const joined = (ports: readonly string[]) => Object.fromEntries(ports.map((w) => [w, w]));
    const { transistors: _, ...top } = ota;
    const { verdict, names, texts, line } = run({
      ...top,
      blocks: [
        { name: 'pair', ref: 'pair', ports: joined(pair) },
        { name: 'load', ref: 'load', ports: joined(load) },
      ],
      sheets: [
        { name: 'pair', sheet: sheet(pair, ['M1', 'M2', 'M5']) },
        { name: 'load', sheet: sheet(load, ['M3', 'M4']) },
      ],
    } as unknown as Partial<FileSheet>);
    expect(verdict).toBe('non-compliant');
    expect(names).toEqual(['V(x)', 'pair.V(tail)']);
    expect(texts[1]).toBe(texts[0]);
    expect(line).toBe('no V(inn) gives V(out) = 0.2 V');
  });

  it('gives a block the verdict of its sheet, at the design point and at an end of the range', () => {
    // At 1 µA the block has an operating point, with both transistors out of saturation. At the upper end
    // it has to carry 1 mA, and it has none.
    const inside = {
      ...stack(['gnd', 'x']),
      ...{ formatVersion: 3, title: 'Stack', ports: [] },
      params: [{ name: 'I', owner: 'choice', value: 1e-6, unit: 'A' }],
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 'I' }],
    };
    const sheet = linesOf({
      params: [
        {
          ...{ name: 'I', owner: 'spec', value: 1e-6, unit: 'A' },
          operatingRange: { min: '1e-6', max: '1e-3' },
        },
      ],
      blocks: [{ name: 'part', ref: 'part', params: { I: 'I' } }],
      sheets: [{ name: 'part', sheet: inside }],
    } as unknown as Partial<FileSheet>);
    const res = runSheet(sheet, n, byName);
    const end = res.rangeEnds!.find((e) => e.name === 'I=hi')!;
    const wordsOf = (
      block: SheetBlockReport | undefined,
      whole: { verdict: string } | undefined,
    ) => [block?.verdict?.verdict, whole?.verdict];
    expect(wordsOf(res.blocks?.[0], res.designPoint)).toEqual(['non-compliant', 'non-compliant']);
    expect(wordsOf(end.blocks?.[0], end.verdict)).toEqual([
      'no-operating-point',
      'no-operating-point',
    ]);
    expect(end.blocks![0].verdict!.failed.map(({ cause }) => cause.kind)).toEqual([
      'no-point',
      'no-point',
    ]);

    // The simplified circuit is solved where the design is sized, so it says nothing where sizes are held.
    const failed = end.items!.filter((i) => i.status === 'failed');
    const simplified = [
      { ...failed[0], cause: { kind: 'no-solution', data: { unknown: 'V(x)', path: ['part'] } } },
    ] as unknown as Item[];
    // The same list without its own proof.
    const items = end.items!.map((i) =>
      failed.some((f) => f === i)
        ? { ...i, cause: { kind: 'no-point', data: { members: [], range: [0, 1.8] } } }
        : i,
    ) as unknown as Item[];
    for (const held of [false, true]) {
      const [block] = listedReports(items, end, { held, simplified }).blocks!;
      const { designPoint } = runVerdict(items, { held, simplified });
      const word = held ? 'undetermined' : 'no-operating-point';
      expect(wordsOf(block, designPoint)).toEqual([word, word]);
    }
  });

  it('gives a block with a required voltage that it cannot hold the verdict of its sheet', () => {
    const { feedback: _, ...open } = ota;
    const inside = {
      ...{ ...open, imposed: { ...ota.imposed, inn: 'find' } },
      ...{ formatVersion: 3, title: 'OTA', ports: [] },
    };
    const sheet = linesOf({
      blocks: [{ name: 'part', ref: 'part' }],
      sheets: [{ name: 'part', sheet: inside }],
    } as unknown as Partial<FileSheet>);
    const at = (cornerCheck: boolean) => {
      const { blocks, designPoint, verdict } = evaluateSheet(sheet, n, byName, { cornerCheck });
      return [blocks![0].verdict!.verdict, designPoint!.verdict, verdict!.verdict];
    };
    for (const isHeld of [true, false])
      expect(at(isHeld)).toEqual(['non-compliant', 'non-compliant', 'non-compliant']);
  });
});

describe('a circuit with a size that is not possible', () => {
  /** A common-source stage with a resistor at its source. */
  const stage = (Rs: FileElement['value'], W = 1e-5): Partial<FileSheet> => ({
    imposed: { vdd: 1.8, in: 0.7 },
    params: [{ name: 'x', owner: 'choice', value: -1 }],
    equations: [{ name: 'Rx', expr: '100*x', unit: 'Ohm' }],
    transistors: [{ ...sized('M1', 'n', 'out in s gnd', W), region: 'none' }],
    elements: [
      { name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 5e3 },
      { name: 'Rs', kind: 'R', between: ['s', 'gnd'], value: Rs },
    ],
  });
  const problemsOf = (file: Partial<FileSheet>): string[] => {
    const { verdict, values, warnings } = runSheet(linesOf(file), n, byName);
    expect(verdict!.verdict).toBe('undetermined');
    expect(values['V(out)']).toBeUndefined();
    return warnings.map(({ message }) => message);
  };

  it('names a resistance below zero, also one that follows from typed values', () => {
    for (const Rs of [-100, 'Rx', '50*x'])
      expect(problemsOf(stage(Rs))).toContain('Component Rs: a resistance must be greater than 0.');
    expect(evaluateSheet(linesOf(stage('Rx + 200')), n, byName).verdict!.verdict).toBe('compliant');
  });

  it('names one that a sheet sets in its block', () => {
    const ports = ['vdd', 'in'];
    const params = [{ name: 'x', owner: 'choice' as const, value: 1 }];
    const cell = { ...stage('Rx'), ports, params, imposed: { vdd: null, in: null } };
    const file = (x: string): Partial<FileSheet> => ({
      imposed: { vdd: 1.8, in: 0.7 },
      sheets: [{ name: 'cell', sheet: { formatVersion: 3, title: 'A stage', ...cell } }],
      blocks: [{ name: 'A', ref: 'cell', ports: { vdd: 'vdd', in: 'in' }, params: { x } }],
    });
    expect(problemsOf(file('-2'))).toContain(
      'Block A: component Rs: a resistance must be greater than 0.',
    );
    expect(evaluateSheet(linesOf(file('2')), n, byName).verdict!.verdict).toBe('compliant');
  });

  it('names a width below zero', () => {
    expect(problemsOf(stage(100, -1e-6))).toContainEqual(
      expect.stringMatching(/transistor M1 cannot be sized, because its width is −1\sµm\./),
    );
  });
});
