// The operating points of circuits whose transistors have a typed width and length.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns, withoutColumns } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { openCircuit, withSearches, type Circuit } from './circuit';
import { describe as textOf, lineText, noPointLine } from './describe';
import { evaluateLines } from './eval';
import { runSheet } from './index';
import { blockLists, runVerdict } from './items';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import type { FileSheet } from './file';
import type { LinedSheet } from './lines';
import type { Item } from './states';
import type { SheetBlockReport } from './types';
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
    const { shape, quantities } = demo.grid;
    const row = shape[2];
    const flat = quantities
      .get('id')!
      .map((_, i, id) => id[i + (18 - (Math.floor(i / row) % shape[1])) * row]);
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

  it('take the input of a loop above the supply, where the circuit needs it there', () => {
    // M2 is much narrower than M1 and has to carry the same current.
    const { values, verdict } = evaluateLines(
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
    expect(verdict!.verdict).toBe('feasible');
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

describe('a circuit without an operating point', () => {
  const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
  const run = (file: Partial<FileSheet>) => {
    const { items, verdict, values, solve } = evaluateLines(linesOf(file), n, byName);
    const failed = items!.flatMap((i) => (i.status === 'failed' ? [i] : []));
    const line = noPointLine(verdict!);
    return {
      ...{ values, solve, failed },
      verdict: verdict!.verdict,
      names: failed.flatMap(({ cause, path, name }) =>
        cause.kind === 'no-point' ? [[...path, name].join('.')] : [],
      ),
      texts: failed.map((item) => plain(textOf(item).lines.join(' '))),
      line: line && plain(lineText(line)),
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
  /** The lines after the first one. They name the voltages only where the first one does not. */
  const steps = (of = '') =>
    `The tool went through every value${of} from 0 V to 1.8 V. ` +
    'The error of the tables may still allow a solution. The tool does not check this yet.';

  it('is undetermined, and the reason names the voltages that depend on one another', () => {
    const { verdict, values, solve, names, texts, line } = run(stack(['gnd', 'x']));
    expect(verdict).toBe('undetermined');
    expect(names).toEqual(['V(x)', 'V(out)']);
    expect(names.map((name) => values[name])).toEqual([undefined, undefined]);
    expect(solve).toMatchObject({ kind: 'not-settled', unknowns: names, why: 'no-point' });
    expect(new Set(texts)).toEqual(
      new Set([`KCL has no solution for V(x) and V(out) together. ${steps()}`]),
    );
    expect(line).toBe('no operating point found');
  });

  it('names three voltages at most', () => {
    const { texts } = run(stack(['gnd', 'x', 'y', 'z']));
    expect(texts[0]).toContain('for V(x), V(y), V(z) and 1 more together.');
  });

  it('gives the voltages of each part that has an operating point', () => {
    const { transistors, elements, imposed } = stack(['gnd', 'x']);
    const { values, names, texts } = run({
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
    expect(texts[0]).toContain('1.8 V. The other nodes have their voltages. The error');
  });

  it('names the voltage beyond the sources, where the only point takes one there', () => {
    const file: Partial<FileSheet> = {
      imposed: { vdd: 1.8, in: 0.9, vb: 1.5 },
      transistors: [sized('M0', 'n', 'x in gnd gnd', 2e-6), sized('M1', 'n', 'out vb x gnd', 2e-6)],
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 2.18e-4 }],
    };
    const { verdict, failed, texts, line } = run(file);
    expect(verdict).toBe('undetermined');
    expect(failed.map(({ name }) => name)).toEqual(['V(out)']);
    expect(texts[0]).toBe(
      'The statements of the sheet set V(out) to 1.96 V. The nodes around it permit from 0 V to 1.8 V.',
    );
    expect(line).toBeUndefined();
  });

  it('leaves a single voltage to its own search, which can prove that it has none', () => {
    const { failed, names, line } = run(stack(['gnd']));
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
    const searched = steps(' of V(x) and V(tail)');
    expect(texts[0]).toBe(`KCL has no solution with V(out) at 0.2 V. ${searched}`);
    expect(line).toBe('no V(inn) found for V(out) = 0.2 V');
    const { feedback: _, ...open } = ota;
    const without = run({ ...open, imposed: { ...ota.imposed, inn: 'find' } });
    expect([without.texts[0], without.line]).toEqual([texts[0], 'no operating point found']);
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
    expect(verdict).toBe('undetermined');
    expect(names).toEqual(['V(x)', 'pair.V(tail)']);
    expect(texts[1]).toBe(texts[0]);
    expect(line).toBe('no V(inn) found for V(out) = 0.2 V');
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
    expect(wordsOf(end.blocks?.[0], end.verdict)).toEqual(['undetermined', 'undetermined']);
    expect(end.blocks![0].verdict!.failed.map(({ cause }) => cause.kind)).toEqual([
      'no-point',
      'no-point',
    ]);

    // A proof on a simplified circuit is about a design, so it says nothing about sizes that are held.
    const [failed] = end.items!.filter((i) => i.status === 'failed');
    const simplified = [
      { ...failed, cause: { kind: 'no-solution', data: { unknown: 'V(x)', path: ['part'] } } },
    ] as unknown as Item[];
    for (const held of [false, true]) {
      const [block] = blockLists(sheet, end.items, end.blocks, { held, simplified })!;
      const { designPoint } = runVerdict(sheet, end.items!, { held, simplified });
      const word = held ? 'undetermined' : 'no-operating-point';
      expect(wordsOf(block, designPoint)).toEqual([word, word]);
    }
  });
});
