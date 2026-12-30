// Why the tool finds no value: the reasons that a sheet file gives name the circuit and the lines of the
// file. They never use a word of the calculation, or a name that only its expressions have.

import { describe, expect, it } from 'vitest';
import { ota, wired } from './circuits.fixtures';
import { sought } from './file.fixtures';
import type { FileDesign, FileSheet } from './form';
import { readSheet } from './read';
import { signedMirrorDemo } from '../../demo';
import {
  describe as wordsOf,
  findingLines,
  lineText,
  standardProblems,
  verdictReason,
  type Line,
} from '../describe';
import { evaluateSheet } from '../eval';
import { LIBRARY, table, wholeFile } from '../library.fixtures';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import type { Item } from '../states';
import type { SheetResult } from '../types';

const tables: Record<string, typeof table> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const run = (file: FileSheet, settings: Partial<Settings> = {}): SheetResult =>
  evaluateSheet(readSheet(file).lines!, table, devices, {
    rangePoint: 'none',
    settings: { ...DEFAULT_SETTINGS, ...settings },
  });

/** Every line about an item of a result that has no number, and about its verdict. */
function linesIn(res: SheetResult): Line[] {
  const said = (items: readonly Item[] = []): Line[] =>
    items.flatMap((i) => (i.status === 'ok' ? [] : findingLines(wordsOf(i, [], { list: items }))));
  const visit = ({ items, blocks = [] }: Pick<SheetResult, 'items' | 'blocks'>): Line[] => [
    ...said(items),
    ...blocks.flatMap((b) => visit(b)),
  ];
  return [...visit(res), ...(res.verdict ? verdictReason(res.verdict, res.items) : [])];
}

/** What the result says about the value that was not found. */
function reasonOf(res: SheetResult): string[] {
  const failed = res.items!.find((i) => i.kind === 'search' && i.status === 'failed')!;
  const lines = findingLines(wordsOf(failed, [], { list: res.items }));
  expect(lines.flatMap(standardProblems)).toEqual([]);
  return lines.map((l) => lineText(l).replaceAll('\u00a0', ' '));
}

const sheet = (over: Partial<FileSheet>): FileSheet =>
  ({ formatVersion: 3, title: 't', params: [], equations: [], checks: [], ...over }) as FileSheet;

/** A transistor at its drain on a current source. */
const loaded = (gate: number, current: number): FileSheet =>
  sheet({
    ports: ['vdd', 'in', 'out'],
    imposed: { vdd: 1.8, in: gate },
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 1e-5 }],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: current }],
  } as Partial<FileSheet>);

describe('the reason for a value that is not found', () => {
  it('is the V_GS of a transistor', () => {
    const low = { vdd: 0.9, inp: 0.45, inn: 0.45, vb: 'find' };
    expect(reasonOf(run(ota({ imposed: low })))).toEqual([
      'V_GS of M1 450 mV / 517 mV −67 mV at V(tail) = 0 V.',
      'M1 leaves saturation above V(tail) = 279 mV, and no lower V(tail) fits.',
      'Raise V(inp) or gm/ID of M1.',
    ]);
  });

  it("is Kirchhoff's current law at a node", () => {
    // The currents are far from balance at the end of the table, so a table that goes further gives no solution.
    expect(reasonOf(run(loaded(0.45, 1e-3)))).toEqual([
      'current out of node out 24.9 µA / 1 mA −98 % at V(out) = 1.5 V.',
      'The tool found no V(out) that meets KCL at node out.',
      'Above 1.5 V, V_DS of M1 is past the end of its table.',
    ]);
  });

  it('is a line of the file, with its number in the unit of the other side', () => {
    const range = { min: 1e-6, max: 2e-5 };
    const tail = { name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range };
    const res = run(ota({ params: [tail], required: { 'M1.id*1.5': 2e-5 } }));
    expect(reasonOf(res)).toEqual([
      'M1.id*1.5 15 µA / 20 µA −25 % at I_tail = 20 µA.',
      'The tool found no I_tail that meets M1.id*1.5 = 20 µA.',
    ]);
  });

  it('is what stops the calculation where it came furthest', () => {
    const follower = sheet({
      ports: ['vdd', 'in', 'out'],
      imposed: { vdd: 1.8, in: 0.9 },
      transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, W: 1e-5 }],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1 }],
    } as Partial<FileSheet>);
    // At 0 V, the drain-source voltage of M1 is outside its table too.
    expect(reasonOf(run(follower))).toEqual([
      expect.stringMatching(
        /^I_D of M1 1 A \/ \S+ mA, the most in its table at V\(out\) = 900 mV\.$/,
      ) as string,
      'The tool could not calculate the circuit at any V(out) that it tried, from 0 V to 1.8 V.',
    ]);
  });

  it('has the names that the sheet of a block uses', () => {
    const { imposed: _, ...inner } = ota({ ports: ['vdd', 'cmp', 'inp', 'inn', 'vb'] });
    const ports = { vdd: 'vdd', cmp: 'cm', inp: 'cm', inn: 'cm', vb: 'bias' };
    const res = run(
      sheet({
        imposed: { vdd: 0.9, cm: 0.45, bias: 'find' },
        blocks: [{ name: 'a', ref: 'ota', ports }],
        sheets: [{ name: 'ota', sheet: inner }],
      } as Partial<FileSheet>),
    );
    // Three ports are on the node of the gate, and the reason names the one that the gate is on.
    expect(reasonOf(res)).toEqual([
      'V_GS of M1 450 mV / 517 mV −67 mV at V(tail) = 0 V.',
      'The tool found no V(tail) that gives M1 the V_GS that it needs.',
      expect.stringMatching(/, V_DS of M1 is below 0 V, and its table /) as string,
    ]);
    const { ports: _ports, imposed: _imposed, ...stage } = loaded(0.45, 1e-3);
    const lines = reasonOf(
      run(
        sheet({
          imposed: { vdd: 1.8, i: 0.45 },
          blocks: [{ name: 'a', ref: 'stage', ports: { vdd: 'vdd', in: 'i' } }],
          sheets: [{ name: 'stage', sheet: { ...stage, ports: ['vdd', 'in'] } }],
        } as Partial<FileSheet>),
      ),
    );
    expect(lines.slice(0, 2)).toEqual([
      expect.stringMatching(/^KCL at node out is off by a factor of \S+ at V\(out\) = 1\.5 V\.$/),
      'The tool found no V(out) that meets KCL at node out.',
    ]);
  });

  it('is about a port of a block, or a line of the sheet above it', () => {
    const { ports: _ports, imposed: _imposed, ...stage } = loaded(0.45, 1e-3);
    const range = { min: 1e-7, max: 1e-6 };
    const above = (required: Record<string, number>): SheetResult =>
      run(
        sheet({
          imposed: { vdd: 1.8, i: 0.45 },
          required,
          blocks: [{ name: 'a', ref: 'stage', ports: { vdd: 'vdd', in: 'i', out: 'o' } }],
          sheets: [
            {
              name: 'stage',
              sheet: {
                ...stage,
                params: [{ name: 'I_d', owner: 'choice', value: 'find', unit: 'A', range }],
                ports: ['vdd', 'in', 'out'],
                provides: ['M1.id'],
                elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 'I_d' }],
              },
            },
          ],
        } as Partial<FileSheet>),
      );
    expect(reasonOf(above({ 'V(o)': 0.9 }))).toEqual([
      'KCL at node out is off by a factor of 21.2 at I_d = 1 µA.',
      'The tool found no I_d that meets KCL at node out.',
    ]);
    expect(reasonOf(above({ 'a.M1.id*1.5': 2e-5 })).slice(0, 2)).toEqual([
      'a.M1.id*1.5 23.4 µA / 20 µA +17 % at V(o) = 0 V.',
      'The tool found no V(o) that meets a.M1.id*1.5 = 20 µA.',
    ]);
  });

  it('keeps the name of a constant that a line of a block reads', () => {
    const inBlock = (own: object[]): string => {
      const amp = {
        ...sheet({
          ports: ['in', 'out', 'vdd'],
          params: [{ name: 'x', owner: 'spec', value: 900 }, ...own],
          transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 2e-5 }],
          elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 1e-4 }],
          required: { x: 'M1.gm/M1.id*pi*min(V(out)/UT, 2)' },
        } as Partial<FileSheet>),
        imposed: undefined,
      };
      return reasonOf(
        run(
          sheet({
            imposed: { vdd: 1.8, o2: 0.9, in: 'find' },
            blocks: [{ name: 'a', ref: 'amp', ports: { in: 'in', out: 'o2', vdd: 'vdd' } }],
            sheets: [{ name: 'amp', sheet: amp }],
          } as Partial<FileSheet>),
        ),
      )[1];
    };
    expect(inBlock([])).toBe(
      'The tool found no V(in) that meets a.x = a.M1.gm/a.M1.id*pi*min(V(o2)/UT, 2).',
    );
    expect(inBlock([{ name: 'pi', owner: 'spec', value: 3 }])).toBe(
      'The tool found no V(in) that meets a.x = a.M1.gm/a.M1.id*a.pi*min(V(o2)/UT, 2).',
    );
  });

  it('is the limit of the calculations', () => {
    const names = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `x${i}`);
    const file = sheet({
      params: names.map((name) => sought(name, 0, 10)),
      required: Object.fromEntries(names.map((name, i) => [`${name}^3 + ${name}`, 18 + i])),
    } as Partial<FileSheet>);
    expect(reasonOf(run(file, { solveEvaluations: 100 }))[0]).toBe(
      'The tool stopped at its limit of 100 calculations, while it searched for x8.',
    );
  });
});

/** The ways to damage a sheet: another supply, other inputs, and another width of its first transistor. */
const DAMAGES: Record<string, (file: FileSheet) => FileSheet> = {
  'a low supply': (file) => ({
    ...file,
    imposed: { ...file.imposed, ...(file.imposed?.vdd !== undefined && { vdd: 0.5 }) },
  }),
  'low inputs': (file) => ({
    ...file,
    imposed: Object.fromEntries(
      Object.entries(file.imposed ?? {}).map(([node, v]) => [
        node,
        /in|cm/.test(node) && v !== 'find' ? 0.2 : v,
      ]),
    ),
  }),
  'high currents': (file) => ({
    ...file,
    params: file.params?.map((p) =>
      p.unit === 'A' && typeof p.value === 'number' ? { ...p, value: p.value * 100 } : p,
    ),
  }),
};

describe('every message of a damaged sheet', () => {
  it.each(Object.keys(DAMAGES))('with %s names no part of the calculation', (damage) => {
    const wrong: string[] = [];
    let count = 0;
    for (const path of LIBRARY.keys()) {
      const file = DAMAGES[damage](wholeFile(path));
      const texts = linesIn(run(file)).map(lineText);
      count += texts.length;
      // The calculation has M1__gm for M1.gm, and V_x for the voltage of a node x.
      const own = JSON.stringify(file);
      const isUnknown = (symbol: string): boolean => !own.includes(symbol);
      for (const text of texts)
        if (
          /\bengine\b|\bconstraint\b|\w__\w/.test(text) ||
          (text.match(/\bV_\w+/g) ?? []).some((v) => !/^V_(GS|DS|SB)$/.test(v) && isUnknown(v))
        )
          wrong.push(`${path}: ${text}`);
    }
    expect(wrong).toEqual([]);
    expect(count).toBeGreaterThan(0);
  });
});

describe('a number that a message quotes', () => {
  const stage: Partial<FileSheet> = {
    transistors: [{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' }],
    imposed: { out: null },
    required: { 'M1.gm': null },
  };
  const numbers = { 'M1.L': 5e-7, 'M1.W': 1e-5, 'V(out)': 0.9 };
  const alone = sheet({ ...stage, imposed: { out: null, in: 'find' } });
  const inBlock = sheet({
    ports: ['x', 'y'],
    imposed: { y: null, x: 'find' },
    blocks: [{ name: 'a', ref: 'stage', ports: { in: 'x', out: 'y' } }],
    sheets: [
      {
        name: 'stage',
        sheet: { ...alone, ports: ['in', 'out'], imposed: {}, provides: ['M1.gm'] },
      },
    ],
  });
  const design = (values: FileDesign['values']): FileDesign => ({
    ...{ formatVersion: 3, title: 't', sheet: 't' },
    values,
  });

  it.each([
    ['at the top', 'M1', (gm: number) => readSheet(alone, design({ ...numbers, 'M1.gm': gm }))],
    [
      'in a block',
      'a.M1',
      (gm: number) =>
        readSheet(inBlock, design({ 'a.M1.L': 5e-7, 'a.M1.W': 1e-5, 'V(y)': 0.9, 'a.M1.gm': gm })),
    ],
  ])('is the one that the design has now, %s', (_where, part, read) => {
    const said = [0.5, 0.9].map((gm) => {
      const { lines, findings } = read(gm);
      expect(findings).toEqual([]);
      return linesIn(evaluateSheet(lines!, table, devices))
        .map(lineText)
        .join(' ');
    });
    for (const line of said) expect(line).toContain(`Lower gm of ${part}.`);
    expect(said).toEqual([
      expect.stringMatching(/gm of .*M1 500\smS\s\//),
      expect.stringMatching(/gm of .*M1 900\smS\s\//),
    ]);
  });
});
