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
    const [law, closest, range, table, ...proof] = reasonOf(run(ota({ imposed: low })));
    expect(law).toBe('No V(tail) meets V(tail) = V(inp) − V_GS of transistor M1.');
    expect(closest).toMatch(
      /^It is closest at V\(tail\) = 0 V, where M1 needs a V_GS of 0\.5\d* V and gets 0\.45 V\.$/,
    );
    expect(range).toBe('It searched from 0 V to 0.9 V, all that node tail can take.');
    expect(table).toMatch(
      /^Above 0\.\d+ V, V_DS of transistor M1 is below 0 V, and its table starts there\.$/,
    );
    expect(proof).toEqual([
      expect.stringMatching(
        /^With V\(tail\) from 0\.\d+ V to 0\.9 V, transistor M1 is outside its region\.$/,
      ) as string,
      'In the rest of the range, the difference is never zero, so no solution exists.',
    ]);
  });

  it("is Kirchhoff's current law at a node", () => {
    const lines = reasonOf(run(loaded(0.45, 1e-3)));
    expect(lines).toEqual([
      'The tool found no V(out) that meets KCL at node out.',
      expect.stringMatching(
        /^It is closest at V\(out\) = 1\.5 V, where 40\.\d times as much current enters node out as leaves it\.$/,
      ) as string,
      'It searched from 0 V to 1.8 V, all that node out can take.',
      'Above 1.5 V, V_DS of transistor M1 is past the end of its table.',
      'Change a size or a current at node out.',
    ]);
    expect(reasonOf(run(loaded(0.2, 1e-3)))[1]).toMatch('over 1000 times as much');
  });

  it('is a line of the file, with its number in the unit of the other side', () => {
    const range = { min: 1e-6, max: 2e-5 };
    const tail = { name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range };
    const res = run(ota({ params: [tail], required: { 'M1.id*1.5': 2e-5 } }));
    expect(reasonOf(res)).toEqual([
      'The tool found no I_tail that meets M1.id*1.5 = 20 µA.',
      expect.stringMatching(
        /^It is closest at I_tail = 20 µA, where M1\.id\*1\.5 is 15 µA\.$/,
      ) as string,
      'The tool read 17 values from 1 µA to 20 µA, the range of I_tail in the sheet.',
      'Widen the range of I_tail.',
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
      'The tool could not calculate the circuit at any V(out) that it tried, from 0 V to 1.8 V.',
      expect.stringMatching(
        /^At V\(out\) = 0\.9 V, I_D of transistor M1 is 1 A, and its table ends at \S+ mA\.$/,
      ) as string,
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
      'The tool found no V(tail) that meets V(tail) = V(inp) − V_GS of transistor M1.',
      expect.stringMatching(
        /^It is closest at V\(tail\) = 0 V, where M1 needs a V_GS of /,
      ) as string,
      'It searched from 0 V to 0.9 V, all that node tail can take.',
      expect.stringMatching(/, V_DS of transistor M1 is below 0 V, and its table /) as string,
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
    expect(lines[0]).toBe('The tool found no V(out) that meets KCL at node out.');
    expect(lines).toContain('It searched from 0 V to 1.8 V, all that node out can take.');
    expect(lines).toContain('Change a size or a current at node out.');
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
      'The tool found no I_d that meets KCL at node out.',
      expect.stringMatching(/ times as much current leaves node out as enters it\.$/) as string,
      'The tool read 17 values from 0.1 µA to 1 µA, the range of I_d in the sheet.',
      'Widen the range of I_d.',
    ]);
    const [line, closest] = reasonOf(above({ 'a.M1.id*1.5': 2e-5 }));
    expect(line).toBe('The tool found no V(o) that meets a.M1.id*1.5 = 20 µA.');
    expect(closest).toMatch(
      /^It is closest at V\(o\) = 0 V, where a\.M1\.id\*1\.5 is 23\.\d µA\.$/,
    );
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
      )[0];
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
    ['at the top', 'M1.gm', (gm: number) => readSheet(alone, design({ ...numbers, 'M1.gm': gm }))],
    [
      'in a block',
      'a.M1.gm',
      (gm: number) =>
        readSheet(inBlock, design({ 'a.M1.L': 5e-7, 'a.M1.W': 1e-5, 'V(y)': 0.9, 'a.M1.gm': gm })),
    ],
  ])('is the one that the design has now, %s', (_where, name, read) => {
    const said = [0.5, 0.9].map((gm) => {
      const { lines, findings } = read(gm);
      expect(findings).toEqual([]);
      return linesIn(evaluateSheet(lines!, table, devices))
        .map(lineText)
        .join(' ');
    });
    for (const line of said) expect(line).toContain(`Change ${name} to a value from `);
    expect(said).toEqual([
      expect.stringMatching(/gm of transistor .*M1 is 0\.5\sS\./),
      expect.stringMatching(/gm of transistor .*M1 is 0\.9\sS\./),
    ]);
  });
});
