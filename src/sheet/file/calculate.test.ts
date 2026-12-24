// The calculation of a sheet file. Each sheet of the library gives the numbers that it gives in the
// earlier format, though the file states no search. A sheet with a statement too few or too many names it
// first, and has a number only for what does not depend on it.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../../corners';
import type { DeviceTable } from '../../types';
import { countStatements } from '../count';
import { lineText, verdictReason, verdictText } from '../describe';
import { evaluateLines } from '../eval';
import { runSheet } from '../index';
import { ldo } from '../ldo.fixtures';
import { libraryEntries, REFS, table } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { DEFAULT_SETTINGS } from '../settings';
import { isImposed, verdictOf } from '../states';
import { searchSets, treeOf } from '../structure';
import type { SheetBlockReport, SheetDoc, SheetResult, SizingReport } from '../types';
import { convertSheet } from './convert';
import type { FileSheet, FileSized, FileTransistor } from './form';
import { readSheet } from './read';

/** Searches that end close enough to their roots to compare two ways to write one circuit. */
const settings = {
  ...DEFAULT_SETTINGS,
  solveTolRel: 1e-12,
  solveEvaluations: 1e5,
  solveSweeps: 40,
};

const calculated = (file: FileSheet, t: DeviceTable = table): SheetResult =>
  evaluateLines(readSheet(file).lines!, t, undefined, { settings, rangePoint: 'none' });

/** What the author of a converted sheet still has to write. The earlier format does not say which voltage
 *  a supply has that only one current reads, and it types both outputs of a differential stage, though the
 *  circuit gives only their mean. */
const BY_HAND: Readonly<Record<string, (file: FileSheet) => FileSheet>> = {
  ...Object.fromEntries(
    ['pmos-bias-diode', 'pmos-bias-reference', 'pmos-cascode-bias'].map((name) => [
      `mirrors-bias/${name}`,
      (file: FileSheet): FileSheet => ({ ...file, imposed: { vdd: 'VDD', ...file.imposed } }),
    ]),
  ),
  ...Object.fromEntries(
    [
      'applications/gm-c-filter-pole',
      'multistage/fd-telescopic-ota',
      'multistage/fd-two-stage-ota',
    ].map((path) => [
      path,
      (file: FileSheet): FileSheet => ({
        ...file,
        required: { '(V(outp) + V(outn))/2': Object.values(file.required!)[0] },
      }),
    ]),
  ),
};

const converted = (path: string, doc: SheetDoc): FileSheet => {
  const file = convertSheet(doc, { library: REFS, path }).file!;
  return BY_HAND[path]?.(file) ?? file;
};

/** The size and the bias of each transistor by its path. The transistor of a small sheet has no name in
 *  the earlier format. */
function sizesOf(res: SheetResult): Map<string, SizingReport> {
  const out = new Map<string, SizingReport>();
  const visit = (at: Pick<SheetBlockReport, 'sizing' | 'blocks'>, path: string): void => {
    if (at.sizing) out.set(path, at.sizing);
    for (const b of at.blocks ?? []) visit(b, path ? `${path}.${b.name}` : b.name);
  };
  visit(res, '');
  return out;
}

const apart = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

/** A transistor on its nodes, given in the order drain, gate, source and body. */
function wired(name: string, type: 'n' | 'p', nodes: string) {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b };
}

describe('a circuit of the earlier format, as a file', () => {
  for (const { path, doc } of [...libraryEntries(), { path: 'an LDO', doc: ldo }])
    it(`has the numbers of ${path}`, () => {
      const old = runSheet(doc, table, undefined, REFS, { settings });
      const res = calculated(converted(path, doc));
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

/** A five-transistor OTA with the choices of its designer: a length and a gm/ID for the pair, the mirror
 *  and the tail, and the tail current. Nothing in it says how its node voltages are found. */
const ota = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'five-transistor OTA',
    params: [{ name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' }],
    ports: ['vdd', 'inp', 'inn', 'vb'],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
    equations: [],
    checks: [],
    ...over,
  }) as FileSheet;

/** The transistors without the gm/ID of M3: a required output voltage then gives its gate voltage. */
const withoutMirrorBias = (file: FileSheet): FileTransistor[] =>
  file.transistors!.map((t) => {
    const { gm_id: _, ...rest } = t as FileSized;
    return t.name === 'M3' ? rest : t;
  }) as FileTransistor[];

describe('the searches of a circuit', () => {
  it.each(libraryEntries().map(({ path, doc }) => [path, doc] as const))(
    'find each voltage by itself in %s',
    (path, doc) => {
      const { graph } = treeOf(readSheet(converted(path, doc)).lines!);
      expect(searchSets(graph).filter((set) => set.length > 1)).toEqual([]);
    },
  );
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

describe('the statement that sizes a transistor', () => {
  it.each([
    ['otas/five-transistor-ota', 'in', 'gm'],
    ['otas/five-transistor-ota', 'ldr', 'W'],
    ['otas/five-transistor-ota', 'in', 'W'],
    ['otas/differential-pair-tail', 'in', 'W'],
    ['otas/degenerated-differential-pair', 'in', 'gm'],
    ['otas/current-mirror-ota', 'in', 'W'],
    ['otas/current-mirror-ota', 'nmir', 'gm'],
    ['multistage/two-stage-miller-ota', 's2', 'gm'],
    ['otas/telescopic-cascode-ota', 'in', 'W'],
    ['otas/gain-boosted-cascode-ota', 'casc_p', 'W'],
    ['otas/gain-boosted-cascode-ota', 'in', 'gm'],
    ['mirrors-bias/nmos-bias-reference', 'ref', 'gm'],
    ['mirrors-bias/nmos-cascode-bias', 'casc', 'gm'],
    ['mirrors-bias/degenerated-current-mirror', 'ref', 'gm'],
    ['mirrors-bias/beta-multiplier-bias', 'm1', 'gm'],
  ])('of %s can be another one: %s states its %s in place of its gm/ID', (path, name, quantity) => {
    const { doc } = libraryEntries().find((e) => e.path === path)!;
    const file = converted(path, doc);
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
    const { lines } = readSheet(ota({ params: [], ...telescopic }));
    // A value that a script gives to a node voltage takes the node off its balance.
    const { items } = evaluateLines(lines!, table, undefined, {
      settings,
      rangePoint: 'none',
      imposed: { 'V(d)': 1.5 },
    });
    const solution = items!.filter((i) => !isImposed(i));
    expect(solution.filter((i) => i.status === 'failed' && i.cause.kind === 'fails')).not.toEqual(
      [],
    );
    const verdict = verdictOf(solution);
    expect(verdict.verdict).toBe('undetermined');
    expect(verdictReason(verdict, items).map(lineText)).toEqual([
      'The currents of transistor M6 and transistor M8 do not balance at node d, so these values are ' +
        'not a solution of the circuit.',
    ]);
    expect(verdictText(verdict).map(lineText)).toEqual([
      'The verdict is undetermined, because the currents at node d do not balance.',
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

  it('is what a requirement keeps, with the statement that then has to go', () => {
    const file = ota({ required: { 'V(out)': 'V(vdd)/2' } });
    const res = calculated({ ...file, transistors: withoutMirrorBias(file) });
    expect(res.values['V(out)']).toBeCloseTo(0.9, 9);
    // The mirror takes the gate drive that puts the output there.
    expect(1.8 - res.values['V(x)']).toBeCloseTo(0.9, 6);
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

  it('keeps the stated current of a transistor whose bias is left to set', () => {
    const file = changed('M5', 'gm_id');
    expect(said(file)).toEqual([
      'undetermined',
      'No statement gives V(vb), and the tool does not pick a value from the requirements yet. ' +
        'Give it a value, or a statement that sets it.',
    ]);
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
      (path): [string, FileSheet] => [
        path,
        converted(path, libraryEntries().find((e) => e.path === path)!.doc),
      ],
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
    }
  });
});

describe('a sized design of a sheet file at another condition', () => {
  const condition = (corner: string, share: number): DeviceTable => ({
    ...table,
    id: { device: 'dev', condition: { corner, temp: 27 } },
    grid: {
      ...table.grid,
      quantities: new Map(
        [...table.grid.quantities].map(([name, column]) => [
          name,
          ['id', 'gm', 'gds', 'gmb'].includes(name) ? column.map((x) => share * x) : column,
        ]),
      ),
    },
  });
  // The second one has less current at each voltage.
  const [device] = groupDevices([condition('tt', 1), condition('ss', 0.8)]);
  const at = (sheet: SheetDoc | LinedSheet): SheetResult => {
    const [tt, ss] = device.keys;
    const runs = runConditions(sheet, device, [ss], () => device, REFS, tt, { settings });
    return runs.find((r) => r.key === ss)!.result!;
  };

  it.each([
    'mirrors-bias/cascode-current-mirror',
    'otas/degenerated-differential-pair',
    'stages/cs-amp-resistive-load',
  ])('keeps each width and gives the numbers of the earlier format: %s', (path) => {
    const { doc } = libraryEntries().find((e) => e.path === path)!;
    const [old, res] = [at(doc), at(readSheet(converted(path, doc)).lines!)];
    expect(res.verdict?.verdict).toBe(old.verdict?.verdict);
    // The gm/ID that a sheet types is a choice in the file, and not the gm/ID of its transistor there.
    for (const c of old.checks.filter((x) => !['region', 'feasible-inversion'].includes(x.id!)))
      expect(res.checks.find((x) => x.id === c.id)!.lhsValue / c.lhsValue).toBeCloseTo(1, 8);
  });

  it('says that nothing keeps a required voltage there yet', () => {
    const file = ota({ required: { 'V(out)': 0.9 } });
    const res = at(readSheet({ ...file, transistors: withoutMirrorBias(file) }).lines!);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error')[0].message).toBe(
      'The sheet requires V(out), and the tool does not calculate yet what keeps it there at ' +
        'another condition. Use the result at the design point.',
    );
  });
});
