// The operating points of circuits whose transistors have a typed width and length.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns, withoutColumns } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { openCircuit, withSearches, type Circuit } from './circuit';
import { evaluateLines } from './eval';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import type { FileSheet } from './file';
import type { LinedSheet } from './lines';
import { columnOf } from '../read';
import { onlyPoint, sizedVoltages, type SizedVoltages } from './sizedvoltages';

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
const pointsOf = (file: Partial<FileSheet>, isBeyond = false): SizedVoltages | undefined => {
  const circuit = circuitOf(file);
  return sizedVoltages(circuit, circuit.graph.searched.flat(), isBeyond);
};
const sized = (name: string, type: 'n' | 'p', nodes: string, W: number, L = 5e-7) => ({
  ...wired(name, type, nodes),
  L,
  W,
});
const valuesOf = (found: SizedVoltages | undefined, name: string): number[] =>
  found!.points.map((point) => point.get(`V(${name})`)!.at).sort((a, b) => a - b);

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
    const { values } = evaluateLines(linesOf(follower(0.9)), n, byName);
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

  it('are none where no voltage between the supplies gives the current', () => {
    const found = pointsOf({
      imposed: { vdd: 1.8, in: 0.3 },
      transistors: [sized('M1', 'n', 'vdd in out gnd', 1e-6)],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    });
    expect(found).toMatchObject({ isAll: true, points: [] });
  });

  it('are left to the searches where a circuit has several', () => {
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
    // The first point has one output at the supply. The searches find the point between the two others.
    expect(points[0].get('V(a)')!.at).toBeGreaterThan(0.59);
    expect(evaluateLines(linesOf(file), n, byName).values['V(a)']).toBeCloseTo(0.3123, 3);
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
    const doc = linesOf({
      imposed: { vdd: 1 / 64, in: 1 / 128 },
      transistors: [
        sized('M1', 'n', 'out in gnd gnd', 1e-6),
        sized('M2', 'p', 'out in vdd vdd', 1e-6),
      ],
    });
    const asked = { doc, table, resolveDevice: byItsName };
    const circuit = openCircuit({ ...asked, doc: withSearches(asked) });
    const found = sizedVoltages(circuit, ['V(out)']);
    expect(found).toMatchObject({ isAll: false, points: [{}] });
    // The voltage could be another one, so this one is not used.
    expect(onlyPoint(found)).toBeUndefined();
  });

  it('compare the voltage across a source with the error of the tables, where it rests on several', () => {
    // The gate of M6 is above the output of the follower by a V_GS, and so above the 1.2 V of the source.
    const file = follower(0.9);
    const { verdict } = evaluateLines(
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
      verdict: 'infeasible',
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
    expect(valuesOf(pointsOf(lowered(0.7), true), 'out')[0]).toBeCloseTo(out, 9);
    // The search for V(out) stays between the supplies, and it shows that no such voltage is there.
    const { verdict } = evaluateLines(linesOf(lowered(0.7)), n, byName);
    expect(verdict).toMatchObject({ verdict: 'infeasible', failed: [{ name: 'V(out)' }] });
  });

  it('give the numbers of a sheet in which an ideal source takes a gate above the supply', () => {
    const { values, verdict } = evaluateLines(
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
      verdict: 'infeasible',
      failed: [{ name: 'voltage across I1' }],
    });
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
      const { values } = evaluateLines(linesOf(file), n, byName, { notFound });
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
