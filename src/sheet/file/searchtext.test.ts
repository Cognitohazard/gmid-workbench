// Why the tool finds no value: the reasons that a sheet file gives name the circuit and the lines of the
// file. They never use a word of the calculation, or a name that only its expressions have.

import { describe, expect, it } from 'vitest';
import { converted, ota, wired, withoutMirrorBias } from './circuits.fixtures';
import type { FileSheet } from './form';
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
import { evaluateLines } from '../eval';
import { libraryEntries, table } from '../library.fixtures';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import type { Item } from '../states';
import type { SheetResult } from '../types';

const tables: Record<string, typeof table> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const run = (file: FileSheet, settings: Partial<Settings> = {}): SheetResult =>
  evaluateLines(readSheet(file).lines!, table, devices, {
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
    const [law, range, table, first, , end] = reasonOf(run(ota({ imposed: low })));
    expect(law).toBe('No value of V(tail) meets V(tail) = V(inp) − V_GS of M1.');
    expect(range).toBe(
      'The tool searched from 0 V to 0.9 V, the whole range that node tail can take.',
    );
    expect(table).toMatch(
      /^Above 0\.\d+ V, the drain-source voltage of transistor M1 is below 0 V, where its table starts\.$/,
    );
    expect(first).toMatch(
      /^At V\(tail\) = 0 V, V\(inp\) − V\(tail\) is 0\.45 V, and V_GS of M1 is 0\.5\d* V\.$/,
    );
    expect(end).toBe('This does not prove that no design exists.');
  });

  it("is Kirchhoff's current law at a node", () => {
    const lines = reasonOf(run(loaded(0.45, 1e-3)));
    expect(lines[0]).toBe('No value of V(out) meets KCL at node out.');
    expect(lines[3]).toMatch(
      /^At V\(out\) = 0 V, 64\.\d times as much current enters node out as leaves it\.$/,
    );
    expect(reasonOf(run(loaded(0.2, 1e-3)))[3]).toMatch('more than 1000 times as much');
  });

  it('is a line of the file, with its number in the unit of the other side', () => {
    const range = { min: 1e-6, max: 1e-5 };
    const tail = { name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range };
    const res = run(ota({ params: [tail], required: { 'M1.id*1.5': 2e-5 } }));
    expect(reasonOf(res)).toEqual([
      'No value of I_tail meets M1.id*1.5 = 20 µA.',
      'The tool searched from 1 µA to 10 µA, the range of I_tail in the sheet.',
      expect.stringMatching(
        /^At I_tail = 1 µA, M1\.id\*1\.5 and 20 µA differ by 19\.\d µA\.$/,
      ) as string,
      expect.stringMatching(
        /^At I_tail = 10 µA, M1\.id\*1\.5 and 20 µA differ by 12\.\d µA\.$/,
      ) as string,
      'This does not prove that no design exists.',
      'Widen the range of I_tail.',
    ]);
  });

  it('is what stops the calculation where it has no number at any voltage', () => {
    const follower = sheet({
      ports: ['vdd', 'in', 'out'],
      imposed: { vdd: 1.8, in: 0.9 },
      transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, W: 1e-5 }],
      elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1 }],
    } as Partial<FileSheet>);
    expect(reasonOf(run(follower)).slice(0, 4)).toEqual([
      'V(out) has to meet V(out) = V(in) − V_GS of M1.',
      'The tool searched from 0 V to 1.8 V.',
      'It cannot calculate the circuit at any value that it tried.',
      'At V(out) = 0 V, transistor M1 asks for a drain-source voltage of 1.8 V.',
    ]);
  });

  it('is the limit of the calculations', () => {
    const file = ota({
      required: { 'V(out)': 'V(x)' },
      transistors: withoutMirrorBias(ota()),
    });
    expect(reasonOf(run(file, { solveEvaluations: 100 }))[0]).toBe(
      'The tool stopped after 100 calculations, because it reached its limit.',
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
    for (const { path, doc } of libraryEntries()) {
      const file = DAMAGES[damage](converted(path, doc));
      const texts = linesIn(run(file)).map(lineText);
      count += texts.length;
      // The calculation has M1__gm for M1.gm, and V_x for the voltage of a node x.
      const own = JSON.stringify(file);
      const isUnknown = (symbol: string): boolean => !own.includes(symbol);
      for (const text of texts)
        if (
          /\bengine\b|\bconstraint\b|\w__\w/.test(text) ||
          (text.match(/\bV_\w+/g) ?? []).some((v) => v !== 'V_GS' && isUnknown(v))
        )
          wrong.push(`${path}: ${text}`);
    }
    expect(wrong).toEqual([]);
    expect(count).toBeGreaterThan(0);
  });
});
