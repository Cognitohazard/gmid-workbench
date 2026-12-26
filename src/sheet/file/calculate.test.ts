// The calculation of a sheet file, which states no search. A sheet with a statement too few or too many
// names it first, and has a number only for what does not depend on it.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo, withColumns } from '../../demo';
import type { DeviceTable } from '../../types';
import { countStatements } from '../count';
import {
  findingMessage,
  lineText,
  placeLine,
  rowReason,
  simplifiedText,
  standardProblems,
  textOf,
  verdictReason,
  verdictText,
  waitsText,
} from '../describe';
import { evaluateLines } from '../eval';
import { runTrial as runSheet } from '../trial.fixtures';
import { olderLdo } from '../ldo.fixtures';
import { designOf, LIBRARY, linesWithLibrary, table, wholeFile } from '../library.fixtures';
import { noValueText } from '../items';
import { isImposed, type Item } from '../states';
import { verdictOf } from '../verdict';
import { treeOf } from '../structure';
import { validateSheet } from '../validate';
import type { LinedSheet } from '../lines';
import { structureOrigin, type SheetResult } from '../types';
import {
  apart,
  converted,
  ota,
  settings,
  sizesOf,
  wired,
  withoutMirrorBias,
} from './circuits.fixtures';
import { BOTH_WAYS } from './form';
import { asValue } from './held';
import type {
  DesignValue,
  FileChoice,
  FileParam,
  FileSheet,
  FileSized,
  FileSpec,
  FileTransistor,
} from './form';
import { readSheet } from './read';
import { split } from './split';

const calculated = (file: FileSheet, t: DeviceTable = table): SheetResult =>
  evaluateLines(readSheet(file).lines!, t, undefined, { settings, rangePoint: 'none' });

describe('a circuit of the earlier format, as a file', () => {
  it('has the numbers that it has in that format', () => {
    const old = runSheet(olderLdo, table, undefined, undefined, { settings });
    const res = calculated(converted('an LDO', olderLdo));
    const [was, is] = [sizesOf(old), sizesOf(res)];
    const far: string[] = [];
    for (const [name, x] of was) {
      const y =
        is.get(name) ??
        [...is].find(([n]) => !was.has(n) && n.split('.').slice(0, -1).join('.') === name)?.[1];
      for (const q of ['W', 'L', 'id', 'vgs'] as const) {
        const [a, b] = [x[q], y?.[q]] as [number, number];
        if (!(apart(a, b) <= 1e-9)) far.push(`${name}.${q}: ${a} is ${b}`);
      }
    }
    // The region of a small sheet's transistor is a check of that transistor in the file.
    for (const c of old.checks) {
      if (c.id === 'region') continue;
      const d = res.checks.find((x) => x.id === c.id);
      if (!(apart(c.lhsValue, d?.lhsValue as number) <= 1e-9))
        far.push(`${c.id}: ${c.lhsValue} is ${d?.lhsValue}`);
    }
    expect(far).toEqual([]);
  });
});

describe('the searches of a circuit', () => {
  it.each([...LIBRARY.keys()])('find each voltage by itself in %s', (path) => {
    const { graph } = treeOf(readSheet(wholeFile(path)).lines!);
    expect(graph.searched.filter((set) => set.length > 1)).toEqual([]);
  });
});

describe('a sheet that differs from another one in typed values', () => {
  const linesOf = (file: FileSheet): LinedSheet => readSheet(file).lines!;
  /** A sheet with one value and one expression that it states. */
  const amplifier = (I: Partial<FileChoice>, area = 'M1.W*M1.L'): FileSheet =>
    ota({
      params: [{ name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A', ...I } as FileParam],
      equations: [{ name: 'area', expr: area }],
    });

  it('is planned together with it', () => {
    const first = linesOf(amplifier({}));
    expect(treeOf(linesOf(amplifier({ value: 3e-5 }))).graph).toBe(treeOf(first).graph);
  });

  it('is planned by itself where anything else differs', () => {
    const first = linesOf(amplifier({}));
    const others = [
      amplifier({ range: { min: 1e-6, max: 1e-4 } }),
      amplifier({ value: 'find' }),
      amplifier({}, '2*M1.W*M1.L'),
      { ...amplifier({}), imposed: { vdd: 1.8, inp: 1, inn: 1, vb: 'find' as const } },
    ];
    for (const file of others) expect(structureOrigin(linesOf(file))).not.toBe(first);
  });

  it.each([...LIBRARY])('has the results that it has by itself: %s', (path, file) => {
    const design = designOf(path)!;
    const scaled = (x: Parameters<typeof asValue>[0]): DesignValue => {
      const v = asValue(x);
      return typeof v.value === 'number' ? { ...v, value: 1.02 * v.value } : v;
    };
    const values = Object.fromEntries(
      Object.entries(design.values ?? {}).map(([at, x]) => [at, scaled(x)]),
    );
    const [first, edited] = [design, { ...design, values }].map((d) => linesWithLibrary(file, d));
    expect(edited.params).not.toEqual(first.params);
    expect(treeOf(edited).graph).toBe(treeOf(first).graph);
    // A copy that no read has seen has no other sheet to share with.
    const alone = structuredClone(edited);
    const [a, b] = [edited, alone].map((x) =>
      evaluateLines(x, table, undefined, { settings, rangePoint: 'none' }),
    );
    expect(a.values).toEqual(b.values);
    expect(a.checks).toEqual(b.checks);
    expect(a.verdict).toEqual(b.verdict);
    expect(sizesOf(a)).toEqual(sizesOf(b));
  });

  it('keeps no proof that rests on the values of the other one', () => {
    const run = (lines: LinedSheet) =>
      evaluateLines(lines, table, undefined, { settings, rangePoint: 'none' });
    /** A pair whose gm asks for a tail current of 2*I_ref. The tail current ends at 10 µA. */
    const pair = (title: string, { I_ref, ratio }: Record<'I_ref' | 'ratio', number>): LinedSheet =>
      linesOf(
        ota({
          title,
          required: { '2*M1.gm': '60*I_ref' },
          params: [
            { name: 'I_ref', owner: 'spec', value: I_ref, unit: 'A' },
            { name: 'ratio', owner: 'choice', value: ratio, unit: 'S/A' },
            {
              ...{ name: 'I_tail', owner: 'choice', value: 'find', unit: 'A' },
              range: { min: 1e-6, max: 1e-5 },
            } as FileChoice,
          ],
          transistors: ota().transistors!.map((t) =>
            t.name === 'M3' ? ({ ...t, gm_id: 'ratio' } as FileTransistor) : t,
          ),
        }),
      );
    // The first one needs 20 µA. In the second one, the gm/ID of the mirror is past its table.
    const [high, past] = [
      { I_ref: 1e-5, ratio: 10 },
      { I_ref: 2e-6, ratio: 60 },
    ];
    for (const [title, first, next, verdict] of [
      ['down', high, past, 'undetermined'],
      ['up', past, high, 'infeasible'],
    ] as const) {
      run(pair(title, first));
      const edited = pair(title, next);
      expect(structureOrigin(edited)).not.toBe(edited);
      const [is, alone] = [edited, structuredClone(edited)].map(run);
      expect(is.verdict!.verdict).toBe(verdict);
      expect(is.verdict).toEqual(alone.verdict);
    }
  });
});

describe('a circuit with the choices of its designer and nothing more', () => {
  const res = calculated(ota());
  const at = (name: string) => res.blocks!.find((b) => b.name === name)!.sizing!;

  it('has each size and each node voltage', () => {
    expect(res.verdict?.verdict).toBe('feasible');
    for (const name of ['M1', 'M2', 'M3', 'M4', 'M5']) expect(at(name).W).toBeGreaterThan(0);
    expect(at('M2').W).toBeCloseTo(at('M1').W, 20);
    expect(res.values['V(vb)']).toBeCloseTo(at('M5').vgs, 12);
    expect(0.9 - res.values['V(tail)']).toBeCloseTo(at('M1').vgs, 9);
  });

  it('balances the current of each node', () => {
    expect(at('M1').id + at('M2').id).toBeCloseTo(2e-5, 14);
    expect(at('M3').id).toBeCloseTo(at('M1').id, 14);
    expect(at('M4').id).toBeCloseTo(at('M2').id, 14);
  });

  it('has the same numbers for every order of its entries', () => {
    const file = ota();
    const { imposed = {}, transistors = [] } = file;
    const back = calculated({
      ...file,
      imposed: Object.fromEntries(Object.entries(imposed).reverse()),
      transistors: [...transistors].reverse(),
    });
    expect(Object.keys(back.values).sort()).toEqual(Object.keys(res.values).sort());
    const moved = Object.entries(res.values).filter(
      ([name, v]) => !(apart(v, back.values[name]) <= 1e-9),
    );
    expect(moved).toEqual([]);
  });

  it('takes a current source with a typed number as its tail', () => {
    const back = calculated(
      ota({
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
        ports: ['vdd', 'inp', 'inn'],
        transistors: ota().transistors!.filter((t) => t.name !== 'M5'),
        elements: [{ name: 'I0', kind: 'I', between: ['tail', 'gnd'], value: 2e-5 }],
      }),
    );
    expect(back.verdict?.verdict).toBe('feasible');
    for (const v of ['V(tail)', 'V(x)', 'V(out)'])
      expect(back.values[v]).toBeCloseTo(res.values[v], 9);
  });

  it('has no design where the tail has to be below ground, also with an ideal source there', () => {
    // With the inputs at 0.5 V, the pair needs its source at about -0.02 V.
    const low = { vdd: 1.4, inp: 0.5, inn: 0.5 };
    expect(calculated(ota({ imposed: { ...low, vb: 'find' } })).verdict?.verdict).toBe(
      'infeasible',
    );
    const ideal = calculated(
      ota({
        imposed: low,
        ports: ['vdd', 'inp', 'inn'],
        transistors: ota().transistors!.filter((t) => t.name !== 'M5'),
        elements: [{ name: 'I0', kind: 'I', between: ['tail', 'gnd'], value: 2e-5 }],
      }),
    );
    expect(ideal.verdict?.verdict).toBe('infeasible');
    expect(ideal.warnings.find((w) => w.severity === 'error')!.message).toContain(
      'Raise the gm/ID of M1. No V(tail) meets',
    );
  });

  it('reads a transistor used as a capacitor at the voltage of its nodes', () => {
    const cap = { ...wired('MC', 'n', 'gnd out gnd gnd'), L: 1e-6, W: 1e-5, region: 'none' };
    const back = calculated(ota({ transistors: [...ota().transistors!, cap] }));
    expect(back.verdict?.verdict).toBe('feasible');
    expect(back.values['V(out)']).toBeCloseTo(res.values['V(out)'], 9);
    expect(back.values.MC__cgg).toBeGreaterThan(0);
  });

  it('comes back from its sizes', () => {
    const sized = ota({
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: res.values['V(vb)'] },
      transistors: (ota().transistors as FileSized[]).map(({ name, type, d, g, s, b, L }) => ({
        ...{ name, type, d, g, s, b, L },
        W: at(name).W,
      })),
    });
    const back = calculated(sized);
    for (const v of ['V(tail)', 'V(x)', 'V(out)'])
      expect(back.values[v]).toBeCloseTo(res.values[v], 8);
  });
});

describe('a second circuit with the widths of the first', () => {
  const first = ota().transistors as FileSized[];
  const names = first.map((t) => t.name);
  const again = (n: string): string => (n === 'gnd' || n === 'vdd' || n === 'vb' ? n : `${n}_2`);
  /** Two five-transistor OTAs, where each transistor of the second one has the width of its twin. */
  const twice = (inn: number): SheetResult =>
    calculated(
      ota({
        ports: ['vdd', 'inp', 'inn', 'inp_2', 'inn_2', 'vb'],
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, inp_2: 0.9, inn_2: inn, vb: 'find' },
        transistors: [
          ...first,
          ...first.map(({ name, type, d, g, s, b, L }) => ({
            ...wired(again(name), type, [d, g, s, b].map((n) => again(n!)).join(' ')),
            L,
            W: `${name}.W`,
          })),
        ],
      }),
    );

  it('has the voltages of the first', () => {
    const { verdict, values } = twice(0.9);
    expect(verdict!.verdict).toBe('feasible');
    for (const n of ['tail', 'x', 'out'])
      expect(apart(values[`V(${n}_2)`], values[`V(${n})`])).toBeLessThan(1e-9);
  });

  it('keeps each width where its inputs differ, and its output moves', () => {
    const res = twice(0.901);
    const sizes = sizesOf(res);
    for (const n of names)
      expect(apart(sizes.get(`${n}_2`)!.W, sizes.get(n)!.W)).toBeLessThan(1e-9);
    expect(sizes.get('M1_2')!.id).toBeLessThan(sizes.get('M2_2')!.id);
    expect(res.values['V(out_2)']).toBeLessThan(res.values['V(out)'] - 0.02);
  });
});

describe('an equation that divides a current by a small capacitance', () => {
  it('says nothing about that current', () => {
    const { values, verdict } = calculated(
      ota({ equations: [{ name: 'SR', expr: 'I_tail/1e-12', unit: 'V/s' }] }),
    );
    expect(verdict).toEqual(calculated(ota()).verdict);
    expect(values.SR).toBe(values.I_tail / 1e-12);
  });
});

describe('the length of a transistor that follows from another one', () => {
  const diode = (name: string, node: string, L: string | number): FileTransistor => ({
    ...{ name, type: 'n', d: node, g: node, s: 'gnd', b: 'gnd', gm_id: 12, L },
  });
  const three = (L: string | number, rest: Partial<FileSheet> = {}): Record<string, number> => {
    const { values, verdict } = calculated({
      formatVersion: 3,
      title: 'three',
      ports: ['vdd'],
      imposed: { vdd: 1.5 },
      transistors: [diode('M3', 'z', 'M2.L'), diode('M2', 'y', '1.5*M1.L'), diode('M1', 'x', L)],
      elements: ['x', 'y', 'z'].map((node) => ({
        ...{ name: `I_${node}`, kind: 'I', between: ['vdd', node], value: 1e-5 },
      })),
      equations: [
        ...[1, 2, 3].map((i) => ({ name: `l${i}`, expr: `M${i}.L` })),
        { name: 'gain', expr: 'M1.gm/M1.gds' },
      ],
      ...rest,
    });
    expect(verdict?.verdict).toBe('feasible');
    return values;
  };

  it('is tied through a second transistor, with a factor', () => {
    const { l2, l3 } = three(4e-7);
    expect(l2).toBeCloseTo(6e-7, 15);
    expect(l3).toBe(l2);
  });

  it('is found from a required gain, and from a required length', () => {
    const find: FileParam[] = [{ name: 'l', owner: 'choice', value: 'find', unit: 'm' }];
    const { gain, l1 } = three(4e-7);
    const byGain = three('l', { params: find, required: { 'M1.gm/M1.gds': gain } });
    expect(byGain.l1 / l1).toBeCloseTo(1, 6);
    const byLength = three('l', { params: find, required: { 'M3.L': 6e-7 } });
    expect(byLength.l1 / l1).toBeCloseTo(1, 6);
  });
});

describe('a typed drain voltage of a p-channel transistor', () => {
  const pmos = signedMirrorDemo(table);
  const devices = Object.assign((id: string) => (id === 'p' ? pmos : undefined), {
    byPolarity: (polarity: 'n' | 'p') => (polarity === 'p' ? ['p'] : []),
  });
  const sized = (file: object): SheetResult =>
    evaluateLines(readSheet(file).lines!, table, devices, { settings, rangePoint: 'none' });
  const line = { name: 'M1', type: 'p', L: 5e-7, gm_id: 12 };
  const read = { formatVersion: 3, title: 'one', equations: [{ name: 'v', expr: 'M1.vds' }] };

  it.each([0.6, -0.6])('is read by its size on a table with voltages below zero: %s', (vds) => {
    const alone = sized({ ...read, transistors: [{ ...line, id: 1e-5, vds }] });
    const onNodes = sized({
      ...read,
      ports: ['vdd', 'g'],
      imposed: { vdd: 1.8, g: 'find' },
      transistors: [{ ...line, d: 'x', g: 'g', s: 'vdd', b: 'vdd', vds }],
      elements: [{ name: 'I1', kind: 'I', between: ['x', 'gnd'], value: 1e-5 }],
    });
    for (const res of [alone, onNodes]) {
      expect(res.verdict?.verdict).toBe('feasible');
      expect(res.values.v).toBeCloseTo(-0.6, 9);
    }
    expect(onNodes.values['V(x)']).toBeCloseTo(1.2, 9);
  });
});

describe('the statement that sizes a transistor', () => {
  it.each([
    ['otas/five-transistor-ota', 'in', 'gm'],
    ['otas/five-transistor-ota', 'ldr', 'W'],
    ['otas/five-transistor-ota', 'in', 'W'],
    ['otas/differential-pair-tail', 'in', 'W'],
    ['otas/degenerated-differential-pair', 'in', 'gm'],
    ['otas/current-mirror-ota', 'mload', 'W'],
    ['otas/current-mirror-ota', 'in', 'W'],
    ['otas/current-mirror-ota', 'nmir', 'gm'],
    ['multistage/two-stage-miller-ota', 's2', 'gm'],
    ['multistage/two-stage-cascode-comp-ota', 'ld1', 'W'],
    ['otas/telescopic-cascode-ota', 'in', 'W'],
    ['otas/gain-boosted-cascode-ota', 'casc_p', 'W'],
    ['otas/gain-boosted-cascode-ota', 'in', 'gm'],
    ['mirrors-bias/nmos-bias-reference', 'ref', 'gm'],
    ['mirrors-bias/nmos-cascode-bias', 'casc', 'gm'],
    ['mirrors-bias/degenerated-current-mirror', 'ref', 'gm'],
    ['mirrors-bias/beta-multiplier-bias', 'm1', 'gm'],
  ])('of %s can be another one: %s states its %s in place of its gm/ID', (path, name, quantity) => {
    const file = wholeFile(path);
    const was = calculated(file).values;
    const transistors = file.transistors!.map((t) => {
      const { gm_id: _, ...rest } = t as FileSized;
      return t.name === name ? { ...rest, [quantity]: was[`${name}__${quantity}`] } : t;
    });
    const is = calculated({ ...file, transistors } as FileSheet).values;
    // The table is read along one curve for gm and along another one for gm/ID.
    for (const n of Object.keys(was).filter((k) => k.startsWith('V(')))
      expect(apart(was[n], is[n]), n).toBeLessThan(5e-4);
  });
});

describe('a transistor that states only its length and its current', () => {
  const follower = (reader: object): SheetResult =>
    calculated({
      formatVersion: 3,
      title: 'source follower',
      ports: ['vdd', 'in', 'vb', 'y'],
      imposed: { vdd: 0.9, in: 0.9, vb: 0.7, y: 0.5 },
      transistors: [
        { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, W: 1e-5, id: 2e-5 },
        { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7 },
        { ...wired('M3', 'n', 'y out gnd gnd'), L: 5e-7, ...reader },
      ],
    } as FileSheet);

  it('gets its width from its gate node, also where a search finds that node', () => {
    const res = follower({ id: 1e-6 });
    const { vgs, W, id } = sizesOf(res).get('M3')!;
    expect(id).toBe(1e-6);
    expect(vgs).toBeCloseTo(res.values['V(out)'], 9);
    // With that width in place of the current, it has the same current.
    expect(sizesOf(follower({ W })).get('M3')!.id! / 1e-6).toBeCloseTo(1, 6);
  });
});

describe('an amplifier with a fixed width for each transistor', () => {
  /** A sheet with the widths, the lengths and the inputs of its finished design as numbers. */
  const withSizes = (path: string): [FileSheet, SheetResult['values']] => {
    const file = wholeFile(path);
    const { values } = calculated(file);
    const inputs = file.ports!.filter((p) => file.imposed?.[p] === undefined);
    const fixed = {
      ...file,
      imposed: {
        ...file.imposed,
        ...Object.fromEntries(inputs.map((p) => [p, values[`V(${p})`]])),
      },
      required: {},
      params: file.params!.filter((p) => p.value !== 'find'),
      transistors: file.transistors!.map((t) => {
        const { name, type, d, g, s, b } = t as FileSized;
        const [L, W] = ['L', 'W'].map((q) => values[`${name}__${q}`]);
        return { name, type, d, g, s, b, L, W };
      }),
    };
    return [fixed, values];
  };

  it.each([
    ['otas/current-mirror-ota', [['V(nmir)', 'V(tail)'], ['V(out)']]],
    ['otas/five-transistor-ota', [['V(out)', 'V(tail)']]],
  ])('has the voltages of the design, with few searches at a time: %s', (path, sets) => {
    const [file, was] = withSizes(path);
    const is = calculated(file).values;
    for (const n of Object.keys(was).filter((k) => k.startsWith('V(')))
      expect(apart(was[n], is[n]), n).toBeLessThan(1e-3);
    const { graph } = treeOf(readSheet(file).lines!);
    expect(graph.searched.map((set) => [...set].sort())).toEqual(sets);
  });

  it('searches the voltage of a node with the balance of the currents there', () => {
    const [file] = withSizes('otas/five-transistor-ota');
    const { graph } = treeOf(readSheet(file).lines!);
    const by = graph.relations.find((r) => r.id === 'c:V(tail)')!;
    expect(by.reads.filter((id) => id.endsWith('.id')).sort()).toEqual([
      'd:in.id',
      'd:inr.id',
      'd:tail.id',
    ]);
  });
});

describe('a circuit whose currents follow from one another', () => {
  const L = 5e-7;
  /** The current of each transistor and the voltage of each node, for a circuit that has them all. */
  const solved = (file: Partial<FileSheet>) => {
    const { verdict, values } = calculated(ota({ params: [], ...file }));
    expect(verdict!.verdict).toBe('feasible');
    return { V: (n: string) => values[`V(${n})`], I: (n: string) => values[`${n}__id`] };
  };

  it('finds the free output of a folded cascode OTA with typed currents', () => {
    const { V, I } = solved({
      ports: ['vdd', 'inp', 'inn', 'vbp', 'vcn', 'vbn'],
      imposed: { vdd: 1.8, inp: 0.5, inn: 0.5, vbp: 'find', vcn: 1, vbn: 'find' },
      transistors: [
        { ...wired('M0', 'p', 'tail vbp vdd vdd'), L, gm_id: 12, id: 2e-5 },
        { ...wired('M1', 'p', 'a inp tail vdd'), L, gm_id: 16 },
        { ...wired('M2', 'p', 'b inn tail vdd'), L, W: 'M1.W' },
        { ...wired('M3', 'n', 'a vbn gnd gnd'), L, gm_id: 10, id: 2.4e-5 },
        { ...wired('M4', 'n', 'b vbn gnd gnd'), L, W: 'M3.W' },
        { ...wired('M5', 'n', 'm vcn a gnd'), L, gm_id: 14 },
        { ...wired('M6', 'n', 'out vcn b gnd'), L, W: 'M5.W' },
        { ...wired('M7', 'p', 'm m vdd vdd'), L, gm_id: 10 },
        { ...wired('M8', 'p', 'out m vdd vdd'), L, W: 'M7.W' },
      ] as FileTransistor[],
    });
    expect(V('out')).toBeCloseTo(V('m'), 4);
    expect(I('M5')).toBeCloseTo(I('M3') - I('M1'), 10);
    expect(I('M8')).toBeCloseTo(1.4e-5, 9);
  });

  const telescopic: Partial<FileSheet> = {
    ports: ['vdd', 'inp', 'inn', 'vcn', 'vcp', 'vb'],
    imposed: { vdd: 1.8, inp: 0.8, inn: 'find', vcn: 1.25, vcp: 0.75, vb: 'find' },
    required: { 'V(out)': 0.9 },
    transistors: [
      { ...wired('M0', 'n', 'tail vb gnd gnd'), L, gm_id: 12, id: 2e-5 },
      { ...wired('M1', 'n', 'a inp tail gnd'), L, gm_id: 15 },
      { ...wired('M2', 'n', 'b inn tail gnd'), L, W: 'M1.W' },
      { ...wired('M3', 'n', 'm vcn a gnd'), L, gm_id: 15 },
      { ...wired('M4', 'n', 'out vcn b gnd'), L, W: 'M3.W' },
      { ...wired('M5', 'p', 'm vcp c vdd'), L, gm_id: 15 },
      { ...wired('M6', 'p', 'out vcp d vdd'), L, W: 'M5.W' },
      { ...wired('M7', 'p', 'c m vdd vdd'), L, gm_id: 10 },
      { ...wired('M8', 'p', 'd m vdd vdd'), L, W: 'M7.W' },
    ] as FileTransistor[],
  };

  it('finds the input and the bias of a telescopic OTA with a required output', () => {
    const { V, I } = solved(telescopic);
    expect(V('out')).toBeCloseTo(0.9, 9);
    for (const [below, above] of [
      ['M2', 'M4'],
      ['M4', 'M6'],
      ['M6', 'M8'],
    ])
      expect(apart(I(below), I(above))).toBeLessThan(1e-6);
    expect(I('M1') + I('M2')).toBeCloseTo(2e-5, 10);
  });

  it('names a node whose currents do not balance, before any requirement that fails there', () => {
    const stage = {
      ports: ['vdd', 'in', 'vbp'],
      imposed: { vdd: 1.5, in: 0.6, vbp: 0.8 },
      transistors: [
        { ...wired('M1', 'n', 'out in gnd gnd'), L, W: 2e-6 },
        { ...wired('M2', 'p', 'out vbp vdd vdd'), L, W: 1e-6 },
      ] as FileTransistor[],
    };
    const { lines } = readSheet(ota({ params: [], ...stage }));
    // A value that a script gives to a node voltage takes the node off its balance.
    const { items } = evaluateLines(lines!, table, undefined, {
      settings,
      rangePoint: 'none',
      imposed: { 'V(out)': 0.1 },
    });
    const solution = items!.filter((i) => !isImposed(i));
    expect(solution.filter((i) => i.status === 'failed' && i.cause.kind === 'fails')).not.toEqual(
      [],
    );
    const verdict = verdictOf(solution);
    expect(verdict.verdict).toBe('undetermined');
    expect(verdictReason(verdict, items).map(lineText)).toEqual([
      'The currents of transistor M1 and transistor M2 do not balance at node out, so these values are ' +
        'not a solution of the circuit.',
    ]);
    expect(verdictText(verdict).map(lineText)).toEqual([
      'The verdict is undetermined, because the currents at node out do not balance.',
    ]);
  });

  it('balances a pair with resistors at its sources and its drains', () => {
    const { V, I } = solved({
      ports: ['vdd', 'inp', 'inn'],
      imposed: { vdd: 1.8, inp: 1, inn: 1 },
      transistors: [
        { ...wired('M1', 'n', 'o1 inp s1 gnd'), L, gm_id: 14 },
        { ...wired('M2', 'n', 'o2 inn s2 gnd'), L, W: 'M1.W' },
      ] as FileTransistor[],
      elements: [
        { name: 'I1', kind: 'I', between: ['t', 'gnd'], value: 4e-5 },
        { name: 'R1', kind: 'R', between: ['s1', 't'], value: 2e3 },
        { name: 'R2', kind: 'R', between: ['s2', 't'], value: 2e3 },
        { name: 'R3', kind: 'R', between: ['vdd', 'o1'], value: 2e4 },
        { name: 'R4', kind: 'R', between: ['vdd', 'o2'], value: 2e4 },
      ],
    });
    for (const n of ['1', '2']) {
      expect(V(`o${n}`)).toBeCloseTo(1.4, 6);
      expect(V(`s${n}`) - V('t')).toBeCloseTo(0.04, 6);
    }
    expect(I('M1') + I('M2')).toBeCloseTo(4e-5, 10);
  });
});

describe('common-source stages with resistor loads and typed widths', () => {
  /** Stages one after the other, each with its output on the gate of the next one. */
  const stages = (input: number, R: number, widths: readonly number[]): SheetResult =>
    calculated({
      ...ota({ params: [], ports: ['in', 'vdd'], imposed: { in: input, vdd: 1.5 } }),
      transistors: widths.map((W, i) => ({
        ...wired(`M${i + 1}`, 'n', `o${i + 1} ${i ? `o${i}` : 'in'} gnd gnd`),
        L: 5e-7,
        W,
      })),
      elements: widths.map((_, i) => ({
        name: `R${i + 1}`,
        kind: 'R',
        between: ['vdd', `o${i + 1}`],
        value: R,
      })),
    });

  it('are found from the input to the output, up to one that is outside its table', () => {
    const [one, two] = [[1e-5], [1e-5, 1e-6]].map((widths) => stages(0.5, 5e3, widths));
    expect(one.verdict!.verdict).toBe('feasible');
    expect(two.values['V(o1)']).toBeCloseTo(one.values['V(o1)'], 9);
    expect(two.values['V(o2)']).toBeUndefined();
    expect(two.warnings.find((w) => w.severity === 'error')!.message).toMatch(
      /^Transistor M2 asks for a gate-source voltage of 1.22\sV. The table holds/,
    );
  });

  it('balance where only leakage flows', () => {
    const { verdict, values } = stages(0, 2e3, [1e-5]);
    expect(verdict!.verdict).toBe('feasible');
    expect(values['V(o1)']).toBeCloseTo(1.5, 5);
    expect(values.M1__id).toBeLessThan(1e-9);
  });
});

describe('the voltage of a node by its name', () => {
  it('is read in an equation and in a check', () => {
    const res = calculated(
      ota({
        equations: [{ name: 'offset', expr: 'V(out) - V(x)', unit: 'V' }],
        checks: [{ id: 'high', kind: 'critical', lhs: 'V(out)', op: '>=', rhs: 'V(inn) - 0.3' }],
      }),
    );
    expect(res.values.offset).toBe(res.values['V(out)'] - res.values['V(x)']);
    // The mirror and the pair are equal on both sides, so both sides have one voltage.
    expect(res.values.offset).toBeCloseTo(0, 4);
    expect(res.checks.find((c) => c.id === 'high')).toMatchObject({
      lhsValue: res.values['V(out)'],
      rhsValue: 0.9 - 0.3,
    });
  });

  it('is one of the voltages and the length that an equation reads of a transistor', () => {
    const of = ['L', 'vgs', 'vds', 'vsb'].map((q) => ({ name: `own_${q}`, expr: `M1.${q}` }));
    const { values: v } = calculated(ota({ equations: of }));
    expect(v).toMatchObject({ own_L: 5e-7, own_vsb: v['V(tail)'] });
    expect(v.own_vds).toBeCloseTo(v['V(x)'] - v['V(tail)'], 12);
    expect(v.own_vgs).toBeCloseTo(0.9 - v['V(tail)'], 9);
  });

  it('is what a requirement keeps, with the statement that then has to go', () => {
    const file = ota({ required: { 'V(out)': 'V(vdd)/2' } });
    const res = calculated({ ...file, transistors: withoutMirrorBias(file) });
    expect(res.values['V(out)']).toBeCloseTo(0.9, 9);
    // The mirror takes the gate drive that puts the output there.
    expect(1.8 - res.values['V(x)']).toBeCloseTo(0.9, 6);
  });
});

describe('what a sheet requires', () => {
  it('is in the result with the value that the design has', () => {
    const required = { 'V(out)': 0.9 };
    const transistors = withoutMirrorBias(ota());
    expect(calculated(ota({ required, transistors })).required).toEqual([
      { name: 'V(out)', value: 0.9, required: 0.9, difference: 0 },
    ]);
    // Nothing defines this value, so there is no number to compare.
    expect(calculated(ota({ required: { 'V(out)': 'mid' } })).required).toEqual([]);
  });

  it('holds within the tolerance of a search', () => {
    const path = 'applications/sc-settling-to-ota-spec';
    const [beta] = calculated(wholeFile(path)).required!;
    expect(beta.name).toBe('beta');
    expect(beta.difference).toBe(beta.value - beta.required);
    expect(Math.abs(beta.difference / beta.required)).toBeLessThan(1e-9);
  });
});

describe('a resistor or a source whose value is to find', () => {
  const stage = (kind: 'R' | 'I', value: string | number, rest: Partial<FileSheet>) =>
    calculated({
      formatVersion: 3,
      title: 'one stage',
      ports: ['vdd', 'in'],
      imposed: { vdd: 1.5, in: 'find' },
      transistors: [{ ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, gm_id: 12 }],
      elements: [{ name: 'load', kind, between: ['vdd', 'x'], value }],
      ...rest,
    });
  const find = (name: string, range?: FileChoice['range']): FileParam[] => [
    { name, owner: 'choice', value: 'find', ...(range ? { range } : {}) },
  ];
  const required = { 'V(x)': 0.8, 'M1.id': 1e-5 };

  it.each([
    ['its voltage and its current', undefined, 'r', 7e4],
    ['a search of its range', { min: 1e3, max: 1e6 }, 'r', 7e4],
    ['the part of it that is to find', undefined, '2*r', 3.5e4],
  ])('is a resistor that follows from %s', (_, range, value, r) => {
    const { values, verdict } = stage('R', value, { params: find('r', range), required });
    expect(verdict?.verdict).toBe('feasible');
    expect(values.r / r).toBeCloseTo(1, 6);
    expect(values['V(x)']).toBeCloseTo(0.8, 9);
  });

  it('is a source that follows from a required current, or from a required gm', () => {
    const byCurrent = stage('I', 'i', { params: find('i'), required });
    expect(byCurrent.values.i / 1e-5).toBeCloseTo(1, 9);
    const byGm = stage('I', 'i', {
      params: find('i', { min: 1e-6, max: 1e-4 }),
      required: { 'V(x)': 0.8, 'M1.gm': 1.2e-4 },
    });
    expect(byGm.values.i / 1e-5).toBeCloseTo(1, 6);
  });

  it('is undetermined where its range holds no solution', () => {
    const res = stage('R', 'r', { params: find('r', { min: 1e3, max: 1e4 }), required });
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.r).toBeUndefined();
  });

  it.each([
    ['vdd', 'in'],
    ['vdd', 'in', 'x'],
  ])('gives the supply over it, whether the output is a port or not: %s %s %s', (...ports) => {
    const { values, verdict } = stage('R', 5e4, {
      ports,
      imposed: { vdd: 'find', in: 'find' },
      required,
    });
    expect(verdict?.verdict).toBe('feasible');
    expect(values['V(vdd)']).toBeCloseTo(0.8 + 1e-5 * 5e4, 9);
  });

  it('can stand beside a resistor that reads its transistor', () => {
    const { values } = stage('R', '8/M1.gm', {
      required: { 'M1.id': 1e-5 },
      equations: [{ name: 'gain', expr: 'M1.gm*(V(vdd) - V(x))/M1.id' }],
    });
    expect(values.gain).toBeCloseTo(8, 9);
  });
});

describe('something in a file that its lines leave out', () => {
  const said = 'value of component R1 is true. It takes a number or an expression.';
  const R1 = { name: 'R1', kind: 'R', between: ['out', 'gnd'], value: true };
  const gain = (rhs: number, more: object = {}): Partial<FileSheet> =>
    ({
      equations: [{ name: 'Av', expr: 'M1.gm/(M2.gds + M4.gds)', ...more }],
      checks: [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs }],
    }) as Partial<FileSheet>;
  const withR1 = (over: Partial<FileSheet>): FileSheet =>
    ota({ ...over, elements: [R1] as unknown as FileSheet['elements'] });

  it('leaves the verdict undetermined, also where a requirement fails', () => {
    expect(calculated(ota(gain(20))).verdict?.verdict).toBe('feasible');
    for (const rhs of [20, 100])
      for (const res of [
        calculated(withR1(gain(rhs))),
        runSheet(readSheet(withR1(gain(rhs))).lines!, table),
      ]) {
        expect(res.verdict?.verdict).toBe('undetermined');
        expect(verdictReason(res.verdict!, res.items).map(lineText)).toEqual([said]);
      }
  });

  it('is named before what the count finds', () => {
    const params: FileParam[] = [{ name: 'I_tail', owner: 'choice', unit: 'A' }];
    const { items, verdict } = calculated(withR1({ params }));
    expect(verdictReason(verdict!, items).map(lineText)).toEqual([
      said,
      'I_tail is left to set.',
      'Give it a value.',
    ]);
  });

  it.each([
    ['a wrong key', gain(20, { unitt: '1' }), 'unitt is not a key of equation Av.'],
    [
      'a key that the tool does not calculate with yet',
      gain(20, { measures: { what: 'gain', from: 'V(inp)', to: 'V(out)' } }),
      'The tool does not calculate with measures of equation Av yet.',
    ],
  ])('can be %s', (_what, over, message) => {
    const { verdict, items, values } = calculated(ota(over));
    expect(verdict?.verdict).toBe('undetermined');
    expect(verdictReason(verdict!, items).map(lineText)).toEqual([message]);
    expect(values).toEqual(calculated(ota(gain(20))).values);
  });

  /** Expects the numbers of the whole sheet where the current of a part at the output changes nothing, and
   *  none for what follows from that current. */
  const expectWithheld = (file: FileSheet, ...messages: string[]): void => {
    const [whole, res] = [calculated(ota()), calculated(file)];
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(verdictReason(res.verdict!, res.items).map(lineText)).toEqual(messages);
    for (const v of ['V(tail)', 'V(x)', 'V(vb)'])
      expect(res.values[v]).toBeCloseTo(whole.values[v], 9);
    const [sizes, all] = [res, whole].map(sizesOf);
    expect(sizes.get('M5')!.W / all.get('M5')!.W).toBeCloseTo(1, 9);
    for (const name of ['M1', 'M2', 'M3', 'M4']) expect(sizes.get(name)?.ok).not.toBe(true);
    for (const v of ['V(out)', 'Av']) expect(res.values).not.toHaveProperty([v]);
  };

  it.each([
    ['M1', 'Entry 1 of transistors and entry 6 of transistors both have the name M1. Rename one.'],
    ['M 1', "M 1 can't be a name, because a space is not allowed in one. Write M_1, for example."],
  ])('can be a transistor by the name %s, whose current is not known', (name, message) => {
    const second = { ...wired(name, 'n', 'out inn gnd gnd'), L: 5e-7, gm_id: 10 };
    const f = ota(gain(20));
    expectWithheld({ ...f, transistors: [...f.transistors!, second] }, message);
  });

  it.each<[string, object, string]>([
    [
      'a wrong name',
      { name: 'R-1' },
      "R-1 can't be a name, because a dash is not allowed in one. Write R_1, for example.",
    ],
    [
      'an empty value',
      { value: '' },
      'value of component R1 is empty. It takes a number or an expression.',
    ],
    [
      'one node',
      { between: ['out'] },
      'between of component R1 is a list. It takes a list of two nodes.',
    ],
    ['no nodes', { between: undefined }, 'component R1 needs the key between.'],
    [
      'a wrong kind',
      { kind: 'Q' },
      'kind of component R1 is Q. It takes R, C, I, V or unsupported.',
    ],
  ])('can be a resistor with %s, whose current is not known', (_what, over, message) => {
    const elements = [{ ...R1, value: 2e5, ...over }];
    const file = { ...ota(gain(20)), elements } as unknown as FileSheet;
    expectWithheld(JSON.parse(JSON.stringify(file)) as FileSheet, message);
  });

  /** What a sheet says where the component `name` has no value. */
  const leftToSet = (name: string): string[] => [
    'The statements of the sheet do not determine one design.',
    `${name} is left to set.`,
    'Give it a value.',
  ];
  it('can be the value of a resistor, whose current is not known', () => {
    const { value: _, ...open } = R1;
    const file = { ...ota(gain(20)), elements: [open] } as FileSheet;
    expectWithheld(file, ...leftToSet('R1'));
  });

  it('can be a transistor that the sheet reads', () => {
    const f = ota({ checks: [{ id: 'c', kind: 'critical', lhs: 'M4.gds', op: '<=', rhs: 1 }] });
    const transistors = f.transistors!.map((t) => (t.name === 'M4' ? { ...t, type: 'q' } : t));
    const res = calculated({ ...f, transistors } as unknown as FileSheet);
    const message = 'type of transistor M4 is q. It takes n or p.';
    expect(res.warnings.map((w) => w.message)).toEqual([message]);
    expect(res.checks.map((c) => [c.id, c.status])).toEqual([['c', 'na']]);
    expect(res.values['V(tail)']).toBeCloseTo(calculated(ota()).values['V(tail)'], 9);
    expect(res.values).not.toHaveProperty(['V(out)']);
  });

  it('can be the value of a capacitor, which carries no direct current', () => {
    const Rz = { name: 'Rz', kind: 'R', between: ['out', 'z'], value: 1e3 };
    const Cz = { name: 'Cz', kind: 'C', between: ['z', 'x'] };
    const f = { ...ota(gain(20)), elements: [Rz, Cz] } as unknown as FileSheet;
    const { verdict, items, values } = calculated(f);
    expect(verdictReason(verdict!, items).map(lineText)).toEqual(leftToSet('Cz'));
    expect(values).toMatchObject(calculated(ota(gain(20))).values);
  });
});

describe('a gm/ID that the tool finds', () => {
  const gm_id = (name: string, more: Partial<FileChoice> = {}): FileParam => ({
    ...{ name, owner: 'choice', value: 'find', ...more },
  });
  const { params = [], transistors = [] } = ota();
  const withKeys = (keys: Readonly<Record<string, object>>): FileTransistor[] =>
    transistors.map((t) => ({ ...t, ...keys[t.name] }) as FileTransistor);
  /** The OTA whose mirror states `g` as its gm/ID, with a required output voltage. */
  const loaded = (g: FileParam, over: Partial<FileSheet> = {}): FileSheet =>
    ota({
      params: [...params, g],
      transistors: withKeys({ M3: { gm_id: 'g' } }),
      required: { 'V(out)': 1.1 },
      ...over,
    });

  it('is that of the transistor, and needs no range', () => {
    const file = loaded(gm_id('g'), { equations: [{ name: 'twice', expr: '2*g' }] });
    const res = calculated(file);
    expect(res.verdict?.verdict).toBe('feasible');
    const { g, twice, 'V(x)': x } = res.values;
    expect(x).toBeCloseTo(1.1, 5);
    expect(g).toBe(res.values.M3__gm_id);
    expect(twice).toBe(2 * g);
    const searched = calculated(loaded(gm_id('g', { range: { min: 4, max: 25 } })));
    expect(searched.values.g / g).toBeCloseTo(1, 4);
  });

  it('follows the current of the transistor that it biases', () => {
    const M6 = { ...wired('M6', 'n', 'vb vb gnd gnd'), L: 1e-6, gm_id: 'g' };
    const { imposed, ports } = ota();
    const { vb: _, ...held } = imposed!;
    const file = ota({
      ports: ports!.filter((p) => p !== 'vb'),
      imposed: held,
      params: [gm_id('g')],
      transistors: [...withKeys({ M5: { gm_id: undefined, id: undefined, W: 2e-5 } }), M6].map(
        (t) => JSON.parse(JSON.stringify(t)) as FileTransistor,
      ),
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'vb'], value: 1e-5 }],
      required: { 'M5.id': 2e-5 },
    });
    const { verdict, values, blocks } = calculated(file);
    expect(verdict?.verdict).toBe('feasible');
    const [m5, m6] = ['M5', 'M6'].map((name) => blocks!.find((b) => b.name === name)!.sizing!);
    expect(m5.id / 2e-5).toBeCloseTo(1, 6);
    expect(values.g).toBe(values.M6__gm_id);
    expect(m6.vgs).toBeCloseTo(m5.vgs, 12);
  });

  it('is what a requirement on it says', () => {
    const { verdict, values } = calculated(loaded(gm_id('g'), { required: { g: '2*4' } }));
    expect([verdict?.verdict, values.g]).toEqual(['feasible', 8]);
  });

  it('stays to pick where nothing gives it', () => {
    expect(said(loaded(gm_id('g'), { required: {} }))).toEqual([
      'undetermined',
      'No statement gives g, and the tool does not pick a value from the requirements yet. ' +
        'Give it a value, or a statement that sets it.',
    ]);
  });

  it('is the value that a script imposes on it', () => {
    const { lines } = readSheet(loaded(gm_id('g')));
    const imposed = { g: 9 };
    const res = evaluateLines(lines!, table, undefined, { imposed, rangePoint: 'none' });
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.g).toBe(9);
    expect(res.values.M3__gm_id).toBeCloseTo(9, 9);
  });
});

describe('a value that is found outside the range of its choice', () => {
  /** The verdict on a sheet with a choice to find, and the reason. */
  const said = (choice: object, over: Parameters<typeof ota>[0]) => {
    const find = { owner: 'choice', value: 'find', ...choice } as FileParam;
    const given = (over?.params ?? ota().params!) as FileParam[];
    const params = [...given.filter((p) => p.name !== find.name), find];
    const res = calculated(ota({ ...over, params }));
    const reason = verdictReason(res.verdict!, res.items).map(lineText).join(' ');
    return { res, says: [res.verdict?.verdict, reason.replace(/\u00a0/g, ' ')] };
  };
  const inM1 = { required: { 'M1.id': 2e-5 } };
  const tail = (range: object, over: Parameters<typeof ota>[0] = inM1) =>
    said({ name: 'I_tail', unit: 'A', range }, over);
  const gain = (rhs: string) => ({
    checks: [{ id: 'gain', lhs: 'M1.gm/M2.gds', op: '>=', rhs, kind: 'critical' }],
  });

  it('is infeasible where the current of one half is already past the range', () => {
    const { res, says } = tail({ min: 1e-6, max: 1e-5 });
    expect(says).toEqual([
      'infeasible',
      'M1.id = 20 µA needs I_tail = 40 µA, but its range ends at 10 µA.',
    ]);
    expect(res.values.I_tail / 4e-5).toBeCloseTo(1, 5);
    expect(res.warnings.filter((w) => w.severity !== 'info')).toEqual([]);
  });

  it('is undetermined where the proof needs the current of the other half', () => {
    const needs = 'M1.id = 20 µA needs I_tail = 40 µA, but its range';
    expect(tail({ max: 3e-5 }).says).toEqual(['undetermined', `${needs} ends at 30 µA.`]);
    expect(tail({ min: 5e-5 }).says).toEqual(['undetermined', `${needs} starts at 50 µA.`]);
  });

  it('names the current that is typed in the transistor', () => {
    const transistors = ota().transistors!.map((t) => (t.name === 'M1' ? { ...t, id: 2e-5 } : t));
    expect(tail({ min: 1e-6, max: 1e-5 }, { transistors }).says).toEqual([
      'infeasible',
      'M1.id = 20 µA needs I_tail = 40 µA, but its range ends at 10 µA.',
    ]);
  });

  it('is inside at an end of the range', () => {
    expect(tail({ min: 4e-5, max: 1e-4 }).says).toEqual(['feasible', '']);
    expect(tail({ min: 1e-6, max: 4e-5 }).says).toEqual(['feasible', '']);
  });

  const fromGm = (gm: string, needed: string) =>
    tail(
      { min: 1e-6, max: 1e-5 },
      {
        required: { [gm]: needed },
        params: [{ name: 'I_ref', owner: 'spec', value: 1e-5, unit: 'A' }],
      },
    );

  it('is infeasible where a required gm needs a larger current', () => {
    const { res, says } = fromGm('M1.gm', '30*I_ref');
    expect(says).toEqual([
      'infeasible',
      'M1.gm = 30*I_ref needs I_tail = 40 µA, but its range ends at 10 µA.',
    ]);
    expect(res.values.I_tail / 4e-5).toBeCloseTo(1, 5);
  });

  it('is proved from twice a gm with a typed gm/ID, where no value is found', () => {
    const { res, says } = fromGm('2*M1.gm', '60*I_ref');
    expect(says).toEqual([
      'infeasible',
      '2*M1.gm = 60*I_ref needs I_tail of at least 20 µA, but its range ends at 10 µA.',
    ]);
    expect(res.values.I_tail).toBeUndefined();
  });

  it('is proved while other values are still to set', () => {
    const transistors = ota().transistors!.map((t) => {
      const { gm_id: _, ...rest } = t as unknown as Record<string, unknown>;
      return t.name === 'M3' ? rest : t;
    });
    expect(tail({ min: 1e-6, max: 1e-5 }, { ...inM1, transistors }).says[0]).toBe('infeasible');
  });

  it('is not proved from a requirement that has no value yet', () => {
    const [verdict, reason] = tail(
      { min: 1e-6, max: 1e-5 },
      { required: { I_tail: 'SR*1e-12' }, params: [{ name: 'SR', owner: 'spec', unit: 'V/s' }] },
    ).says;
    expect(verdict).toBe('undetermined');
    expect(reason).toMatch(/SR/);
    expect(reason).not.toMatch(/its range/);
  });

  it('decides nothing where one statement is too many', () => {
    const both = { required: { 'M1.id': 2e-5, 'M2.id': 2e-5 } };
    const [verdict, reason] = tail({ min: 1e-6, max: 1e-5 }, both).says;
    expect(verdict).toBe('undetermined');
    expect(reason).toMatch(
      /is one too many.*I_tail must be at least 40 µA, but its range ends at 10 µA\./,
    );
  });

  it('comes after a requirement that fails, unless it is proved', () => {
    const fails = { ...inM1, ...gain('1e6') };
    const { res, says } = tail({ min: 1e-6, max: 3e-5 }, fails);
    expect(says[0]).toBe('non-compliant');
    // The reason stays beside the value.
    expect(res.items!.find((i) => i.name === 'I_tail')).toMatchObject({
      status: 'failed',
      cause: { kind: 'outside-range', data: { limit: 3e-5 } },
    });
    expect(tail({ min: 1e-6, max: 1e-5 }, fails).says[0]).toBe('infeasible');
  });

  it('is named where it is the voltage of a node', () => {
    const gate = (range: object) =>
      said({ name: 'V_b', unit: 'V', range }, { imposed: { ...ota().imposed!, vb: 'V_b' } }).says;
    const [verdict, reason] = gate({ min: 0.05, max: 0.15 });
    expect(verdict).toBe('undetermined');
    expect(reason).toMatch(
      /^V\(vb\) = V_GS of transistor M5 needs V_b = 0\.5\d+ V, but its range ends at 0\.15 V\.$/,
    );
    expect(gate({ min: 0.05, max: 1.5 })).toEqual(['feasible', '']);
  });

  it('is only a warning in a block that the sheet around it gives the value', () => {
    const range = { min: 1e-6, max: 1e-5 };
    const choice = { name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range };
    const block = ota({ imposed: { vb: 'find' }, ports: [...ota().ports!, 'out'] });
    const ports = { vdd: 'vdd', inp: 'inp', inn: 'inn', vb: 'vb', out: 'out' };
    const around = (inside: object, params: object) =>
      calculated({
        formatVersion: 3,
        title: 'one OTA',
        ports: ['vdd', 'inp', 'inn'],
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
        blocks: [{ name: 'a', ref: 'ota', ports, params }],
        sheets: [{ name: 'ota', sheet: { ...block, params: [choice], ...inside } }],
      } as unknown as FileSheet);
    const message = 'block "a": I_tail = 40\u00a0µA, but its range ends at 10\u00a0µA.';
    const typed = around({}, { I_tail: 4e-5 });
    expect(typed.verdict?.verdict).toBe('feasible');
    expect(typed.warnings).toContainEqual(
      expect.objectContaining({ severity: 'warning', message }),
    );
    const found = around(inM1, {});
    expect(found.verdict?.verdict).toBe('infeasible');
    expect(verdictReason(found.verdict!, found.items).map(lineText)).toEqual([
      'M1.id = 20\u00a0µA needs I_tail = 40\u00a0µA in block a, but its range ends at 10\u00a0µA.',
    ]);
  });
});

describe('typed currents that contradict each other', () => {
  const typed = (value?: number) => [
    { name: 'I_tail', owner: 'choice', unit: 'A', ...(value === undefined ? {} : { value }) },
  ];
  /** The transistors, where the width of M2 follows from its current. */
  const own = (ota().transistors as FileSized[]).map((t) => {
    const { W: _, ...rest } = t;
    return t.name === 'M2' ? rest : t;
  });
  /** The OTA with a tail current and the current of M1, and what else changes. */
  const pair = (I_tail: number | undefined, id: number, over: object = {}): FileSheet =>
    ota({ params: typed(I_tail), transistors: own, required: { 'M1.id': id }, ...over });
  /** The items that are outside their range. */
  const outside = (items: readonly Item[]) =>
    items.flatMap((i) => (i.status === 'failed' && i.cause.kind === 'outside-range' ? [i] : []));
  /** The verdict, with its reason and what to change. */
  const said = (file: FileSheet): string[] => {
    const { verdict, items } = calculated(file);
    const reason = verdictReason(verdict!, items);
    return [verdict!.verdict, ...reason.map((x) => lineText(x).replace(/\u00a0/g, ' '))];
  };
  /** The OTA with the drain and the source of M2 swapped. The resistor lets a current into its node. */
  const swapped = (more: object = {}) => ({
    transistors: own.map((t) =>
      t.name === 'M2' ? { ...t, ...wired('M2', 'n', 'tail inn out gnd'), ...more } : t,
    ),
    elements: [{ name: 'R_L', kind: 'R', between: ['out', 'gnd'], value: 1e6 }],
  });
  const fix = 'Change one of the two, or swap the drain and the source of M2.';

  it('are infeasible, and the reason names them and the transistor', () => {
    const reason =
      'M1.id = 20 µA and I_tail = 10 µA contradict each other, because M2 would need −10 µA.';
    expect(said(pair(1e-5, 2e-5))).toEqual(['infeasible', reason, fix]);
    expect(standardProblems(reason)).toEqual([]);
    expect(standardProblems(fix)).toEqual([]);
  });

  it('are named by the gm and the gm/ID that give a current', () => {
    expect(said(pair(1e-5, 0, { required: { 'M1.gm': 3e-4 } }))).toEqual([
      'infeasible',
      'M1.gm = 300 µS, M1.gm_id = 15 /V and I_tail = 10 µA contradict each other, ' +
        'because M2 would need −10 µA.',
      'Change one of them, or swap the drain and the source of M2.',
    ]);
  });

  it('are infeasible where a transistor is drawn with its drain and source swapped', () => {
    expect(said(pair(1e-5, 5e-6, swapped()))).toEqual([
      'infeasible',
      'M1.id = 5 µA and I_tail = 10 µA contradict each other, because M2 would need −5 µA.',
      fix,
    ]);
    // A transistor whose current may flow both ways has no such limit.
    const bothWays = pair(1e-5, 5e-6, swapped({ [BOTH_WAYS]: true }));
    expect(said(bothWays)).toEqual([
      'undetermined',
      'The tool does not calculate with bidirectional of transistor M2 yet.',
    ]);
    expect(outside(calculated(bothWays).items!)).toEqual([]);
  });

  it('name the block that has them', () => {
    const block = { ...pair(undefined, 2e-5), ports: [...ota().ports!, 'out'] };
    const ports = { vdd: 'vdd', inp: 'inp', inn: 'inn', vb: 'vb', out: 'out' };
    const around = {
      formatVersion: 3,
      title: 'one OTA',
      ports: ['vdd', 'inp', 'inn'],
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
      params: [{ name: 'I_b', owner: 'spec', value: 1e-5, unit: 'A' }],
      blocks: [{ name: 'amp', ref: 'ota', ports, params: { I_tail: 'I_b' } }],
      sheets: [{ name: 'ota', sheet: { ...block, imposed: { vb: 'find' } } }],
    } as unknown as FileSheet;
    expect(said(around)).toEqual([
      'infeasible',
      'amp.M1.id = 20 µA and I_b = 10 µA contradict each other, because amp.M2 would need −10 µA.',
      'Change one of the two, or swap the drain and the source of amp.M2.',
    ]);
  });

  it('include the current of a resistor between typed voltages', () => {
    const file = pair(undefined, 2e-5, {
      params: [],
      required: { 'M1.id': 2e-5, 'V(tail)': 0.2 },
      // V(tail) gives the gate-source voltage of M1, so M1 has no gm/ID.
      transistors: own.flatMap((t) => {
        const { gm_id: _, ...rest } = t;
        return t.name === 'M5' ? [] : [t.name === 'M1' ? rest : t];
      }),
      ports: ['vdd', 'inp', 'inn'],
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
      elements: [{ name: 'R_t', kind: 'R', between: ['tail', 'gnd'], value: 2e4 }],
    });
    expect(said(file)).toEqual([
      'infeasible',
      'M1.id = 20 µA, R_t = 20 kΩ and V(tail) = 0.2 V contradict each other, because M2 would need −10 µA.',
      'Change one of them, or swap the drain and the source of M2.',
    ]);
  });

  it.each<[string, FileSheet, string]>([
    ['the tail current is large enough', pair(2e-5, 1e-5), 'feasible'],
    ['the tail current is empty', pair(undefined, 2e-5), 'undetermined'],
    [
      'each side has a typed current',
      pair(1e-5, 0, { required: { 'M1.id': 5e-6, 'M2.id': 6e-6 } }),
      'undetermined',
    ],
  ])('is not the reason where %s', (_, file, verdict) => {
    const { verdict: is, items } = calculated(file);
    expect(is?.verdict).toBe(verdict);
    expect(outside(items!)).toEqual([]);
  });

  it('count from the smallest current that is not rounding', () => {
    expect(said(pair(2e-5, 2.00001e-5))).toEqual([
      'infeasible',
      'M1.id = 20 µA and I_tail = 20 µA contradict each other, because M2 would need −100 pA.',
      fix,
    ]);
  });

  it('decide nothing where another line has a mistake', () => {
    const file = pair(1e-5, 2e-5, { equations: [{ name: 'e', expr: '2*nope' }] });
    expect(said(file)[0]).toBe('undetermined');
  });

  it('decide it before a requirement that fails', () => {
    const checks = [{ id: 'high', lhs: 'I_tail', op: '>=', rhs: '1', kind: 'critical' }];
    expect(said(pair(1e-5, 2e-5, { checks }))[0]).toBe('infeasible');
  });

  it('leave the value of a current whose rest is zero', () => {
    const branch = (name: string, value: string | number) =>
      ({ name, kind: 'I', between: ['x', 'gnd'], value }) as const;
    const range = { min: 0 };
    const file = {
      formatVersion: 3,
      title: 'currents of one node',
      ports: ['vdd'],
      imposed: { vdd: 1.8 },
      params: [{ name: 'I_b', owner: 'choice', value: 'find', unit: 'A', range }],
      transistors: [{ ...wired('M1', 'p', 'x x vdd vdd'), L: 5e-7, gm_id: 15, id: 3e-5 }],
      elements: [branch('I1', 1e-5), branch('I2', 2e-5), branch('I3', 'I_b')],
    } as unknown as FileSheet;
    const { verdict, items } = calculated(file);
    expect(verdict?.verdict).not.toBe('infeasible');
    expect(outside(items!)).toEqual([]);
  });
});

describe('a requirement that fails in a sheet with a mistake', () => {
  const fails = { id: 'high', lhs: 'M1.gm', op: '>=', rhs: '1', kind: 'critical' };
  const stray = { name: 'I1', kind: 'I', between: ['vdd', 'z'], value: 3e-5 };
  const equation = (expr: string) => ({ equations: [{ name: 'e', expr }] });
  const verdictOn = (over: object) =>
    calculated(ota({ checks: [fails], ...over })).verdict?.verdict;

  it.each<[string, object]>([
    ['a current that has no way out of a node', { elements: [stray] }],
    ['an equation that cannot be read', equation('2*(3')],
    ['an equation that reads an unknown name', equation('2*nope')],
    ['an equation that reads itself', equation('e+1')],
    ['a requirement that cannot be read', { checks: [fails, { ...fails, id: 'b', rhs: '1+(' }] }],
  ])('says nothing about the design: %s', (_, over) => {
    expect(verdictOn(over)).toBe('undetermined');
  });

  it('decides where a value is only left to set', () => {
    const params = [...ota().params!, { name: 'q', owner: 'spec', unit: 'A' }];
    expect(verdictOn({ params, ...equation('2*q') })).toBe('non-compliant');
    expect(verdictOn({})).toBe('non-compliant');
  });
});

describe('an operating range that cannot be right', () => {
  const across = (operatingRange: FileSpec['operatingRange'], rest: FileParam[] = []) => {
    const { values, designPoint, verdict, rangeEnds, warnings } = runSheet(
      readSheet({
        formatVersion: 3,
        title: 'one stage',
        ports: ['vdd', 'in'],
        imposed: { vdd: 1.5, in: 'vin' },
        params: [{ name: 'vin', owner: 'spec', value: 0.5, unit: 'V', operatingRange }, ...rest],
        transistors: [{ ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, W: 1e-5 }],
        elements: [{ name: 'load', kind: 'R', between: ['vdd', 'x'], value: 5e3 }],
      }).lines!,
      table,
    );
    expect(designPoint?.verdict).toBe('compliant');
    expect(values['V(x)']).toBeGreaterThan(0);
    return {
      verdict: verdict?.verdict,
      ends: rangeEnds?.map((e) => e.verdict?.verdict),
      says: rangeEnds!.map((e) =>
        e.items!.flatMap((i) =>
          i.status === 'failed' ? [findingMessage(textOf(i.cause, i)).replace(/\u00a0/g, ' ')] : [],
        ),
      ),
      warnings,
    };
  };
  const outside =
    'The operating range of vin does not hold its value, 0.5 V. ' +
    'Change the operating range of vin, or its value.';

  it.each<[string, FileSpec['operatingRange'], string]>([
    ['its two ends above the design point', { min: 0.52, max: 0.55 }, outside],
    ['its one end above the design point', { min: 0.52 }, outside],
    ['its one end below the design point', { max: 0.48 }, outside],
    ['an end that is an expression', { min: 'low', max: 0.55 }, outside],
    [
      'its two ends in the wrong order',
      { min: 0.55, max: 0.45 },
      'The high end of vin is below its low end. ' +
        'At this corner, vin would run from 0.55 V down to 0.45 V. ' +
        'Set the high end of vin above its low end.',
    ],
  ])('leaves the design point its numbers: %s', (_, range, says) => {
    const low: FileParam = { name: 'low', owner: 'spec', value: 0.52, unit: 'V' };
    expect(across(range, [low])).toEqual({
      verdict: 'undetermined',
      ends: ['undetermined', 'undetermined'],
      says: [[says], [says]],
      warnings: [],
    });
  });

  it('is right with the design point at one of its ends', () => {
    expect(across({ min: 0.5, max: 0.55 })).toMatchObject({
      verdict: 'feasible',
      ends: ['compliant', 'compliant'],
    });
  });
});

/** The first finding of a sheet as its text, with the verdict. */
const said = (file: FileSheet): [string | undefined, string | undefined] => {
  const res = calculated(file);
  const [first] = res.warnings.filter((w) => w.severity === 'error');
  return [res.verdict?.verdict, first?.message];
};

/** The OTA with one key of one transistor cleared, or set. */
const changed = (name: string, key: string, value?: unknown): FileSheet =>
  ota({
    transistors: ota().transistors!.map((t) => {
      if (t.name !== name) return t;
      const { [key]: _, ...rest } = t as unknown as Record<string, unknown>;
      return value === undefined ? rest : { ...rest, [key]: value };
    }),
  });

describe('a sheet with a mistake', () => {
  const { params = [], transistors = [] } = ota();
  const renamed = transistors.map((t) =>
    Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v === 'out' ? 'b.x' : v])),
  );

  const nowhere = {
    ports: ['vdd', 'inp'],
    imposed: { vdd: 1.8, inp: 0.6 },
    transistors: [{ ...wired('M1', 'n', 'out inp gnd gnd'), L: 5e-7 }],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 'nope' }],
  };

  it('is calculated around a value whose name holds a dot, which nothing can read', () => {
    const more = ota({ params: [...params, { name: 'b.x', owner: 'choice', value: 2 }] });
    expect(calculated(more).values['V(out)']).toBe(calculated(ota()).values['V(out)']);
  });

  it.each<[string, Parameters<typeof ota>[0]]>([
    ['a node whose name holds a dot', { transistors: renamed }],
    ['a load whose value is a name that nothing defines', nowhere],
  ])('is undetermined with %s', (_, over) => {
    const res = calculated(ota(over));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values['V(out)']).toBeUndefined();
    // Each name that a relation reads is an unknown, so what waits on it can be found.
    const { unknowns, relations } = treeOf(readSheet(ota(over)).lines!).graph;
    const ids = new Set(unknowns.map((u) => u.id));
    expect(relations.flatMap((x) => x.reads).filter((id) => !ids.has(id))).toEqual([]);
  });

  /** Two diode-connected transistors in series, with no source for their current yet. */
  const stacked = (over: object = {}): SheetResult =>
    calculated(
      ota({
        ...{ params: [], ports: ['x'], imposed: {}, equations: [], checks: [] },
        transistors: [
          { ...wired('M1', 'n', 'y y gnd gnd'), L: 1e-6, gm_id: 10 },
          { ...wired('M2', 'n', 'x x y gnd'), L: 1e-6, gm_id: 10 },
        ],
        ...over,
      }),
    );

  it('is calculated beside a voltage of a node that no part is on yet', () => {
    const unused = ota({ imposed: { ...ota().imposed, vcc: 1.2 } });
    const namedIn = (sheet: FileSheet): string[] =>
      runSheet(readSheet(sheet).lines!, table, undefined, undefined, { settings }).warnings.flatMap(
        ({ message }) => (message.includes('vcc') ? [message] : []),
      );
    const { 'V(vcc)': vcc, ...values } = calculated(unused).values;
    expect(vcc).toBe(1.2);
    expect(values).toEqual(calculated(ota()).values);
    // No number depends on that voltage, so the verdict stays and the check gives a warning.
    const res = runSheet(readSheet(unused).lines!, table, undefined, undefined, { settings });
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.warnings.filter(({ message }) => message.includes('vcc'))).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message:
          'Nothing connects to node vcc, so its voltage has no effect. Connect a part to the node, ' +
          'correct the name vcc, or remove its voltage.',
      }),
    ]);
    // It has an effect where an expression reads it.
    const { equations } = ota();
    const twice = { name: 'twice', expr: 'V(vcc)*2', unit: 'V' };
    for (const read of [
      { ...unused, imposed: { ...unused.imposed, vdd: 'V(vcc)*1.5' } },
      { ...unused, equations: [...equations!, twice] },
    ])
      expect(namedIn(read)).toEqual([]);
    // One that is still empty has no unit yet.
    const { sheet, design } = split(unused);
    expect(sheet.imposed!.vcc).toBeNull();
    const { 'V(vcc)': _, ...others } = design.values!;
    const lines = readSheet(sheet, { ...design, values: others }).lines!;
    expect(validateSheet(lines).map(({ message }) => message)).toEqual([
      expect.stringMatching(/^Nothing connects to node vcc/),
    ]);
    const [first, second] = [stacked(), stacked({ imposed: { vdd: 1.8 } })].map((r) => r.values);
    expect(first.M2__vsb).toBeCloseTo(first.M1__vgs, 9);
    expect(second['V(x)']).toBe(first['V(x)']);
  });

  it('has no operating point where the wiring that gives the body voltage has a mistake', () => {
    const wrong = { name: 'R1', kind: 'R', between: ['x', 'gnd'], value: -1 };
    const res = stacked({ elements: [wrong] });
    expect(res.verdict?.verdict).toBe('undetermined');
    for (const v of ['V(x)', 'M2__vgs', 'M2__vsb']) expect(res.values).not.toHaveProperty([v]);
  });
});

describe('the width of the table', () => {
  const M1 = { ...wired('M1', 'n', 'x x gnd gnd'), L: 5e-7 };
  const diode = (rest: object): SheetResult => {
    const file = {
      formatVersion: 3,
      title: 'a diode',
      ports: ['vdd'],
      imposed: { vdd: 1.5 },
      transistors: [{ ...M1, gm_id: 12 }],
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 1e-5 }],
      ...rest,
    };
    return calculated(file as unknown as FileSheet);
  };

  it.each<[string, object]>([
    ['an equation', { equations: [{ name: 'a', expr: '2*w' }] }],
    ['a requirement', { checks: [{ id: 'c', kind: 'critical', lhs: 'w', op: '<=', rhs: 1 }] }],
    ['a required voltage', { transistors: [M1], required: { 'V(x)': '6e4*w' } }],
    ['the width of a transistor', { transistors: [{ ...M1, W: 'w' }] }],
    ['the gm/ID of a transistor', { transistors: [{ ...M1, gm_id: '1.2e6*w' }] }],
    ['a source', { elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 'w' }] }],
    ['a supply', { imposed: { vdd: '1.5e5*w' } }],
  ])('has no name that a sheet can read: %s', (_, rest) => {
    const res = diode(rest);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.a).toBeUndefined();
  });

  it('is named as a name that nothing defines', () => {
    const { warnings } = diode({ equations: [{ name: 'a', expr: '2*w' }] });
    expect(warnings.map((w) => w.message)).toEqual([
      'Nothing defines w, which a reads. Define w, or change a.',
    ]);
  });

  it('leaves the name to the designer, and the temperature of the table to read', () => {
    const { values } = diode({
      params: [{ name: 'w', owner: 'spec', value: 3 }],
      equations: [
        { name: 'a', expr: '2*w' },
        { name: 'b', expr: 'T' },
      ],
    });
    expect(values).toMatchObject({ a: 6, b: 300.15 });
  });
});

describe('a value without a number, or a name that nothing defines', () => {
  const unsized = { ...wired('M1', 'n', 'x x gnd gnd'), L: 5e-7 };
  const on = { ...unsized, gm_id: 12 };
  const source = (value: unknown) => [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value }];
  const circuit = {
    formatVersion: 3,
    ports: ['vdd'],
    imposed: { vdd: 1.8 },
    transistors: [on],
    elements: source(1e-5),
  };
  /** A transistor as a diode, with the same circuit once more as a block. */
  const sheet = (over: object = {}, below: object = {}): FileSheet =>
    ({
      ...{ ...circuit, title: 'two diodes' },
      blocks: [{ name: 'a', ref: 'cell', ports: { vdd: 'vdd' }, params: { g: 12 } }],
      equations: [{ name: 'width', expr: 'M1.W' }],
      sheets: [
        {
          name: 'cell',
          sheet: {
            ...{ ...circuit, title: 'a diode' },
            params: [{ name: 'g', owner: 'spec', value: 12 }],
            transistors: [{ ...on, gm_id: 'g' }],
            equations: [{ name: 'w', expr: 'M1.W' }],
            provides: ['w'],
            ...below,
          },
        },
      ],
      ...over,
    }) as unknown as FileSheet;
  const passed = (g: unknown) => ({
    blocks: [{ name: 'a', ref: 'cell', ports: { vdd: 'vdd' }, params: { g } }],
  });
  const stated = (over: object) => ({ transistors: [{ ...on, ...over }] });
  const BOTH = ['width', 'a'];

  it.each<[string, FileSheet, string, readonly string[]]>([
    [
      'the voltage of a supply',
      sheet({ imposed: { vdd: 'nope' }, transistors: [on], elements: source(1e-5) }),
      'Nothing defines nope, which V(vdd) reads. Define nope, or change V(vdd).',
      BOTH,
    ],
    [
      'a source',
      sheet({ elements: source('nope') }),
      'Nothing defines nope, which I1 reads. Define nope, or change I1.',
      ['a'],
    ],
    [
      'a source of a block',
      sheet({}, { elements: source('nope') }),
      'Nothing defines nope, which I1 of a reads. Define nope, or change I1 of a.',
      ['width'],
    ],
    [
      'a required voltage that is one too many',
      sheet({ required: { 'V(x)': 'nope' } }),
      'Nothing defines nope, which V(x) reads. Define nope, or change V(x).',
      BOTH,
    ],
    [
      'a required voltage that has to size the transistor',
      sheet({ required: { 'V(x)': 'nope' }, transistors: [unsized] }),
      'Nothing defines nope, which V(x) reads. Define nope, or change V(x).',
      ['a'],
    ],
    [
      'a requirement on a node that is not there',
      sheet({ required: { 'V(y)': 0.5 } }),
      'A requirement names V(y), and the sheet has no node y. Name another node in V(y), or remove the requirement.',
      BOTH,
    ],
    [
      'the gm/ID of a transistor',
      sheet(stated({ gm_id: 'nope' })),
      'Transistor M1 cannot be sized, because gm_id gives no number. ' +
        'gm_id reads nope, and the sheet does not define nope. ' +
        'Define nope, or change gm_id of transistor M1.',
      ['a'],
    ],
    [
      'the width of the table in a transistor',
      sheet(stated({ gm_id: '1.2e6*w' })),
      'Transistor M1 cannot be sized, because gm_id gives no number. ' +
        'gm_id reads w, and the sheet does not define w. ' +
        'Define w, or change gm_id of transistor M1.',
      ['a'],
    ],
    [
      'a value that a transistor reads',
      sheet({
        ...stated({ gm_id: 'g' }),
        equations: [
          { name: 'g', expr: '12/0' },
          { name: 'width', expr: 'M1.W' },
        ],
      }),
      'g gives no number. g divides by zero. Change g.',
      ['a'],
    ],
    [
      'a source that divides by zero',
      sheet({ elements: source('1/0') }),
      'Transistor M1 cannot be sized, because id gives no number. id reads I1, which gives no number.',
      ['a'],
    ],
    [
      'the value of a block',
      sheet(passed('nope')),
      'Block a is not calculated, because its parent sheet gives it no value for g. ' +
        'The parent sheet does not define nope. Define nope in the parent sheet.',
      ['width'],
    ],
  ])('is named: %s', (_, file, message, calculatedStill) => {
    const res = calculated(file);
    expect(res.warnings.find((w) => w.severity === 'error')?.message).toBe(message);
    expect(res.verdict?.verdict).toBe('undetermined');
    const { width, a__w } = res.values;
    const numbers = [Number.isFinite(width) && 'width', Number.isFinite(a__w) && 'a'];
    expect(numbers.filter(Boolean)).toEqual(calculatedStill);
  });

  it('takes the value of the block where its own field is empty', () => {
    const [whole, empty] = [12, ''].map((g) => calculated(sheet(passed(g))).values.a__w);
    expect(empty).toBe(whole);
  });

  it('is the fault of the equation in a block that reads it', () => {
    const equations = [
      { name: 'w', expr: '2*nope' },
      { name: 'twice', expr: '2*w' },
    ];
    const { items = [] } = calculated(sheet({}, { equations }));
    const inBlock = items.filter((i) => i.path[0] === 'a' && i.status !== 'ok');
    expect(inBlock).toMatchObject([
      { name: 'w', status: 'failed', cause: { data: { names: ['nope'] } } },
      { name: 'twice', status: 'withheld', on: [{ name: 'w', path: ['a'] }] },
    ]);
  });

  it('is what each transistor waits on that reads it', () => {
    const y = { name: 'I2', kind: 'I', between: ['vdd', 'y'], value: 1e-5 };
    const M2 = { ...wired('M2', 'n', 'y y gnd gnd'), L: 5e-7, gm_id: 'M1.gm_id' };
    const file = sheet({
      transistors: [{ ...on, gm_id: 'nope' }, M2],
      elements: [...source(1e-5), y],
    });
    const items = calculated(file).items!.filter((i) => i.kind === 'device' && i.path[0] !== 'a');
    expect(items).toMatchObject([
      { path: ['M1'], status: 'failed' },
      { path: ['M2'], status: 'withheld', on: [{ kind: 'device', path: ['M1'] }] },
    ]);
  });
});

describe('a sheet with a statement too few or too many', () => {
  it('names what is left to set, and calculates what does not wait on it', () => {
    const whole = calculated(ota());
    const noTail = ota({ params: [{ name: 'I_tail', owner: 'choice', unit: 'A' }] });
    expect(said(noTail)).toEqual(['undetermined', 'I_tail is left to set. Give it a value.']);
    // The voltages follow from the gm/ID of each transistor, and the widths wait on the current.
    const res = calculated(noTail);
    for (const v of ['V(tail)', 'V(x)', 'V(vb)'])
      expect(res.values[v]).toBeCloseTo(whole.values[v], 9);
    expect(sizesOf(res).get('M1')?.ok).not.toBe(true);
  });

  it('names the current that is left to set, and no node voltage beside it', () => {
    const file = changed('M5', 'id');
    expect(said(file)).toEqual([
      'undetermined',
      'The drain current of M1 is left to set. Give it a value.',
    ]);
    const [whole, res] = [calculated(ota()), calculated(file)];
    expect(res.values['V(tail)']).toBeCloseTo(whole.values['V(tail)'], 9);
  });

  it('has the voltages that follow without the current of a part that is not supported', () => {
    const D1 = { name: 'D1', kind: 'unsupported', nodes: { a: 'tail', k: 'gnd' } };
    const file = ota({ elements: [D1] });
    const [whole, res] = [calculated(ota()), calculated(file)];
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because D1 is not supported.',
    ]);
    // The gm/ID of the pair sets V(tail) below its input voltage, whatever current it carries.
    expect(res.values['V(tail)']).toBeCloseTo(whole.values['V(tail)'], 9);
    const [sizes, all] = [res, whole].map(sizesOf);
    expect(sizes.get('M5')!.W / all.get('M5')!.W).toBeCloseTo(1, 9);
    for (const name of ['M1', 'M2', 'M3', 'M4']) expect(sizes.get(name)?.ok).not.toBe(true);
    expect([...new Set(Object.values(res.withheld!))]).toEqual(['D1']);
  });

  it.each(['out', 'gnd'])(
    'has the output voltage of a source follower with an unsupported part there, with its body on %s',
    (body) => {
      const IB = { name: 'IB', kind: 'I', between: ['out', 'gnd'], value: 1e-5 };
      const L1 = { name: 'L1', kind: 'unsupported', nodes: { a: 'out', b: 'load' } };
      const follower = (elements: unknown[]): FileSheet =>
        ota({
          params: [],
          ports: ['vdd', 'in', 'out'],
          imposed: { vdd: 1.8, in: 1.4 },
          transistors: [{ ...wired('M1', 'n', `vdd in out ${body}`), L: 5e-7, gm_id: 15 }],
          elements,
          equations: [],
          checks: [],
        } as Partial<FileSheet>);
      const [whole, res] = [[IB], [IB, L1]].map((elements) => calculated(follower(elements)));
      expect(verdictText(res.verdict!).map(lineText)).toEqual([
        'The verdict is undetermined, because L1 is not supported.',
      ]);
      // The gm/ID sets the output below the input, whatever current the transistor carries.
      expect(res.values['V(out)']).toBeCloseTo(whole.values['V(out)'], 9);
      expect(sizesOf(res).get('M1')?.ok).not.toBe(true);
    },
  );

  it('keeps the stated current of a transistor whose bias is left to set', () => {
    const file = changed('M5', 'gm_id');
    expect(said(file)).toEqual(['undetermined', 'gm/ID of M5 is left to set. Give it a value.']);
    // The pair and the mirror carry shares of that current, so they have their sizes.
    const [whole, res] = [calculated(ota()), calculated(file)].map(sizesOf);
    for (const name of ['M1', 'M2', 'M3', 'M4'])
      expect(res.get(name)!.W / whole.get(name)!.W).toBeCloseTo(1, 9);
    expect(res.get('M5')?.ok).not.toBe(true);
  });

  it('names what is one too many', () => {
    const [verdict, message] = said(changed('M2', 'gm_id', 12));
    expect(verdict).toBe('undetermined');
    expect(message).toMatch(
      /^One of .*gm\/ID of M2.* is one too many, because the others already give it\./,
    );
  });

  it('says that the tool does not pick a value yet', () => {
    const file = ota({
      params: [
        {
          name: 'I_tail',
          owner: 'choice',
          value: 'find',
          unit: 'A',
          range: { min: 1e-6, max: 1e-4 },
        },
      ],
    });
    expect(said(file)).toEqual([
      'undetermined',
      'No statement gives I_tail, and the tool does not pick a value from the requirements yet. ' +
        'Give it a value, or a statement that sets it.',
    ]);
  });

  /** The sheet with each statement of a transistor removed, and with one more on each. */
  const variants = (file: FileSheet): [string, FileSheet][] =>
    file.transistors!.flatMap((t, i) =>
      ['L', 'W', 'gm_id', 'id'].flatMap((key): [string, FileSheet][] => {
        const own = t as unknown as Record<string, unknown>;
        if ('placed' in t || (key === 'L' && own.L === undefined)) return [];
        const { [key]: stated, ...rest } = own;
        const more = { ...own, [key]: { W: 3.3e-6, gm_id: 14.7, id: 1.1e-5 }[key] };
        const transistors = [...file.transistors!];
        transistors[i] = (stated === undefined ? more : rest) as unknown as FileTransistor;
        return [
          [
            `${stated === undefined ? 'with' : 'without'} ${t.name}.${key}`,
            { ...file, transistors },
          ],
        ];
      }),
    );
  const circuits: [string, FileSheet][] = [
    ['the five-transistor OTA', ota()],
    ...['otas/five-transistor-ota', 'otas/telescopic-cascode-ota', 'stages/cascode-cs-amp'].map(
      (path): [string, FileSheet] => [path, wholeFile(path)],
    ),
  ];
  it.each(circuits)('has a number only where the count finds one: %s', (_, file) => {
    for (const [what, sheet] of variants(file)) {
      const { lines } = readSheet(sheet);
      const { left, tooMany, choices, open } = countStatements(lines!);
      const res = calculated(sheet);
      expect([what, left.length + tooMany.length + choices > 0]).toEqual([what, true]);
      // A requirement that fails whatever is still open decides the verdict.
      expect(['undetermined', 'non-compliant'], what).toContain(res.verdict?.verdict);
      expect(
        res.items!.find((i) => i.status === 'failed'),
        what,
      ).toMatchObject({ kind: 'sheet', path: [] });
      const numbers = [...open].filter((id) => {
        const name = id.slice(2).replaceAll('.', '__');
        return (
          !id.startsWith('i:') &&
          Number.isFinite(res.values[id.startsWith('n:') ? `V(${name})` : name])
        );
      });
      expect([what, numbers]).toEqual([what, []]);
      const { withheld = {}, waitsFor = {} } = res;
      const unsaid = Object.keys(withheld).filter((n) => withheld[n] === '' && !waitsFor[n]);
      expect([what, unsaid]).toEqual([what, []]);
    }
  });

  it.each(circuits)('names the part with a mistake that each value waits for: %s', (_, file) => {
    for (const [i, { name }] of file.transistors!.entries()) {
      const wrong = { ...file, transistors: file.transistors!.map((t) => ({ ...t })) };
      Object.assign(wrong.transistors[i], { type: 'q' });
      const { withheld = {}, waitsFor = {} } = calculated(wrong);
      const names = Object.keys(withheld).filter((n) => withheld[n] === '');
      const parts = names.map((n) => waitsFor[n]?.map(({ why, at }) => `${why} ${at.name}`));
      expect([name, names.length > 0]).toEqual([name, true]);
      expect(parts.filter((all) => !all?.includes(`mistake ${name}`))).toEqual([]);
    }
  });

  /** The OTA with two equations that wait on different things. */
  const waiting = (over: Parameters<typeof ota>[0]): FileSheet =>
    ota({
      equations: [
        { name: 'x', expr: 'V(x)*2' },
        { name: 'y', expr: 'x + M5.gm' },
      ],
      checks: [{ id: 'gate', kind: 'critical', lhs: 'V(vb)', op: '>=', rhs: '0.1' }],
      ...over,
    });

  /** Why a row of the sheet has no number, as the result says it. */
  const rowsOf = (file: FileSheet): Record<string, string> => {
    const { items = [] } = calculated(file);
    return Object.fromEntries(
      items
        .filter((i) => i.status !== 'ok' && ['x', 'y', 'gate'].includes(i.name))
        .map((i) => [i.name, rowReason(i, items)]),
    );
  };

  it('tells of each value what it waits for, and not all that the sheet lacks', () => {
    const params = [{ name: 'I_tail', owner: 'choice', unit: 'A' }];
    expect(rowsOf(waiting({ params }))).toEqual({
      y: 'Not calculated, because I_tail is left to set.',
    });
    const both = waiting({ params, transistors: changed('M5', 'gm_id').transistors });
    expect(rowsOf(both)).toEqual({
      y: 'Not calculated, because gm/ID of M5 and I_tail are left to set.',
      gate: 'Not calculated, because gm/ID of M5 and I_tail are left to set.',
    });
    // The result has it for each name, those of a transistor included.
    const { waitsFor = {} } = calculated(both);
    const names = (of: string) =>
      waitsFor[of]?.map(({ why, at }) => [why, lineText(placeLine(at))]);
    expect(names('M5__vgs')).toEqual([
      ['left', 'gm/ID of M5'],
      ['left', 'I_tail'],
    ]);
    // The current and gm/ID of M1 give its gm, whatever the size of M5 is.
    expect(names('M1__gm')).toEqual([['left', 'I_tail']]);
    const typed = waiting({ transistors: changed('M5', 'gm_id').transistors });
    expect(calculated(typed).values['M1__gm']).toBeGreaterThan(0);
    expect(waitsFor['V(x)']).toBeUndefined();
  });

  it('tells of a value that waits on a part with a mistake, and of what is missing too', () => {
    const wrong = (name: string) =>
      ota().transistors!.map((t) => (t.name === name ? { ...t, type: 'q' } : t));
    const why = 'the entry of transistor M5 has a mistake';
    const checks = [{ id: 'gate', kind: 'critical', lhs: 'V(tail)-M5.vdsat', op: '>=', rhs: '0' }];
    expect(rowsOf(waiting({ checks, transistors: wrong('M5') }))).toEqual({
      y: `Not calculated, because ${why}.`,
      gate: `Not calculated, because ${why}.`,
    });
    const params = [{ name: 'I_tail', owner: 'choice', unit: 'A' }];
    const both = [{ name: 'x', expr: 'M4.gm + M5.gm' }];
    expect(rowsOf(waiting({ params, equations: both, transistors: wrong('M4') })).x).toBe(
      'Not calculated, because the entry of transistor M4 has a mistake and I_tail is left to set.',
    );
    // An entry without a name is named by its list.
    const elements = [{ kind: 'R', between: ['out', 'gnd'], value: 1e6 }];
    const file = waiting({ elements, equations: [{ name: 'x', expr: 'V(out)' }] });
    expect(rowsOf(file).x).toBe('Not calculated, because an entry of elements has a mistake.');
  });

  it('tells of a value that waits on a name that nothing defines', () => {
    const file = waiting({ imposed: { ...ota().imposed, vdd: 'nope' } });
    const why = 'Not calculated, because nothing defines nope.';
    expect(rowsOf(file)).toMatchObject({ x: why, y: why });
    // The sheet states the size of M6, and its row still waits for its drain voltage.
    const { waitsFor = {} } = calculated({
      ...file,
      transistors: [
        ...file.transistors!,
        { ...wired('M6', 'n', 'x vb gnd gnd'), L: 1e-6, W: 1e-6 },
      ],
    });
    for (const name of ['V(vdd)', 'V(x)', 'M6__W'])
      expect(waitsFor[name]).toMatchObject([{ why: 'unresolved', names: ['nope'] }]);
  });

  it('tells of a value that waits on a node with currents that all flow one way', () => {
    const both = ['M6', 'M7'].map((name) => ({
      ...wired(name, 'n', 'z vb gnd gnd'),
      ...{ L: 1e-6, W: 1e-6 },
    }));
    const file = waiting({ transistors: [...ota().transistors!, ...both] });
    const res = calculated({ ...file, equations: [{ name: 'x', expr: '2*V(z)' }] });
    expect(noValueText(res.items!, 'x')).toBe(
      'Not calculated, because the current of M6 and M7 leaves node z, but nothing brings it there.',
    );
    expect(waitsText(res.waitsFor!['V(z)'])).toBe(noValueText(res.items!, 'x'));
    expect(res.values.M5__gm).toBeGreaterThan(0);
  });

  it('tells of a value that waits on a statement too many', () => {
    expect(rowsOf(waiting({ transistors: changed('M5', 'W', 1e-6).transistors })).gate).toMatch(
      /^Not calculated, because .+ is one too many\.$/,
    );
  });
});

it('names the voltage that a transistor waits for, where its search finds none', () => {
  // At this input no voltage of the tail gives M1 its gm/ID.
  const res = calculated(ota({ imposed: { vdd: 1.8, inp: 0.2, inn: 0.2, vb: 'find' } }));
  const why = (name: string) => noValueText(res.items!, name);
  expect([why('V(tail)'), why('M1__W'), why('M5__W')]).toMatchInlineSnapshot(`
    [
      "Not calculated, because no value was found for V(tail).",
      "Not calculated, because no value was found for V(tail).",
      "Not calculated, because no value was found for V(tail).",
    ]
  `);
});

it('names the voltage that was not found where a transistor waits for another one', () => {
  const sheet = wholeFile('otas/folded-cascode-ota');
  // At so low an input, the pair can't carry its current.
  const params = sheet.params!.map((p) =>
    'operatingRange' in p ? { ...p, operatingRange: { min: 0.3, max: 1.05 } } : p,
  );
  const { lines } = readSheet({ ...sheet, params });
  const [low] = evaluateLines(lines!, table, undefined, { settings }).rangeEnds!;
  // The search for the drain voltage of the input pair fails, so its tail voltage is not calculated either.
  for (const name of ['V(fold)', 'V(tail)', 'in__gm', 'tail__gm'])
    expect([name, noValueText(low.items!, name)]).toEqual([
      name,
      'Not calculated, because no value was found for V(fold).',
    ]);
});

describe('a column that only the table of a transistor has', () => {
  const file = ota({
    equations: [
      { name: 'x', expr: 'M1.rg*2' },
      { name: 'y', expr: 'V(x)*2' },
    ],
    checks: [{ id: 'gate', kind: 'critical', lhs: 'V(vb)', op: '>=', rhs: '0.1' }],
  });
  const said = (res: SheetResult): string[] => [
    res.verdict!.verdict,
    ...verdictText(res.verdict!).map((line) => lineText(line)),
    ...(res.items ?? [])
      .filter((i) => i.name === 'x' && i.status !== 'ok')
      .map((i) => rowReason(i, res.items ?? [])),
  ];

  it('has a value', () => {
    const res = calculated(file, withColumns(table, { rg: 120 }));
    expect(res.values.x).toBeCloseTo(240, 9);
    expect(said(res)).toEqual(['feasible']);
  });

  it('is missing where the table has no such column', () => {
    expect(said(calculated(file))).toMatchInlineSnapshot(`
      [
        "undetermined",
        "The verdict is undetermined, because the statements do not determine x.",
        "Not calculated, because the statements of the sheet do not determine one design. x reads M1.rg, and M1 has no quantity or table column of that name.",
      ]
    `);
  });

  it('waits for the table where the transistor has none', () => {
    const nch = file.transistors!.map((t) => (t.name === 'M1' ? { ...t, device: 'nch' } : t));
    const res = calculated({ ...file, transistors: nch });
    expect(said(res)).toMatchInlineSnapshot(`
      [
        "undetermined",
        "The verdict is undetermined, because no table of nch is loaded, and transistor M1 is sized on it. Load a table of nch.",
        "Not calculated, because transistor M1 has no table.",
      ]
    `);
  });
});

describe('drain effects ignored in a transistor of a file', () => {
  const name = 'no-channel-length-modulation' as const;
  const { transistors, ...rest } = ota();
  /** What the result says of the simplified circuit. */
  const said = (vds?: number, declared = calculatedWith(vds).declared) =>
    simplifiedText({ ...calculatedWith(vds), declared }).lines;
  const calculatedWith = (vds?: number) =>
    calculated({
      ...rest,
      transistors: transistors!.map((t) =>
        t.name === 'M5' ? { ...t, simplifications: [vds === undefined ? name : { name, vds }] } : t,
      ),
    }).simplified!;

  it('names the transistor, and the voltage that its drain is held at', () => {
    expect(said()).toContain(
      'On the simplified circuit, M5 has its drain at its own gate voltage.',
    );
    expect(said(0.4)).toContain(
      'On the simplified circuit, M5 has its drain 0.4\u00a0V from its source.',
    );
    // A p-channel transistor has its drain below its source.
    expect(said(0.4, [{ name, vds: -0.4, at: ['M4'], isTransistor: true }])).toContain(
      'On the simplified circuit, M4 has its drain 0.4\u00a0V from its source.',
    );
  });

  it('leaves out what the rows of a view say', () => {
    expect(said()[0]).toBe(
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
    );
    expect(simplifiedText(calculatedWith(), { rows: true }).lines).toEqual([
      'On the simplified circuit, the engine searched V(tail) and V(out) in turn.',
      'A diode-connected transistor is the same on both circuits.',
      'These values are not the design, which is solved on the full circuit.',
      'The full circuit meets its equations at these values too.',
    ]);
  });
});
