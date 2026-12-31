// A design, the file that holds the numbers for one sheet: how the reader puts it into its sheet, and what
// it says where the two don't fit.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { lineText, placeLine, standardProblems } from '../describe';
import { evaluateSheet } from '../eval';
import { LIBRARY, table, wholeFile } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { treeOf } from '../structure';
import { addressOf, isObject, nameAt, type SheetResult } from '../types';
import { apart, ota, settings, sizesOf, wired } from './circuits.fixtures';
import { wordsOf } from './address';
import type { FileDesign, FileSheet, FileSized, FileTransistor } from './form';
import { numberAt } from './number';
import { lineReader } from './reads';
import { readProject, readSheet, type FileFinding } from './read';
import { split } from './split';

const run = (lines: LinedSheet | undefined): SheetResult =>
  evaluateSheet(lines!, table, undefined, { settings, rangePoint: 'none' });
/** The numbers of a design for a sheet. */
const design = (
  values: FileDesign['values'] = {},
  over: Partial<Record<keyof FileDesign, unknown>> = {},
): FileDesign =>
  ({ formatVersion: 3, title: 'a design', sheet: 'a sheet', values, ...over }) as FileDesign;

/** What the reader says: the way to the place in the sheet or in the design, and the message. */
const said = (findings: readonly FileFinding[]): string[] =>
  findings.map(
    ({ path, message, inDesign, severity }) =>
      `${severity} in the ${inDesign ? 'design' : 'sheet'} at ${path.join('/')}: ${message}`,
  );
/** The lines of a sheet with a design that hold no mistake. */
function linesOf(sheet: FileSheet, numbers: FileDesign): LinedSheet {
  const { lines, findings, notYet, notInFile } = readSheet(sheet, numbers);
  expect([said(findings), notYet, notInFile]).toEqual([[], [], []]);
  return lines!;
}
/** What is left to set, in the words of the screen. */
const leftIn = (lines: LinedSheet): string[] =>
  countStatements(lines).left.map(({ at }) => lineText(placeLine(at)));
/** The W, L and bias of each transistor of a result, by its path. */
function sizeOf(res: SheetResult): Record<string, number> {
  const sizes = [...sizesOf(res)].flatMap(([path, at]) => {
    if (!at.ok) throw new Error(`${path} has no size`);
    const { L, W, id, vgs, vds, vsb } = at;
    return Object.entries({ L, W, id, vgs, vds, vsb }).map(([q, x]) => [`${path}.${q}`, x]);
  });
  return Object.fromEntries(sizes) as Record<string, number>;
}
/** Expects that two results have the same size and bias for each transistor. */
function expectSame(res: SheetResult, other: SheetResult): void {
  const [one, two] = [res, other].map(sizeOf);
  expect(Object.keys(one)).toEqual(Object.keys(two));
  for (const [name, x] of Object.entries(one)) expect(apart(x, two[name]), name).toBeLessThan(1e-9);
}

const rows = { equations: [{ name: 'Av', expr: 'M1.gm/(M2.gds + M4.gds)', unit: 'V/V' }] };
const checks = [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: 20 }];
/** The five-transistor OTA with its numbers, and its two parts. */
const whole = ota({ ...rows, checks });
const { sheet, design: numbers } = split(whole);
const { values, requirements } = numbers;
/** The OTA with other entries in its sheet and in its design. */
const readOta = (more: FileDesign['values'], over: object = {}, inSheet: Partial<FileSheet> = {}) =>
  readSheet({ ...sheet, ...inSheet }, design({ ...values, ...more }, { requirements, ...over }));

/** A diode-connected transistor with its current source, without a number. A sheet can use it as a block. */
const cell: FileSheet = {
  ...{ formatVersion: 3, title: 'cell', ports: ['d', 'vdd'] },
  params: [{ name: 'I_ref', owner: 'spec', unit: 'A' }],
  transistors: [
    wired('M1', 'n', 'd d gnd gnd') as FileTransistor,
    { ...wired('M2', 'n', 'd d gnd gnd'), placed: 'M1' } as FileTransistor,
  ],
  elements: [{ name: 'Iin', kind: 'I', between: ['vdd', 'd'], value: 'I_ref' }],
  checks: [{ id: 'sat', kind: 'critical', lhs: 'M1.vds - M1.vdsat', op: '>=' }],
  provides: ['M1.W', 'M1.vgs'],
};
const inner = { name: 'cell', sheet: cell };
/** A sheet with a cell at each of the places `a` and `b`. */
const cells = (b: object = {}, over: Partial<FileSheet> = {}): FileSheet => ({
  ...{ formatVersion: 3, title: 'two cells', imposed: { vdd: null } },
  blocks: ['a', 'b'].map((name) => ({
    ...{ name, ref: 'cell', ports: { d: `d_${name}`, vdd: 'vdd' } },
    ...(name === 'b' ? b : {}),
  })),
  sheets: [inner],
  ...over,
});
const atA = { 'a.I_ref': 1e-5, 'a.M1.L': 1e-6, 'a.M1.gm_id': 10 };
const atB = { 'b.I_ref': 2e-5, 'b.M1.L': 5e-7, 'b.M1.gm_id': 14 };
const inCells = { 'V(vdd)': 1.8, ...atA, ...atB };
const limits = { 'a.sat': 0.05, 'b.sat': 0.1 };

/** The cell with numbers in it, as a sheet of its own. */
const alone = (I_ref: number, L: number, gm_id: number): FileSheet => ({
  ...cell,
  ports: [],
  imposed: { vdd: 1.8 },
  params: [{ name: 'I_ref', owner: 'spec', value: I_ref, unit: 'A' }],
  transistors: [{ ...(cell.transistors![0] as FileSized), L, gm_id }, cell.transistors![1]],
  checks: [],
});

describe('the address of a number', () => {
  it.each([
    ...['I_tail', 'M1.gm_id', 'V(out)', 'CL.value', 'bias.ref.L', 'a.b.V(x1)', 'Wf'],
    ...['input-sat-margin:limit', 'a.noise at 1 kHz:limit', '_x_.y_', 'a_.b'],
  ])('%s gives one name, which gives it back', (address) => {
    const name = nameAt(address);
    expect(name).toMatch(/^__\w+$/);
    expect(addressOf(name)).toBe(address);
  });

  it('is the name of no value that a sheet can have', () => {
    const params = [{ name: nameAt('M1.L'), owner: 'choice' as const, value: 1 }];
    const { findings } = readSheet({ formatVersion: 3, title: 'a', params });
    expect(findings).toHaveLength(1);
    expect(addressOf('I_tail')).toBe('I_tail');
    expect(addressOf('M1__gm_id')).toBe('M1__gm_id');
  });
});

describe('a sheet with its design', () => {
  it('has the plan of another design of its sheet that differs in numbers alone', () => {
    const [first, second] = [5e-7, 6e-7].map((L) => readOta({ 'M1.L': L }).lines!);
    expect(second.params).not.toEqual(first.params);
    expect(treeOf(second).graph).toBe(treeOf(first).graph);
  });

  it('gives the numbers of a sheet that has them in it', () => {
    expect(values).toEqual({
      ...{ I_tail: 2e-5, 'V(vdd)': 1.8, 'V(inp)': 0.9, 'V(inn)': 0.9 },
      ...{ 'M1.L': 5e-7, 'M1.gm_id': 15, 'M2.L': 5e-7, 'M3.L': 1e-6, 'M3.gm_id': 10 },
      ...{ 'M4.L': 1e-6, 'M5.L': 1e-6, 'M5.gm_id': 12 },
    });
    expect(requirements).toEqual({ gain: 20 });
    const [one, two] = [run(readSheet(whole).lines), run(linesOf(sheet, numbers))];
    expectSame(two, one);
    expect(two.verdict!.verdict).toBe('compliant');
    expect(two.checks[0].rhsValue).toBe(20);
    expect(apart(two.values.Av, one.values.Av)).toBeLessThan(1e-9);
  });

  it('gives the same numbers for each order in the design', () => {
    const other = Object.fromEntries(Object.entries(values!).reverse());
    expect(other).not.toBe(values);
    expect(linesOf(sheet, { ...numbers, values: other })).toEqual(linesOf(sheet, numbers));
  });

  it('is calculated in the names of the sheet, with the address of each other number', () => {
    const { params } = linesOf(sheet, numbers);
    expect(params.map((p) => addressOf(p.name)).sort()).toEqual(
      [...Object.keys(values!), 'gain:limit'].sort(),
    );
    expect(sheet.params).toEqual([{ name: 'I_tail', owner: 'choice', unit: 'A' }]);
  });

  it('lets an equation read a component by its name, also in the sheet of a block', () => {
    const part = (name: string, kind: string, over = {}) => ({
      ...{ name, kind, between: ['x', 'gnd'] },
      ...over,
    });
    const filter = {
      ...{ formatVersion: 3, title: 'filter', ports: ['x'], provides: ['R1'] },
      elements: [part('R1', 'R')],
    } as unknown as FileSheet;
    const outer = {
      ...{ formatVersion: 3, title: 'load', imposed: { x: null } },
      elements: [part('CL', 'C', { testbench: true }), part('C2', 'C', { value: '2*CL' })],
      blocks: [{ name: 'f', ref: 'filter', ports: { x: 'x' } }],
      equations: [{ name: 'tau', expr: 'f.R1*(CL + C2)' }],
      sheets: [{ name: 'filter', sheet: filter }],
    } as unknown as FileSheet;
    const lines = linesOf(outer, design({ 'V(x)': 1, 'CL.value': 1e-12, 'f.R1.value': 1e3 }));
    expect(run(lines).values.tau / 3e-9).toBeCloseTo(1, 12);
    const reader = lineReader(outer, lines);
    expect([reader.missing, reader.unitOf('tau')]).toEqual([[], 's']);
    expect(reader.mistakeIn('f1 = 1/(R*CL)', 'equation')).toBeUndefined();
    expect(reader.mistakeIn('CL >= 1 pF', 'requirement')).toBeUndefined();
  });

  it('holds one node at the voltage of another one, or at a part of it', () => {
    const { 'V(inn)': _, ...others } = values!;
    const over = { min: 0.8, max: 1 };
    const at = (inn: string) => {
      const imposed = { ...sheet.imposed, inn };
      const V_in = { value: 0.9, operatingRange: over };
      return linesOf({ ...sheet, imposed }, { ...numbers, values: { ...others, 'V(inp)': V_in } });
    };
    const inputs = (inn: string) => {
      const { nodes, rangeEnds } = evaluateSheet(at(inn), table, undefined, { settings });
      return [nodes, ...rangeEnds!.map((e) => e.nodes)].map((n) =>
        ['inp', 'inn'].map((node) => n?.levels[node]?.level),
      );
    };
    // It follows the other one to both ends of the operating range.
    expect(inputs('V(inp)')).toEqual([0.9, 0.8, 1].map((v) => [v, v]));
    expect(inputs('V(vdd)/2 - 5m')[0]).toEqual([0.9, 0.895]);
    // A node that takes its own voltage has none.
    expect(at('V(inn)').levels!.inn).toBe('V(inn)');
  });

  it('can type what the tool finds, with a range, an operating range and a note', () => {
    const { lines } = readOta({
      'M1.gm_id': { value: 'find', range: { min: 5, max: 20 }, note: 'any' },
      'M1.gm': 1.5e-4,
      'V(inn)': { value: 0.9, operatingRange: { min: 0.8 }, held: true },
    });
    const res = run(lines);
    expect(res.values.M1__gm / 1.5e-4).toBeCloseTo(1, 6);
    expect(res.values.M1__gm_id).toBeCloseTo(15, 3);
    expect(lines!.operatingAxes).toMatchObject([{ param: nameAt('V(inn)'), lo: '0.8', hi: '0.9' }]);
  });

  it('gives each requirement its limit and its kind, or takes it out with its target', () => {
    const target = {
      params: [...sheet.params!, { name: 'Av_min', owner: 'spec' as const }],
      checks: [{ ...sheet.checks![0], rhs: 'Av_min' }],
    };
    const lined = (gain: unknown) => readOta({}, { requirements: { gain } }, target).lines!;
    expect(leftIn(lined('critical'))).toEqual(['Av_min']);
    expect(lined('advisory').checks).toMatchObject([{ id: 'gain', kind: 'advisory' }]);
    const none = lined('none');
    expect([none.checks, leftIn(none), run(none).verdict!.verdict]).toEqual([[], [], 'compliant']);
    expect(run(readOta({}, { requirements: { gain: 1e4 } }).lines).verdict!.verdict).not.toBe(
      'compliant',
    );
  });

  describe('with a requirement that is an equality', () => {
    const equal = (over: object = {}): Partial<FileSheet> => ({
      checks: [{ ...sheet.checks![0], op: '==', ...over }],
    });
    /** What a design with `gain` as its requirement gives: its verdict, and the tolerance that counts. */
    const judged = (gain: unknown, over?: object) => {
      const { lines, findings } = readOta({}, { requirements: { gain } }, equal(over));
      const { checks, verdict } = run(lines);
      return { verdict: verdict!.verdict, tolPct: checks[0].tolPct, says: said(findings) };
    };
    const reached = run(readOta({}, { requirements: { gain: 1 } }, equal()).lines).checks[0]
      .lhsValue!;

    it('judges it with the tolerance of the design, else that of the sheet, else 0.1 %', () => {
      const limit = reached / 1.02;
      const cases = [
        [{ limit, tolPct: 5 }, {}, 'compliant', 5],
        [limit, {}, 'non-compliant', 0.1],
        [limit, { tolPct: 5 }, 'compliant', 5],
        [{ limit, tolPct: 1 }, { tolPct: 5 }, 'non-compliant', 1],
        [{ limit, tolPct: 5 }, { tolPct: 1 }, 'compliant', 5],
        [{ limit: reached, tolPct: 0 }, { tolPct: 5 }, 'compliant', 0],
      ] as const;
      for (const [gain, over, verdict, tolPct] of cases)
        expect(judged(gain, over)).toEqual({ verdict, tolPct, says: [] });
      // A tolerance alone leaves the limit to set.
      const { lines, findings } = readOta({}, { requirements: { gain: { tolPct: 5 } } }, equal());
      expect([findings, leftIn(lines!)]).toEqual([[], ['limit of gain']]);
    });

    it('gives no outcome with a wrong tolerance, and says that only an equality has one', () => {
      const wrong = judged({ limit: reached, tolPct: -1 }, { tolPct: 5 });
      expect(wrong).toEqual({
        verdict: 'undetermined',
        tolPct: NaN,
        says: [
          'error in the design at requirements/gain/tolPct: tolPct of gain in requirements is -1. It takes a number of 0 or more.',
        ],
      });
      const { lines, findings } = readOta({}, { requirements: { gain: { limit: 20, tolPct: 5 } } });
      expect(said(findings)).toEqual([
        "warning in the design at requirements/gain/tolPct: gain compares with >=, and only == has a tolerance. The design's tolerance for it is not used.",
      ]);
      expect(run(lines).verdict!.verdict).toBe('compliant');
    });
  });

  it('has one finger width, one headroom and its simplifications for all transistors, or for one', () => {
    const [headroom, simplifications] = [{ min: 0.05, kind: 'advisory' }, ['ignore-drain-effects']];
    const inLines = { ...headroom, min: '0.05' };
    const inPlace = { ...whole, Wf: 5e-7, headroom, simplifications } as FileSheet;
    const parts = split(inPlace);
    expect(parts.design).toMatchObject({ Wf: 5e-7, headroom, simplifications });
    expect(Object.keys(parts.sheet)).toEqual(Object.keys(sheet));
    const [one, two] = [readSheet(inPlace).lines!, linesOf(parts.sheet, parts.design)];
    expect([two.headroom, two.simplifications]).toEqual([one.headroom, one.simplifications]);
    expectSame(run(two), run(one));

    const atOne = readOta(
      {},
      { headroom: { M1: headroom }, simplifications: { M3: simplifications } },
    );
    expect(atOne.findings).toEqual([]);
    const [M1, , M3] = atOne.lines!.transistors!;
    expect(M1).toMatchObject({ headroom: inLines });
    expect(M3.simplifications).toEqual(simplifications);
  });

  it('reads the table of each transistor from the design', () => {
    const { lines } = readOta({}, { tables: { M1: 'nfet_lvt', M2: 'nfet_lvt' } });
    expect(lines!.transistors!.map((t) => t.device)).toEqual([
      'nfet_lvt',
      'nfet_lvt',
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('keeps what the calculation does not read yet, with its place in the design', () => {
    const { notYet } = readOta({}, { sigmas: 3, goal: { min: 'M1.gm_id' } });
    expect(notYet.map(({ path, inDesign }) => [path.join('/'), inDesign])).toEqual([
      ['sigmas', true],
      ['goal', true],
    ]);
  });

  it('gives a wanted quantity of a transistor that has its size to the search for another value', () => {
    // Each gm/ID of a library sheet is left to find, and the design states the gm of its transistor.
    let found = 0;
    const missed: string[] = [];
    for (const path of LIBRARY.keys()) {
      const parts = split(wholeFile(path));
      const base = evaluateSheet(linesOf(parts.sheet, parts.design), table, undefined, {
        rangePoint: 'none',
      });
      for (const t of parts.sheet.transistors ?? []) {
        const { gm_id } = t as FileSized;
        const name = String(gm_id ?? `${t.name}.gm_id`);
        const at = parts.design.values?.[name];
        const held = typeof at === 'object' ? at.value : at;
        const gm = base.values[`${t.name}__gm`];
        if (typeof held !== 'number' || 'gm' in t) continue;
        const asked = {
          [name]: { value: 'find', range: { min: 3, max: 25 } },
          [`${t.name}.gm`]: gm,
        };
        const { lines } = readSheet(parts.sheet, {
          ...parts.design,
          values: { ...parts.design.values, ...asked } as FileDesign['values'],
        });
        const res = evaluateSheet(lines!, table, undefined, { rangePoint: 'none' });
        const now = res.values[gm_id === undefined ? nameAt(name) : name];
        if (Math.abs(now / held - 1) < 1e-2) found++;
        else missed.push(`${path} ${t.name}`);
      }
    }
    expect(missed).toEqual(['applications/gm-c-filter-pole in']);
    expect(found).toBe(72);
  });
});

describe('a design for a sheet with blocks', () => {
  const lined = (over: object = {}, inSheet: FileSheet = cells()): LinedSheet =>
    linesOf(inSheet, design(inCells, { requirements: limits, ...over }));

  /** The limit of each requirement in a block, by its address. */
  const limitsOf = ({ blocks = [] }: SheetResult) =>
    Object.fromEntries(
      blocks.flatMap((b) =>
        b.checks.filter((c) => c.id === 'sat').map((c) => [`${b.name}.${c.id}`, c.rhsValue]),
      ),
    );

  it('gives each place of a block its own numbers', () => {
    const res = run(lined());
    expect(res.verdict!.verdict).toBe('compliant');
    for (const [name, sheetAlone] of [
      ['a', alone(1e-5, 1e-6, 10)],
      ['b', alone(2e-5, 5e-7, 14)],
    ] as const) {
      const own = sizeOf(run(readSheet(sheetAlone).lines));
      const inBlock = sizeOf(res);
      for (const t of ['M1', 'M2'])
        for (const q of ['L', 'W', 'id', 'vgs', 'vds'])
          expect(apart(inBlock[`${name}.${t}.${q}`], own[`${t}.${q}`])).toBeLessThan(1e-9);
    }
    expect(limitsOf(res)).toEqual({ 'a.sat': 0.05, 'b.sat': 0.1 });
  });

  it('gives each number of a result by its name in the file', () => {
    const res = run(lined());
    const { W, vgs } = sizesOf(res).get('a.M1')!;
    const { values: inA = {} } = res.blocks!.find(({ name }) => name === 'a')!;
    const names = {
      'a.M1.W': W,
      // The transistor is a diode.
      'a.M1.vds': vgs,
      'a.M1.id': inA.M1__id,
      'V(vdd)': 1.8,
      'a.V(d)': res.values['V(d_a)'],
      'b.I_ref': 2e-5,
      'b.M1.gm_id': 14,
      'b.sat:limit': 0.1,
    };
    expect(Object.keys(names).map((name) => [name, numberAt(res, name)])).toEqual(
      Object.entries(names),
    );
    expect(numberAt(res, 'a.M3.W')).toBeUndefined();
  });

  it('gives each place of a block its own table, headroom and simplifications', () => {
    const [headroom, simplifications] = [{ min: 0.02, kind: 'advisory' }, ['ignore-drain-effects']];
    const { blocks } = lined({
      tables: { 'a.M1': 'nfet_lvt', 'b.M1': 'nfet_hvt' },
      headroom: { a: headroom, 'b.M1': headroom },
      simplifications: { b: simplifications, 'a.M1': simplifications },
    });
    const [a, b] = blocks!;
    const at = (block: typeof a) => {
      const { headroom: min, transistors } = block.doc!;
      return [min?.min, transistors!.map((t) => [t.device, t.headroom?.min])];
    };
    // The second placement has the table of the first one, and its own drain voltage.
    expect(at(a)).toEqual([
      '0.02',
      [
        ['nfet_lvt', undefined],
        ['nfet_lvt', undefined],
      ],
    ]);
    expect(at(b)).toEqual([
      undefined,
      [
        ['nfet_hvt', '0.02'],
        ['nfet_hvt', '0.02'],
      ],
    ]);
    expect([a.simplifications, b.simplifications]).toEqual([undefined, simplifications]);
    expect(a.doc!.transistors![0].simplifications).toEqual(simplifications);
  });

  it('reaches a block inside a block', () => {
    const mid: FileSheet = {
      ...{ formatVersion: 3, title: 'mid', ports: ['vdd'] },
      blocks: cells().blocks!.map((b) => ({ ...b, ports: { ...b.ports, vdd: 'vdd' } })),
      sheets: [inner],
    };
    const outer: FileSheet = {
      ...{ formatVersion: 3, title: 'outer', imposed: { vdd: null } },
      blocks: [{ name: 'x', ref: 'mid', ports: { vdd: 'vdd' } }],
      sheets: [{ name: 'mid', sheet: mid }],
    };
    const deeper = <T>(held: Record<string, T>) =>
      Object.fromEntries(Object.entries(held).map(([key, value]) => [`x.${key}`, value]));
    const res = run(
      linesOf(
        outer,
        design({ 'V(vdd)': 1.8, ...deeper({ ...atA, ...atB }) }, { requirements: deeper(limits) }),
      ),
    );
    expect(res.verdict!.verdict).toBe('compliant');
    const [deep, flat] = [res, run(lined())].map(sizeOf);
    for (const [name, x] of Object.entries(flat))
      expect(apart(deep[`x.${name}`], x), name).toBeLessThan(1e-9);
  });

  it('lets the sheet around a block tie what the block leaves open', () => {
    const tied = cells({ params: { 'M1.L': 'a.M1.L' } });
    const { 'b.M1.L': _, ...left } = inCells;
    const res = run(linesOf(tied, design(left, { requirements: limits })));
    expect(sizeOf(res)['b.M1.L']).toBe(1e-6);
    expect(said(readSheet(tied, design(inCells, { requirements: limits })).findings)).toEqual([
      'error in the design at values/b.M1.L: The sheet sets L of b.M1 by a.M1.L. ' +
        "The design's value for it is not used.",
    ]);
  });

  it('names the one number of a library sheet that is left out', () => {
    const missed = [...LIBRARY.keys()].flatMap((path) => {
      const { sheet: circuit, design: example } = split(wholeFile(path));
      const typed = Object.entries(example.values ?? {}).filter(([, v]) => {
        return typeof (isObject(v) ? v.value : v) === 'number';
      });
      return typed.flatMap(([address]) => {
        const { [address]: _, ...others } = example.values!;
        const left = leftIn(readSheet(circuit, { ...example, values: others }).lines!);
        // A switch gets its W from its on-resistance, so without one its W is left to set.
        const lacks = wordsOf(address.replace(/\.ro$/, '.W'));
        return left.includes(lacks) ? [] : [`${path}: ${address}`];
      });
    });
    // This transistor states its gm, which reads the value to find, so its line is not without a statement.
    expect(missed).toEqual(['applications/sc-settling-to-ota-spec: in.gm_id']);
  });

  it('names what is left to set by its place', () => {
    const { lines, findings } = readSheet(cells(), design({ 'a.M1.L': 1e-6 }));
    expect(findings).toEqual([]);
    expect(leftIn(lines!).sort()).toEqual([
      'I_ref of a',
      'I_ref of b',
      'L of b.M1',
      'V(vdd)',
      'gm/ID of a.M1',
      'gm/ID of b.M1',
      'limit of a.sat',
      'limit of b.sat',
    ]);
  });

  it('gives an equality in a block a tolerance at each place', () => {
    const sat = { ...cell.checks![0], op: '==' as const };
    const equal: FileSheet = { ...cell, checks: [sat] };
    const numbersOf = (tolPct: number) => ({
      requirements: { 'a.sat': { limit: 0.05, tolPct }, 'b.sat': 0.1 },
    });
    const at = (tolPct: number) =>
      run(
        linesOf(
          cells({}, { sheets: [{ name: 'cell', sheet: equal }] }),
          design(inCells, numbersOf(tolPct)),
        ),
      );
    const [strict, wide] = [at(1), at(1000)].map(({ blocks }) =>
      blocks!.map(({ checks: [of] }) => [of.id, of.tolPct, of.status]),
    );
    expect(strict).toEqual([
      ['sat', 1, 'fail'],
      ['sat', 0.1, 'fail'],
    ]);
    expect(wide).toEqual([
      ['sat', 1000, 'pass'],
      ['sat', 0.1, 'fail'],
    ]);
  });

  it('takes a requirement out of one place alone', () => {
    const res = run(lined({ requirements: { ...limits, 'a.sat': 'none' } }));
    expect(limitsOf(res)).toEqual({ 'b.sat': 0.1 });
    expect(res.verdict!.verdict).toBe('compliant');
  });
});

describe('what the reader says about a design that does not fit its sheet', () => {
  /** The findings of the OTA, and of the two cells, with more in the design. */
  const inOta = (more: FileDesign['values'], over: object = {}, inSheet = {}) =>
    said(readOta(more, over, inSheet).findings);
  const inBlocks = (more: FileDesign['values'], over: object = {}, b: object = {}) =>
    said(
      readSheet(cells(b), design({ ...inCells, ...more }, { requirements: limits, ...over }))
        .findings,
    );
  const notThere = (at: string, what: string, kind = 'value'): string =>
    `warning in the design at ${at}: The sheet has no ${what}. The design's ${kind} for it is not used.`;
  const tied = (at: string, says: string): string =>
    `error in the design at ${at}: ${says}. The design's value for it is not used.`;

  it('an address that the sheet does not have, which changes no number', () => {
    const none = { L_in: 1e-6, 'M9.L': 1e-6, 'M1.foo': 1, 'V(zz)': 1, 'gain:limit': 1 };
    expect(inOta(none).sort()).toEqual(
      ['L_in', 'M9.L', 'M1.foo', 'V(zz)', 'gain:limit']
        .map((a) => notThere(`values/${a}`, a))
        .sort(),
    );
    expectSame(run(readOta(none).lines), run(linesOf(sheet, numbers)));
    const inside = { 'a.L_in': 1, 'a.M9.L': 1, 'c.M1.L': 1 };
    expect(inBlocks(inside).sort()).toEqual(
      ['a.L_in', 'a.M9.L', 'c.M1.L'].map((a) => notThere(`values/${a}`, a)).sort(),
    );
  });

  it('a requirement or a transistor that the sheet does not have', () => {
    const headroom = { M9: { min: 0.1, kind: 'critical' } };
    const over = { requirements: { ...requirements, noise: 1 }, tables: { M8: 'nfet' }, headroom };
    expect(inOta({}, over).sort()).toEqual(
      [
        notThere('requirements/noise', 'requirement noise', 'entry'),
        notThere('tables/M8', 'transistor M8', 'entry'),
        notThere('headroom/M9', 'transistor M9', 'entry'),
      ].sort(),
    );
    const inside = { requirements: { ...limits, 'a.noise': 1 }, tables: { 'a.M8': 'nfet' } };
    expect(inBlocks({}, inside)).toEqual([
      notThere('requirements/a.noise', 'requirement a.noise', 'entry'),
      notThere('tables/a.M8', 'transistor a.M8', 'entry'),
    ]);
  });

  it('a number for what the sheet ties, calculates or lets the tool find', () => {
    expect(inOta({ 'M2.W': 1e-5, 'M5.id': 1e-5, 'V(vb)': 0.6 }).sort()).toEqual(
      [
        tied('values/M2.W', 'The sheet sets the width of M2 by M1.W'),
        tied('values/M5.id', 'The sheet sets the drain current of M5 by I_tail'),
        tied('values/V(vb)', 'The sheet lets the tool find V(vb)'),
      ].sort(),
    );
    const isZero = [{ id: 'sat', kind: 'critical', lhs: 'M5.vds - M5.vdsat', op: '>=', rhs: 0 }];
    expect(inOta({}, { requirements: { sat: 0.1 } }, { checks: isZero as never })).toEqual([
      tied('requirements/sat', 'The sheet sets the limit of sat by 0'),
    ]);
    expect(inBlocks({ 'a.Iin.value': 1e-5 })).toEqual([
      tied('values/a.Iin.value', 'The sheet of block a sets Iin by I_ref'),
    ]);
    const refused = readOta({ 'M2.W': 1e-5 });
    expect(run(refused.lines).verdict!.verdict).toBe('undetermined');
    expect(countStatements(refused.lines!).tooMany).toEqual([]);
  });

  it('a number for a second placement or for a port of a block', () => {
    const second = { ...sheet.transistors![4], name: 'M6', placed: 'M5' } as FileTransistor;
    for (const q of ['L', 'gm_id', 'id']) delete (second as never)[q];
    const inSheet = { transistors: [...sheet.transistors!, second] };
    expect(inOta({ 'M6.L': 1e-6 }, {}, inSheet)).toEqual([
      'error in the design at values/M6.L: M6 has the sizes of M5. Give it to M5.',
    ]);
    expect(inBlocks({ 'a.M2.L': 1e-6, 'a.V(d)': 0.5 })).toEqual([
      'error in the design at values/a.M2.L: In block a, M2 has the sizes of M1. Give it to M1.',
      'error in the design at values/a.V(d): In block a, V(d) is the voltage of a port, ' +
        'which the sheet around the block sets.',
    ]);
  });

  it('a range that does not fit, and a table for more than a transistor', () => {
    const range = { min: 1e-6, max: 1e-4 };
    expect(inOta({ I_tail: { value: 2e-5, operatingRange: range } })).toEqual([
      'error in the design at values/I_tail/operatingRange: I_tail is a choice. ' +
        'Give it a range in place of an operating range.',
    ]);
    const target = { params: [...sheet.params!, { name: 'Av_min', owner: 'spec' }] };
    expect(inOta({ Av_min: { value: 20, range } }, {}, target)).toEqual([
      'error in the design at values/Av_min/range: Av_min comes from outside. ' +
        'Give it an operating range in place of a range.',
    ]);
    expect(inOta({ Wf: 1e-6 })).toEqual([
      'error in the design at values/Wf: Write Wf as a key of the design, beside values.',
    ]);
    expect(inBlocks({}, { tables: { a: 'nfet' } })).toEqual([
      'error in the design at tables/a: Name the transistor that reads this table.',
    ]);
  });

  it('a value or a key that a design does not take', () => {
    const wrong = { 'M1.L': '1u', 'M3.L': { value: 1e-6, min: 2 } } as never;
    expect(inOta(wrong, { foo: 1 }).sort()).toEqual([
      'error in the design at foo: foo is not a key of a design.',
      'error in the design at values/M1.L: M1.L in values is 1u. It takes a number or find.',
      'error in the design at values/M3.L/min: min is not a key of M3.L in values.',
    ]);
    expect(said(readSheet(sheet, 5).findings)).toEqual([
      'error in the design at : The file is not a design. Load a design file.',
    ]);
  });

  it('a number in a sheet that has a design, whatever the design says', () => {
    const inPlace = ota({ Wf: 1e-6, checks: checks as never, required: { 'V(out)': 0.9 } });
    const { findings } = readSheet(inPlace, design());
    const move = 'and this sheet has a design. Move it to the design.';
    expect(said(findings)).toEqual([
      `error in the sheet at params/0/value: I_tail is a number, ${move}`,
      ...(
        [
          ...[
            ['0/L', 'L of M1'],
            ['0/gm_id', 'gm/ID of M1'],
            ['1/L', 'L of M2'],
          ],
          ...[
            ['2/L', 'L of M3'],
            ['2/gm_id', 'gm/ID of M3'],
            ['3/L', 'L of M4'],
          ],
          ...[
            ['4/L', 'L of M5'],
            ['4/gm_id', 'gm/ID of M5'],
          ],
        ] as const
      ).map(
        ([at, what]) => `error in the sheet at transistors/${at}: ${what} is a number, ${move}`,
      ),
      `error in the sheet at checks/0/rhs: The limit of gain is a number, ${move}`,
      ...['vdd', 'inp', 'inn'].map(
        (n) => `error in the sheet at imposed/${n}: V(${n}) is a number, ${move}`,
      ),
      `error in the sheet at required/V(out): V(out) is a number, ${move}`,
      `error in the sheet at Wf: The finger width is in the sheet, ${move}`,
    ]);
    const { lines } = readSheet(inPlace, design());
    expect(run(lines).verdict!.verdict).toBe('undetermined');

    const inCopy = { ...cell, params: [{ ...cell.params![0], value: 1e-5 }] } as FileSheet;
    const twice = { ...cells(), sheets: [{ name: 'cell', sheet: inCopy }] };
    expect(said(readSheet(twice, design(inCells, { requirements: limits })).findings)).toEqual([
      `error in the sheet at sheets/0/sheet/params/0/value: I_ref is a number, ${move}`,
    ]);
  });

  it('writes each of its sentences for the screen', () => {
    const all = [
      readOta(
        { 'M2.W': 1, 'V(vb)': 1, L_in: 1, I_tail: { value: 1, operatingRange: { min: 0 } }, Wf: 1 },
        { requirements: { a: 1 }, tables: { M9: 'x' }, headroom: { min: 'V1', kind: 'critical' } },
      ),
      readSheet(
        cells(),
        design({ 'a.M2.L': 1, 'a.V(d)': 1, 'a.Iin.value': 1 }, { tables: { a: 'x' } }),
      ),
      readSheet(ota({ checks: checks as never }), design()),
      readSheet(sheet, 5),
    ].flatMap(({ findings }) => findings);
    expect(all.length).toBeGreaterThan(20);
    for (const { message } of all) expect(standardProblems(message), message).toEqual([]);
  });
});

describe('a project', () => {
  const project = { formatVersion: 3, sheets: [{ name: 'ota', sheet }] };
  const first = { ...numbers, sheet: 'ota' };

  it('reads each design with its sheet', () => {
    const second = { ...first, title: 'less current', values: { ...values, I_tail: 1e-5 } };
    const { designs, findings } = readProject({ ...project, designs: [first, second] });
    expect([findings, designs.map((d) => d.findings)]).toEqual([[], [[], []]]);
    const [one, two] = designs.map((d) => run(d.lines));
    expect([one.values.I_tail, two.values.I_tail]).toEqual([2e-5, 1e-5]);
    expectSame(one, run(linesOf(sheet, numbers)));
  });

  it('names a design whose sheet is not in the file, and a sheet that is there twice', () => {
    const { designs } = readProject({ ...project, designs: [{ ...first, sheet: 'other' }, first] });
    expect(designs.map((d) => said(d.findings))).toEqual([
      ['error in the design at sheet: The file has no sheet other for this design.'],
      [],
    ]);
    const { findings } = readProject({
      ...{ ...project, sheets: [project.sheets[0], project.sheets[0]], designs: [first] },
      other: 1,
    });
    expect(findings.map((f) => f.message)).toEqual([
      'other is not a key of a project.',
      'Sheet ota is there twice. Keep one of the two.',
    ]);
    expect(readProject(5).findings.map((f) => f.message)).toEqual([
      'The file is not a project. Load a project file.',
    ]);
  });
});
