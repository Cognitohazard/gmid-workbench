import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../../demo';
import { generateEkvDevice } from '../../demo/ekv';
import { groupDevices, runConditions } from '../../corners';
import { gateArea } from '../../find';
import type { DeviceTable } from '../../types';
import { countStatements } from '../count';
import { describe as textOf, lineText, notSupportedLine, verdictText } from '../describe';
import { evaluateLines } from '../eval';
import { sizedNetlist, spiceText } from '../spice';
import type { SheetBlockReport, SheetResult } from '../types';
import { linesOnTables } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

// The numbers of a sheet file on the synthetic device, for blocks and transistors that stand in the
// circuit more than once, blocks that use another device, and parts that are not supported.

const AXES = {
  vds: { min: 0, max: 1.8, step: 0.1 },
  vgs: { min: 0, max: 1.8, step: 0.02 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
};
const nmos = generateDemoDevice(AXES);
const TABLES: Record<string, DeviceTable> = {
  nch: nmos,
  // An NMOS with a low threshold.
  lvt: generateEkvDevice({ vtShift: -0.15 }),
  pch: signedMirrorDemo(nmos),
};

const fileOf = (data: object) =>
  ({ formatVersion: 3, title: 't', ports: [], ...data }) as FileSheet;
const linesOf = (data: object) => {
  const { lines, findings, notYet } = readSheet(fileOf(data));
  expect([...findings, ...notYet]).toEqual([]);
  return lines!;
};
/** The numbers of a sheet, where a design can name the table of some transistors. */
const calculated = (data: object, tables?: Record<string, string>): SheetResult => {
  const lines = tables ? linesOnTables(fileOf(data), tables) : linesOf(data);
  return evaluateLines(lines, undefined, (name) => TABLES[name]);
};
const verdictOf = (r: SheetResult): string[] => verdictText(r.verdict!).map(lineText);

/** The report of a transistor, by its path. */
function sizeOf(r: SheetResult, path: string) {
  const at = path
    .split('.')
    .reduce<SheetResult | SheetBlockReport | undefined>(
      (sheet, name) => sheet?.blocks?.find((b) => b.name === name),
      r,
    );
  const { ok, W = NaN, L = NaN, id = NaN, vgs = NaN } = at?.sizing ?? {};
  return { ok, W, L, id, vgs };
}
/** Expects a transistor to be as another one, in the same result or in another one. */
function expectSame([r, path]: [SheetResult, string], [other, as]: [SheetResult, string]): void {
  const [x, y] = [sizeOf(r, path), sizeOf(other, as)];
  expect(x.ok, path).toBe(true);
  for (const q of ['W', 'L', 'id', 'vgs'] as const)
    expect(x[q] / y[q], `${q} of ${path}`).toBeCloseTo(1, 4);
}
/** What each item of a result says that has no number, by its path and its name. */
const withoutNumber = (r: SheetResult): Record<string, string> =>
  Object.fromEntries(
    r.items!.flatMap((i) =>
      i.status === 'withheld' ? [[[...i.path, i.name].join('.'), textOf(i).lines.join(' ')]] : [],
    ),
  );

const NMOS = { type: 'n', device: 'nch', s: 'gnd', b: 'gnd' };
const PMOS = { type: 'p', device: 'pch', s: 'vdd', b: 'vdd' };
const sheet = (name: string, data: object): object => ({
  name,
  sheet: { formatVersion: 3, title: name, ...data },
});

describe('the device of a transistor', () => {
  const stage = sheet('stage', {
    ports: ['i', 'o'],
    transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'i', L: 1e-6, W: 1e-5 }],
  });
  const placed = {
    ports: ['in', 'out'],
    imposed: { in: 0.6, out: 0.9 },
    transistors: [{ name: 'M2', ...NMOS, device: 'lvt', d: 'out', g: 'in', L: 1e-6, W: 1e-5 }],
    blocks: [{ name: 'a', ref: 'stage', ports: { i: 'in', o: 'out' } }],
    sheets: [stage],
  };

  it('is the one that the design names, or else its own', () => {
    const [named, own] = [calculated(placed, { 'a.M1': 'lvt' }), calculated(placed)];
    expectSame([named, 'a.M1'], [named, 'M2']);
    expect(sizeOf(own, 'a.M1').id).toBeLessThan(0.5 * sizeOf(own, 'M2').id);
  });

  it('is named with the transistor where no table of it is loaded', () => {
    const r = calculated(placed, { 'a.M1': 'other' });
    expect(verdictOf(r)).toEqual([
      'The verdict is undetermined, because no table of other is loaded, and transistor a.M1 is ' +
        'sized on it. Load a table of other.',
    ]);
    expect(sizeOf(r, 'M2').ok).toBe(true);
  });

  it('is of the channel type that the transistor states', () => {
    const r = calculated(placed, { 'a.M1': 'pch', M2: 'pch' });
    expect(verdictOf(r)).toEqual([
      'The verdict is undetermined, because the table of pch is of the other channel type, and ' +
        'transistors a.M1 and M2 are sized on it. Give them a device of their own channel type.',
    ]);
  });
});

describe('a second placement', () => {
  it('of a transistor has the size of the first one, and a current of its own', () => {
    const mirror = (second: object) =>
      calculated({
        imposed: { vdd: 1.8, out: 1.5 },
        transistors: [
          { name: 'M1', ...NMOS, d: 'ref', g: 'ref', L: 5e-7, gm_id: 10 },
          { name: 'M2', type: 'n', d: 'out', g: 'ref', s: 'gnd', b: 'gnd', ...second },
        ],
        elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'ref'], value: 2e-5 }],
        equations: [{ name: 'error', expr: 'M2.id/M1.id - 1' }],
      });
    const r = mirror({ placed: 'M1' });
    expect(r.verdict?.verdict).toBe('feasible');
    // The channel of M2 is modulated by 1.5 V, and the one of M1 by its gate voltage.
    expect(r.values.error).toBeGreaterThan(0.02);
    expect(sizeOf(r, 'M2').W).toBe(sizeOf(r, 'M1').W);
    const apart = mirror({ device: 'nch', L: 'M1.L', W: 'M1.W' });
    expectSame([r, 'M2'], [apart, 'M2']);
  });

  it('of a block has voltages and currents of its own', () => {
    const stage = {
      ports: ['i', 'o', 'vdd'],
      transistors: [
        { name: 'M1', ...NMOS, d: 'o', g: 'i', L: 5e-7, id: 3e-5 },
        { name: 'M2', ...NMOS, d: 'vdd', g: 'i', L: 1e-6, W: '2*M1.W' },
      ],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 2e4 }],
      equations: [{ name: 'V_R', expr: 'V(vdd) - V(o)' }],
    };
    const ports = { i: 'in', o: 'x', vdd: 'vdd' };
    const r = calculated({
      ports: ['vdd'],
      imposed: { vdd: 1.8, in: 0.62, in2: 0.7 },
      blocks: [
        { name: 'a', ref: 'stage', ports },
        { name: 'b', placed: 'a', ports: { ...ports, i: 'in2', o: 'y' } },
      ],
      equations: [{ name: 'step', expr: 'V(x) - V(y)' }],
      sheets: [sheet('stage', { ...stage, imposed: {} })],
    });
    expect(verdictOf(r)).toEqual([]);
    const { transistors, elements } = stage;
    /** The stage by itself, and then that stage with fixed sizes at another input. */
    const [alone, moved] = [
      [0.62, transistors] as const,
      [
        0.7,
        transistors.map(({ id: _, ...t }: { name: string; id?: number }) => ({
          ...t,
          W: sizeOf(r, `a.${t.name}`).W,
        })),
      ] as const,
    ].map(([i, transistors]) =>
      calculated({ ports: ['vdd'], imposed: { vdd: 1.8, i }, transistors, elements }),
    );
    for (const m of ['M1', 'M2']) {
      expectSame([r, `a.${m}`], [alone, m]);
      expectSame([r, `b.${m}`], [moved, m]);
    }
    expect(r.values.step).toBeGreaterThan(0.1);
    expect(r.values.step).toBeCloseTo(alone.values['V(o)'] - moved.values['V(o)'], 4);
  });

  it('of a block has the gate voltage inside it that the tool finds for the first one', () => {
    const M1 = { name: 'M1', ...NMOS, d: 'o', g: 'g', L: 5e-7, gm_id: 12 };
    const R1 = { name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 2e4 };
    const imposed = { vdd: 1.8, vdd2: 1.5 };
    const cell = {
      ports: ['vdd'],
      imposed: { g: 'find' },
      required: { 'V(o)': 0.9 },
      transistors: [M1],
      elements: [R1],
      equations: [{ name: 'Vo', expr: 'V(o)' }],
      provides: ['Vo'],
    };
    const r = calculated({
      ports: ['vdd', 'vdd2'],
      imposed,
      blocks: [
        { name: 'a', ref: 'cell', ports: { vdd: 'vdd' } },
        { name: 'b', placed: 'a', ports: { vdd: 'vdd2' } },
      ],
      equations: [{ name: 'Vo', expr: 'b.Vo' }],
      sheets: [sheet('cell', cell)],
    });
    const flat = calculated({
      ports: ['vdd', 'vdd2'],
      imposed: { ...imposed, g: 'find' },
      required: cell.required,
      transistors: [
        M1,
        { name: 'M2', placed: 'M1', type: 'n', d: 'o2', g: 'g', s: 'gnd', b: 'gnd' },
      ],
      elements: [R1, { ...R1, name: 'R2', between: ['vdd2', 'o2'] }],
    });
    expect(verdictOf(r)).toEqual([]);
    for (const [path, name] of [
      ['a.M1', 'M1'],
      ['b.M1', 'M2'],
    ])
      expectSame([r, path], [flat, name]);
    expect(r.values.Vo).toBeCloseTo(flat.values['V(o2)'], 4);
  });

  it('of a block with typed sizes has the result of another block with the same sheet', () => {
    const stage = {
      ports: ['i', 'o', 'vdd'],
      transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'i', L: 1e-6, W: 3e-6 }],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 2e4 }],
      equations: [{ name: 'V_o', expr: 'V(o)' }],
      checks: [{ id: 'swing', lhs: 'V_o', op: '>=', rhs: 0.5, kind: 'advisory' }],
      provides: ['M1.id'],
    };
    const ports = { i: 'i1', o: 'o1', vdd: 'vdd' };
    const V_b = { name: 'V_b', owner: 'spec', value: 0.7, unit: 'V' };
    const [placed, included] = [{ placed: 'a' }, { ref: 'stage' }].map((second) => {
      const lines = linesOf({
        ports: ['vdd', 'i1', 'i2', 'o1', 'o2'],
        params: [{ ...V_b, operatingRange: { min: 0.6, max: 0.72 } }],
        imposed: { vdd: 1.8, i1: 0.62, i2: 'V_b' },
        headroom: { min: 0.6, kind: 'critical' },
        blocks: [
          { name: 'a', ref: 'stage', ports },
          { name: 'b', ...second, ports: { ...ports, i: 'i2', o: 'o2' } },
        ],
        equations: [{ name: 'I_vdd', expr: 'a.M1.id + b.M1.id' }],
        sheets: [sheet('stage', stage)],
      });
      const r = evaluateLines(lines, undefined, (name) => TABLES[name]);
      return { r, area: gateArea(lines, r), netlist: spiceText(sizedNetlist(lines, r)) };
    });
    const { verdict, checks, rangeEnds = [], values } = placed.r;
    // The first one has more headroom than the sheet asks for, so only the second one fails.
    expect(checks).toMatchObject([{ status: 'fail', transistor: 'b.M1' }]);
    expect(verdict?.verdict).toBe('non-compliant');
    expect(rangeEnds.map((end) => end.checks[0].transistor)).toEqual(['a.M1', 'b.M1']);
    expect(values.I_vdd).toBeCloseTo(sizeOf(placed.r, 'a.M1').id + sizeOf(placed.r, 'b.M1').id, 12);
    expect(placed.area).toBeCloseTo(6e-12, 20);
    expect(placed).toEqual(included);
  });

  /** Two equal halves on one tail, each with a load. The file states the sizes of the first one. */
  const load = { kind: 'R', value: 1e4 };
  const half = sheet('half', {
    ports: ['vdd', 'i', 't', 'o'],
    transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'i', s: 't', L: 5e-7, gm_id: 12 }],
    elements: [{ ...load, name: 'R1', between: ['vdd', 'o'] }],
  });
  const ports = { vdd: 'vdd', t: 't' };
  const HALVES = {
    blocks: [
      { name: 'a', ref: 'half', ports: { ...ports, i: 'ip', o: 'op' } },
      { name: 'b', placed: 'a', ports: { ...ports, i: 'in', o: 'on' } },
    ],
    transistors: [
      { name: 'a', ...NMOS, d: 'op', g: 'ip', s: 't', L: 5e-7, gm_id: 12 },
      { name: 'b', placed: 'a', type: 'n', d: 'on', g: 'in', s: 't', b: 'gnd' },
    ],
  };
  it.each([
    ['blocks', 'after'],
    ['blocks', 'before'],
    ['transistors', 'after'],
    ['transistors', 'before'],
  ] as const)(
    'that is the other half has the voltages of the first half: %s, %s the first one in the file',
    (list, place) => {
      const [first, second] = HALVES[list];
      const isBlock = list === 'blocks';
      const loads = [
        { ...load, name: 'R1', between: ['vdd', 'op'] },
        { ...load, name: 'R2', between: ['vdd', 'on'] },
      ];
      const r = calculated({
        ports: ['vdd'],
        imposed: { vdd: 1.8, ip: 0.9, in: 0.9 },
        [list]: place === 'after' ? [first, second] : [second, first],
        elements: [
          { name: 'I1', kind: 'I', between: ['t', 'gnd'], value: 4e-5 },
          ...(isBlock ? [] : loads),
        ],
        sheets: isBlock ? [half] : [],
      });
      expect(verdictOf(r)).toEqual([]);
      expect(r.values['V(op)']).toBeCloseTo(1.6, 9);
      expect(r.values['V(on)']).toBe(r.values['V(op)']);
      // The tail is the one voltage to find.
      expect(r.ranges?.map((x) => x.param)).toEqual(['V(t)']);
      expectSame([r, isBlock ? 'b.M1' : 'b'], [r, isBlock ? 'a.M1' : 'a']);
    },
  );

  it('of a block with two equal halves is calculated in the same way in both orders of the file', () => {
    const M = { ...NMOS, g: 'i', s: 't' };
    const pair = sheet('pair', {
      ports: ['vdd', 'i'],
      transistors: [
        { name: 'M1', ...M, d: 'o1', L: 5e-7, gm_id: 12 },
        { name: 'M2', placed: 'M1', type: 'n', g: 'i', s: 't', b: 'gnd', d: 'o2' },
      ],
      elements: [
        { ...load, name: 'R1', between: ['vdd', 'o1'] },
        { ...load, name: 'R2', between: ['vdd', 'o2'] },
        { name: 'I1', kind: 'I', between: ['t', 'gnd'], value: 4e-5 },
      ],
    });
    const blocks = [
      { name: 'a', ref: 'pair', ports: { vdd: 'vdd', i: 'i1' } },
      { name: 'b', placed: 'a', ports: { vdd: 'vdd', i: 'i2' } },
    ];
    const [one, other] = [blocks, [...blocks].reverse()].map((blocks) =>
      calculated({
        ports: ['vdd'],
        imposed: { vdd: 1.8, i1: 0.9, i2: 1 },
        blocks,
        sheets: [pair],
      }),
    );
    for (const r of [one, other]) {
      expect(verdictOf(r)).toEqual([]);
      // The tail of each pair is the one voltage to find.
      const searches = r.items!.filter((i) => i.kind === 'search');
      expect(searches.map((i) => [...i.path, i.name].join('.')).sort()).toEqual([
        'a.V(t)',
        'b.V(t)',
      ]);
    }
    for (const path of ['a.M1', 'a.M2', 'b.M1', 'b.M2'])
      expect(sizeOf(other, path)).toEqual(sizeOf(one, path));
  });
});

describe('a second placement of a block without its input voltage', () => {
  it.each(['after', 'before'])('leaves the first one its numbers, %s it in the file', (place) => {
    const cell = sheet('cell', {
      ports: ['i', 'vdd'],
      transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'i', L: 5e-7, gm_id: 12, gm: 4.8e-4 }],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 2e4 }],
    });
    const blocks = [
      { name: 'a', ref: 'cell', ports: { i: 'i1', vdd: 'vdd' } },
      { name: 'b', placed: 'a', ports: { i: 'i2', vdd: 'vdd' } },
    ];
    const r = calculated({
      ports: ['vdd'],
      imposed: { vdd: 1.8, i1: 'find', i2: 'find' },
      blocks: place === 'after' ? blocks : blocks.reverse(),
      sheets: [cell],
    });
    expect(verdictOf(r).join(' ')).toContain('do not determine one design');
    expect(sizeOf(r, 'a.M1').ok).toBe(true);
    expect(sizeOf(r, 'a.M1').id).toBeCloseTo(4e-5, 9);
    expect(sizeOf(r, 'b.M1').ok).not.toBe(true);
  });
});

describe('a second placement of a block that is not evaluated', () => {
  it('has no size', () => {
    const M1 = { name: 'M1', ...NMOS, d: 'o', g: 'in', L: 1e-6, gm_id: 10, id: 1e-5 };
    const ports = { in: 'in', o: 'o' };
    const r = calculated({
      imposed: { in: 'find', o: 0.9 },
      blocks: [
        // The sheet has no value `g`, so the block is not evaluated.
        { name: 'a', ref: 'cell', params: { g: 9 }, ports },
        { name: 'b', placed: 'a', ports },
      ],
      sheets: [
        {
          name: 'cell',
          sheet: { formatVersion: 3, title: 'c', ports: ['in', 'o'], transistors: [M1] },
        },
      ],
    });
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(sizeOf(r, 'b.M1').ok).not.toBe(true);
  });
});

describe('a part that is not supported', () => {
  const Q1 = { name: 'Q1', kind: 'unsupported', nodes: { c: 'x', b: 'vb', e: 'gnd' } };
  const M3 = { name: 'M3', ...PMOS, d: 'x', g: 'vbp', L: 1e-6, gm_id: 10 };
  const branch = { transistors: [M3], elements: [Q1], required: { 'V(x)': 0.9 } };
  const M1 = { name: 'M1', ...NMOS, d: 'o', g: 'in', L: 1e-6, W: 1e-5 };
  const R1 = { name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 1e4 };
  /** A branch whose current only the part gives, beside one that has nothing of it. */
  const both = (over: object = {}): object => ({
    ...{ ...branch, transistors: [M3, M1], elements: [Q1, R1] },
    imposed: { vdd: 1.8, vbp: 'find', in: 0.6 },
    equations: [
      { name: 'P3', expr: 'V(vdd)*M3.id' },
      { name: 'V_ov', expr: '2/M3.gm_id' },
      { name: 'P1', expr: 'V(vdd)*M1.id' },
    ],
    ...over,
  });

  it('leaves out only what follows from its current, and says its name', () => {
    const r = calculated(both());
    expect(verdictOf(r)).toEqual(['The verdict is undetermined, because Q1 is not supported.']);
    expect(withoutNumber(r)).toEqual({
      P3: 'P3 is not calculated, because Q1 is not supported.',
      'M3.givens': 'Transistor M3 is not calculated, because Q1 is not supported.',
    });
    expect(r.withheld).toMatchObject({ P3: 'Q1', M3__id: 'Q1', M3__W: 'Q1' });
    // The operating point of M3 needs no current.
    expect(r.values.V_ov).toBeCloseTo(0.2, 9);
    expect(r.values['V(vbp)']).toBeCloseTo(1.8 + r.values.M3__vgs, 9);
    expect(r.blocks?.[0].checks).toMatchObject([{ id: 'region', status: 'pass' }]);
    const { elements: _, ...without } = both() as { elements: object[] };
    const alone = calculated({
      ...without,
      ...{ transistors: [M1], elements: [R1], required: {}, equations: [] },
      imposed: { vdd: 1.8, in: 0.6 },
    });
    expectSame([r, 'M1'], [alone, 'M1']);
    expect(r.values.P1).toBeCloseTo(1.8 * sizeOf(alone, 'M1').id, 9);
  });

  it('leaves a failed requirement that reads nothing of it non-compliant', () => {
    const check = (id: string, lhs: string, rhs: number) => ({
      ...{ id, lhs, op: '>=', rhs, kind: 'critical' },
    });
    const checks = [check('power', 'P3', 0), check('level', 'V(o)', 1.7)];
    const r = calculated(both({ checks }));
    expect(r.checks.map((c) => [c.id, c.status])).toEqual([
      ['power', 'na'],
      ['level', 'fail'],
    ]);
    expect(r.verdict?.verdict).toBe('non-compliant');
    expect(calculated(both({ checks: [checks[0]] })).verdict?.verdict).toBe('undetermined');
  });

  it('takes nothing from a circuit whose currents follow without it', () => {
    const clamp = { ...Q1, nodes: { c: 'o', b: 'in', e: 'gnd' } };
    const data = { transistors: [M1], imposed: { in: 0.6, o: 0.9 } };
    const [r, without] = [[clamp], []].map((elements) => calculated({ ...data, elements }));
    expect(withoutNumber(r)).toEqual({});
    expect(r.values).toEqual(without.values);
    expect(lineText(notSupportedLine(r.verdict!)!)).toBe('not supported: Q1');
  });

  it.each([
    ['collector', { c: 'out', b: 'vb', e: 'gnd' }, 'vdd', 0.8],
    ['emitter', { c: 'vdd', b: 'vb', e: 'out' }, 'gnd', 1],
  ])('has a resistor and a load capacitor at its %s', (_, nodes, far, across) => {
    const load = { name: 'RL', kind: 'R', between: [far, 'out'], value: 1e4 };
    const CL = { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 1e-12 };
    for (const elements of [
      [{ ...Q1, nodes }, load],
      [{ ...Q1, nodes }, load, CL],
    ]) {
      const imposed = { vdd: 1.8, vb: 1.2 };
      const open = linesOf({ elements, imposed });
      expect(countStatements(open).left.map((x) => x.at.name)).toEqual(['V(out)']);
      expect(calculated({ elements, imposed }).values).not.toHaveProperty(['V(out)']);
      const set = calculated({
        ...{ elements, imposed, required: { 'V(out)': 1 } },
        equations: [{ name: 'I_L', expr: 'abs(V(out) - V(FAR))/1e4'.replace('FAR', far) }],
      });
      expect(set.values['V(out)']).toBe(1);
      expect(set.values.I_L).toBeCloseTo(across / 1e4, 12);
      expect(withoutNumber(set)).toEqual({});
    }
  });

  it('is named in a comment of the netlist, which leaves it out', () => {
    const lines = linesOf(both());
    const text = spiceText(sizedNetlist(lines, calculated(both())));
    expect(text).toMatch(/^MM1 /m);
    expect(text).toContain(
      '* Q1 is not supported, so this netlist leaves it out. Its nodes are x, vb, 0\n',
    );
  });

  it('is named with its block, in the block and in the sheet around it', () => {
    const ports = { vdd: 'vdd', vbp: 'n1' };
    const r = calculated({
      ports: ['vdd'],
      imposed: { vdd: 1.8, n1: 'find' },
      blocks: [
        { name: 'a', ref: 'cell', ports },
        { name: 'b', placed: 'a', ports },
      ],
      sheets: [sheet('cell', { ports: ['vbp', 'vdd'], ...branch })],
    });
    expect(verdictOf(r)).toEqual([
      'The verdict is undetermined, because a.Q1 and b.Q1 are not supported.',
    ]);
    // The voltage at the part in the second copy is its own, and nothing gives it.
    expect(withoutNumber(r)).toEqual({
      'a.M3.givens': 'Transistor a.M3 is not calculated, because a.Q1 is not supported.',
      'b.V(x)': 'V(x) in block b is not calculated, because b.Q1 is not supported.',
      'b.M3.givens': 'Transistor b.M3 is not calculated, because a.Q1 is not supported.',
    });
    expect(r.values['V(n1)']).toBeGreaterThan(1);
  });

  it('is named by what waits on it in a block below', () => {
    const load = { ...PMOS, d: 'o', g: 'o', L: 1e-6, gm_id: 10 };
    const r = calculated({
      ports: ['vdd'],
      imposed: { vdd: 1.8 },
      blocks: [{ name: 'a', ref: 'load', ports: { o: 'x', vdd: 'vdd' } }],
      elements: [Q1],
      sheets: [sheet('load', { ports: ['o', 'vdd'], transistors: [{ name: 'M5', ...load }] })],
    });
    expect(withoutNumber(r)).toEqual({
      'a.M5.givens': 'Transistor a.M5 is not calculated, because Q1 is not supported.',
    });
    expect(r.values['V(x)']).toBeCloseTo(1.8 - 0.62, 1);
  });

  it('keeps no other point from being checked where no transistor waits on it', () => {
    const V_in = { name: 'V_in', owner: 'spec', value: 0.6, unit: 'V' };
    const ranged = (elements: object[]) =>
      linesOf({
        params: [{ ...V_in, operatingRange: { min: 0.55, max: 0.65 } }],
        imposed: { vdd: 1.8, in: 'V_in' },
        ...{ transistors: [M1], elements: [R1, ...elements] },
        checks: [{ id: 'level', lhs: 'V(o)', op: '>=', rhs: 0.5, kind: 'critical' }],
      });
    const at = (corner: string) => ({ corner, temp: 27 });
    const [tables] = groupDevices(
      ['tt', 'ss'].map((corner) => ({ ...nmos, id: { device: 'nch', condition: at(corner) } })),
    );
    const deviceOf = Object.assign(() => tables, { byPolarity: () => ['nch'] });
    const runs = (elements: object[]) => {
      const keys = ['tt', 'ss'].map(at);
      return runConditions(ranged(elements), tables, keys, deviceOf, undefined, at('tt'));
    };
    const clamp = { ...Q1, nodes: { c: 'vdd', b: 'in', e: 'gnd' } };
    const [part, without] = [runs([clamp]), runs([])].map((of) =>
      of.map(({ state, result }) => ({
        state,
        ends: result?.rangeEnds?.map((e) => [e.name, e.checks.map((c) => c.lhsValue)]),
      })),
    );
    expect(part).toEqual(without);
    expect(part.map((run) => run.ends?.length)).toEqual([2, 2]);
  });
});

describe('a transistor that waits on a voltage that is not found', () => {
  it('names the voltage', () => {
    const load = { name: 'I1', kind: 'I', between: ['vdd', 'o'], value: 0.1 };
    const r = calculated({
      imposed: { vdd: 1.8, in: 0.6 },
      transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'in', L: 1e-6, W: 1e-5 }],
      elements: [load],
      equations: [{ name: 'P1', expr: 'V(vdd)*M1.id' }],
    });
    expect(withoutNumber(r)).toMatchObject({
      P1: 'P1 is not calculated, because no value was found for V(o).',
      'M1.givens': 'Transistor M1 is not calculated, because no value was found for V(o).',
    });
  });
});

describe('a part whose entry has a mistake', () => {
  const [empty, ports] = [
    { kind: 'R', value: '' },
    { in: 'in', vdd: 'vdd' },
  ];
  const RL = { name: 'RL', ...empty, between: ['o', 'gnd'] };
  /** Two copies of a stage with a load of its own each. */
  const twice = (second: object = {}, elements: object[] = []): object => ({
    imposed: { vdd: 1.8, in: 0.6 },
    blocks: [
      { name: 'a', ref: 'cell', ports: { ...ports, o: 'o1' } },
      { name: 'b', placed: 'a', ports: { ...ports, o: 'o2' } },
    ],
    elements: [
      { name: 'R1', kind: 'R', between: ['vdd', 'o1'], value: 1e4 },
      { name: 'R2', kind: 'R', between: ['vdd', 'o2'], value: 2e4, ...second },
    ],
    sheets: [
      sheet('cell', {
        ports: ['in', 'o', 'vdd'],
        transistors: [{ name: 'M1', ...NMOS, d: 'o', g: 'in', L: 1e-6, W: 1e-5 }],
        elements,
      }),
    ],
  });
  const read = (data: object) => {
    const file = { formatVersion: 3, title: 't', ports: [], ...data };
    const { lines, findings } = readSheet(file);
    expect(findings).toHaveLength(1);
    return { lines: lines!, message: findings[0].message };
  };
  const broken = (data: object): SheetResult =>
    evaluateLines(read(data).lines, undefined, (name) => TABLES[name]);
  /** What the stage `path` and the node of its drain say, where the entry of `part` has the mistake. */
  const withheld = (path: string, node: string, part: string): Record<string, string> => {
    const why = `is not calculated, because the entry of component ${part} has a mistake.`;
    return {
      [`V(${node})`]: `V(${node}) ${why}`,
      [`${path}.M1.givens`]: `Transistor ${path}.M1 ${why}`,
      [`${path}.M1.region`]: `region in block ${path}.M1 ${why}`,
    };
  };

  it('withholds only the copy of a block that it is connected to', () => {
    const [r, whole] = [broken(twice({ value: '' })), calculated(twice())];
    expect(withoutNumber(r)).toEqual(withheld('b', 'o2', 'R2'));
    expect(r.values['V(o1)']).toBeCloseTo(whole.values['V(o1)'], 9);
    expectSame([r, 'a.M1'], [whole, 'a.M1']);
  });

  it('withholds what depends on it in each copy of its block', () => {
    const r = broken(twice({}, [RL]));
    // The second copy takes the value from the entry in the first one.
    expect(withoutNumber(r)).toEqual({
      ...withheld('a', 'o1', 'a.RL'),
      ...withheld('b', 'o2', 'a.RL'),
    });
  });

  it('changes nothing from the test bench of a block, which the sheet around it does not see', () => {
    const r = broken(twice({}, [{ ...RL, testbench: true }]));
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(withoutNumber(r)).toEqual({});
    expect(r.values).toEqual(calculated(twice()).values);
  });

  it('is named in a comment of the netlist, which leaves it out', () => {
    const data = twice({ value: '' });
    const text = spiceText(sizedNetlist(read(data).lines, broken(data)));
    expect(text).toContain('* R2 has a mistake, so this netlist leaves it out.\n');
  });
});
