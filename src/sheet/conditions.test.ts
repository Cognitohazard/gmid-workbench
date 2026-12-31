// The conditions on values that depend on one another. Each term of them has limits over ranges of these values, a
// straight line, and an inverse. A design is lost if one of them leaves out what the term is at a point in the ranges.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import type { Limits, Problem, Term } from './cut';
import { evaluateSheet } from './eval';
import { runSheet } from './index';
import { linesOfFile, numbersFrom } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { loadLibrary, table as libraryTable } from './library.fixtures';
import type { FileSheet, FileTransistor } from './file';
import type { SheetResult } from './types';

const problems = vi.hoisted(() => [] as unknown[]);
vi.mock('./cut', async (load) => {
  const cut = await load<typeof import('./cut')>();
  return {
    ...cut,
    solutionsOf: (...[of, ...more]: Parameters<typeof cut.solutionsOf>) => {
      problems.push(of);
      return cut.solutionsOf(of, ...more);
    },
    partsLeft: (...[of, ...more]: Parameters<typeof cut.partsLeft>) => {
      problems.push(of);
      return cut.partsLeft(of, ...more);
    },
  };
});
afterEach(() => void problems.splice(0));

const tableFrom = (lowest: number): DeviceTable =>
  generateEkvDevice({
    lengths: [5e-7],
    vgs: { min: lowest, max: 1.8, step: 0.02 },
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.1 },
  });
const n = tableFrom(-0.2);
const withCaps = generateEkvDevice({
  lengths: [5e-7],
  vgs: { min: -0.2, max: 1.8, step: 0.02 },
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
  drainCapacitances: true,
});
const p = signedMirrorDemo(tableFrom(0));
const tables = Object.assign((name: string): DeviceTable | undefined => ({ n, p })[name], {
  byPolarity: (polarity: string) => [polarity],
  nameOf: (name: string) => name,
});

const placed = (
  name: string,
  type: 'n' | 'p',
  nodes: string,
  of: Partial<FileTransistor>,
): FileTransistor => ({ ...wired(name, type, nodes), L: 5e-7, region: 'none', ...of });
const ohms = (name: string, a: string, b: string, value: number) => ({
  ...{ name, kind: 'R' as const, value },
  between: [a, b] as [string, string],
});
const run = (sheet: Partial<FileSheet>): SheetResult =>
  evaluateSheet(linesOfFile({ formatVersion: 3, title: 't', ...sheet }), n, tables);

/** The value of a term at one point of the values to find. Undefined where it has none there. */
function valueAt(term: Term, at: Float64Array): Limits | undefined {
  const out: Limits = { low: 0, high: 0 };
  term.limits(at, at, out);
  return out.low <= out.high && Number.isFinite(out.low) && Number.isFinite(out.high)
    ? out
    : undefined;
}

/**
 * What each term leaves out, at points in ranges of random size, and how many points were read. With `solution`, it is
 * that point alone. An equation is then zero in each of its two forms, and at another point the two are not the same.
 */
function leftOut(of: Problem, next: () => number, count: number, solution?: Float64Array) {
  const wrong: string[] = [];
  let read = 0;
  const { values, terms } = of;
  for (let k = 0; k < count; k++) {
    const width = 1e-4 ** next();
    const at =
      solution ?? Float64Array.from(values, ({ low, high }) => low + next() * (high - low));
    const low = at.map((x, i) =>
      Math.max(values[i].low, x - width * next() * (values[i].high - values[i].low)),
    );
    const high = at.map((x, i) =>
      Math.min(values[i].high, x + width * next() * (values[i].high - values[i].low)),
    );
    for (const [i, term] of terms.entries()) {
      const own = term.reads.length ? valueAt(term, at) : undefined;
      if (!own) continue;
      read++;
      const near =
        1e-7 * Math.max(Math.abs(own.low), Math.abs(own.high)) + (solution ? 1e-9 : 1e-30);
      const holds = (a: number, b: number): boolean => a <= own.high + near && b >= own.low - near;
      const all: Limits = { low: 0, high: 0 };
      term.limits(low, high, all);
      if (!holds(all.low, all.high)) wrong.push(`the limits of term ${i}`);
      const line = new Float64Array(2 + 2 * term.reads.length);
      if (term.line?.(low, high, line)) {
        let [a, b] = line;
        for (const [j, x] of term.reads.entries()) {
          const by = at[x] - (low[x] + high[x]) / 2;
          const ends = [line[2 * j + 2] * by, line[2 * j + 3] * by];
          a += Math.min(...ends);
          b += Math.max(...ends);
        }
        const rounding = 1e-6 * (Math.abs(a) + Math.abs(b));
        if (!holds(a - rounding, b + rounding)) wrong.push(`the line of term ${i}`);
      }
      if (term.inverse && term.reads.length === 1) {
        term.inverse(own.low - near, own.high + near, all);
        const x = at[term.reads[0]];
        if (x < all.low - 1e-6 || x > all.high + 1e-6) wrong.push(`the inverse of term ${i}`);
      }
    }
  }
  return { wrong: [...new Set(wrong)], read };
}

/** One current through three transistors, with a gm of 3 mS for the middle one. The other sizes are typed. */
const inSeries = (
  m3: Partial<FileTransistor> = {},
  more: readonly FileTransistor[] = [],
): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, i1: 0.8, i2: 1.1, i3: 1.4 },
  transistors: [
    placed('M1', 'n', 'a i1 gnd gnd', { W: 1e-5 }),
    placed('M2', 'n', 'b i2 a gnd', { gm: 3e-3 }),
    placed('M3', 'n', 'out i3 b gnd', { W: 1e-5, ...m3 }),
    ...more,
  ],
  elements: [ohms('RL', 'vdd', 'out', 1e3)],
});
/** A follower whose sizes are all typed, with an ideal source of `tail` for its current. */
const follower = (tail: number, more: Partial<FileTransistor> = {}): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, in: 0.9 },
  transistors: [
    placed('M1', 'n', 'x in tail gnd', { W: 1e-5, ...more }),
    placed('M2', 'n', 'out out tail gnd', { W: 1e-5, ...more }),
    placed('M3', 'p', 'x x vdd vdd', { W: 5e-6 }),
    placed('M4', 'p', 'out x vdd vdd', { W: 5e-6 }),
  ],
  elements: [{ name: 'I1', kind: 'I', between: ['tail', 'gnd'], value: tail }],
});
const CASES: readonly (readonly [string, Partial<FileSheet>])[] = [
  ['three in series', inSeries()],
  // V_GS is −V(a), which is −0.24 V. The table starts at −0.2 V.
  [
    'one that is off below its table',
    inSeries({}, [placed('M4', 'n', 'out gnd a gnd', { W: 1e-6 })]),
  ],
  ['one that can conduct both ways', inSeries({ bidirectional: true })],
  ['one that conducts against its drawing', inSeries({ d: 'b', s: 'out', bidirectional: true })],
];

/** Two gate voltages, each in the equation of the other one. V(a) = 0.2921 V and V(b) = 0.3485 V meet both. In a part
 *  of their ranges, K0 and K1 are below zero. */
const LENGTHS = [1.8e-7, 2.5e-7, 3.5e-7, 4.2e-7, 5e-7, 6e-7, 8e-7, 1.2e-6];
const withQuotients: FileSheet = {
  ...{ formatVersion: 3, title: 't', supplies: ['vdd'] },
  params: ['V_a', 'V_b'].map((name) => ({
    ...{ name, owner: 'choice', value: 'find', unit: 'V', range: { min: 0.15, max: 0.6 } },
  })),
  imposed: { vdd: 0.6, a: 'V_a', b: 'V_b' },
  transistors: ['a', 'b'].map((g) => ({
    ...wired(`M${g}`, 'n', `vdd ${g} gnd gnd`),
    ...{ L: 4.6e-7, W: 1e-5, region: 'none' },
  })),
  equations: [
    { name: 'K0', expr: '0.94625 + 5.3316*1000*Ma.gm/(1 + 0.57633*1000*Mb.gm) - 2.702*V(b)' },
    { name: 'K1', expr: '-0.19254 + 7.9124*1000*Mb.gm/(1 + 4.988*1000*Ma.gm) + 5.1068*V(a)' },
  ],
  required: { K0: 0.0706518, K1: 1.704805 },
} as FileSheet;

describe('a design with an open width', () => {
  it.each(CASES)('is found with %s', (_, sheet) => {
    const { values, verdict } = run(sheet);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.M2__gm).toBeCloseTo(3e-3, 9);
    expect(values['V(out)']).toBeCloseTo(run(inSeries()).values['V(out)'], 6);
  });
});

describe('two voltages in the equations of each other', () => {
  const demo = generateDemoDevice({
    lengths: LENGTHS,
    vds: { min: 0, max: 1.8, step: 0.3 },
    vsb: { min: 0, max: 1, step: 0.5 },
  });

  it('are found where a side of an equation changes its sign in their ranges', () => {
    const { values, verdict } = evaluateSheet(linesOfFile(withQuotients), demo);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.V_a).toBeCloseTo(0.2921, 3);
    expect(values.V_b).toBeCloseTo(0.3485, 3);
  });

  it('are in the limits and the line of each equation, over each range that holds them', () => {
    const { V_a, V_b } = evaluateSheet(linesOfFile(withQuotients), demo).values;
    expect(problems.length).toBeGreaterThan(0);
    for (const of of problems as Problem[]) {
      const inOrder = [Float64Array.of(V_a, V_b), Float64Array.of(V_b, V_a)].find((at) =>
        of.terms.every((term) => Math.abs(valueAt(term, at)?.low ?? NaN) < 1e-9),
      );
      const { wrong, read } = leftOut(of, numbersFrom(11), 2000, inOrder!);
      expect(wrong).toEqual([]);
      expect(read).toBeGreaterThan(100);
    }
  });
});

describe('the terms of the conditions', () => {
  it.each(loadLibrary().map(({ file, doc }) => [file, doc] as const))(
    'hold at each point in %s',
    (_, doc) => {
      runSheet(doc, libraryTable);
      const next = numbersFrom(13);
      for (const of of problems as Problem[]) expect(leftOut(of, next, 60).wrong).toEqual([]);
    },
  );

  /** A common-source stage whose input has to give a quantity of its transistor or of its output. */
  const stage = (required: FileSheet['required']): Partial<FileSheet> => ({
    imposed: { vdd: 1.8, in: 'find' },
    transistors: [placed('M1', 'n', 'out in gnd gnd', { W: 1e-5 })],
    elements: [ohms('RL', 'vdd', 'out', 2e4)],
    required,
  });
  const withStage = (required: FileSheet['required']): SheetResult =>
    runSheet(linesOfFile({ formatVersion: 3, title: 't', ...stage(required) }), withCaps);
  it.each([
    ['gm/ID', { 'M1.gm_id': 12 }],
    ['a gm', { 'M1.gm': 1e-4 }],
    ['a gds', { 'M1.gds': 1e-6 }],
  ] as const)('hold at each point where an input has to give %s', (_, required) => {
    expect(withStage(required).verdict?.verdict).toBe('compliant');
    expect(problems.length).toBeGreaterThan(0);
    const next = numbersFrom(14);
    for (const of of problems as Problem[]) expect(leftOut(of, next, 400).wrong).toEqual([]);
  });

  it.each([
    ['a gain', { '(M1.gm)/(M1.gds + 1/20000)': 8 }],
    ['a gm for a capacitance', { '(M1.gm)/(C(out))': 2e10 }],
  ] as const)('hold around the input that gives %s', (_, required) => {
    const { values, verdict } = withStage(required);
    expect(verdict?.verdict).toBe('compliant');
    expect(problems.length).toBeGreaterThan(0);
    const next = numbersFrom(15);
    const found = Float64Array.of(values['V(out)'], values['V(in)']);
    for (const of of problems as Problem[])
      expect(leftOut(of, next, 1000, found).wrong).toEqual([]);
  });

  it.each([
    ...CASES,
    // V(a) is far below V(out), so the current of the diode flows from its source to its drain.
    [
      'a diode that conducts backward',
      inSeries({}, [placed('M4', 'n', 'a a out gnd', { W: 1e-2 })]),
    ],
  ] as const)('hold at each point in their ranges, with %s', (_, sheet) => {
    // No width gives this gm, so there are the terms of a proof too.
    const { transistors = [], ...all } = sheet;
    const beyond = transistors.map((t) => (t.name === 'M2' ? { ...t, gm: 0.1 } : t));
    run(sheet);
    run({ ...all, transistors: beyond });
    expect(problems.length).toBeGreaterThan(2);
    const next = numbersFrom(11);
    for (const of of problems as Problem[]) {
      const { wrong, read } = leftOut(of, next, 400);
      expect(wrong).toEqual([]);
      expect(read).toBeGreaterThan(100);
    }
  });

  const inverters: Partial<FileSheet> = {
    imposed: { vdd: 1.8 },
    transistors: [
      placed('M1', 'n', 'a b gnd gnd', { W: 1e-6 }),
      placed('M2', 'p', 'a b vdd vdd', { W: 1e-6 }),
      placed('M3', 'n', 'b a gnd gnd', { W: 1e-6 }),
      placed('M4', 'p', 'b a vdd vdd', { W: 1e-6 }),
    ],
  };
  /** A table that holds a current at a V_DS of 0 V, so the current jumps where V_DS changes its sign. */
  const jumping = withColumns(n, { id: columnOf(n.grid, 'id')!.map((id) => id + 1e-8) });
  it.each<[string, Partial<FileSheet>, DeviceTable?]>([
    ['transistors that conduct as drawn', follower(2e-5)],
    // Each of the two outputs comes to the supply and to ground.
    ['two inverters in a loop', inverters],
    ['a current that jumps at a V_DS of 0 V', follower(2e-5), jumping],
    ['transistors that can conduct both ways', follower(2e-5, { g: 'in', bidirectional: true })],
    // No voltage between the supplies gives this current, so the tail node is searched for below ground too.
    ['a source that takes a node below ground', follower(2e-2)],
  ])('hold at each point in a circuit with typed sizes, with %s', (_, sheet, table = n) => {
    const byName = Object.assign((name: string) => ({ n: table, p })[name], {
      byPolarity: tables.byPolarity,
    });
    runSheet(linesOfFile({ formatVersion: 3, title: 't', ...sheet }), table, byName);
    expect(problems.length).toBeGreaterThan(0);
    const next = numbersFrom(12);
    for (const of of problems as Problem[]) {
      const { wrong, read } = leftOut(of, next, 1000);
      expect(wrong).toEqual([]);
      expect(read).toBeGreaterThan(100);
    }
  });
});
