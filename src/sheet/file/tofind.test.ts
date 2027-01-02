// A value that a sheet file leaves to the tool: how it is found, and the lists that tell such a value from
// one that the designer types.

import { describe, expect, it } from 'vitest';
import { typedAxisReads } from '../axisreads';
import { lineText, verdictReason } from '../describe';
import { evaluateSheet } from '../eval';
import { table } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { devicePropertySensitivities } from '../properties';
import { namedResults } from '../sensitivity';
import { choiceKnobs, solvedValuesIn, type SheetResult } from '../types';

import { apart, ota, settings } from './circuits.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

const linesOf = (file: object): LinedSheet => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return lines!;
};
const run = (lines: LinedSheet): SheetResult =>
  evaluateSheet(lines, table, undefined, { settings });

const find = (name: string, unit?: string) => ({
  name,
  owner: 'choice',
  value: 'find',
  ...(unit ? { unit } : {}),
});
const I_tail = ota().params![0];
const withPair = (sizes: object) =>
  ota().transistors!.map((t) => (/^M[12]$/.test(t.name) ? { ...t, ...sizes } : t));

describe('a value to find', () => {
  const lines = linesOf(
    ota({
      params: [I_tail, find('L_in', 'm')],
      transistors: withPair({ L: 'L_in' }),
      required: { L_in: 1e-6 },
    }),
  );
  const res = run(lines);

  it('is a result, and not a value of the designer', () => {
    expect(namedResults(lines).map(({ name }) => name)).toContain('L_in');
    expect(solvedValuesIn(res).L_in).toBeCloseTo(1e-6, 12);
    expect(choiceKnobs(lines).map(({ name }) => name)).toEqual(['I_tail']);
    expect(typedAxisReads(lines).map(({ param }) => param)).not.toContain('L_in');
  });

  it('stays while a property of a transistor moves', () => {
    const view = devicePropertySensitivities(lines, table, undefined, { settings });
    expect(view.refused.map(({ name }) => name)).toContain('L_in');
  });
});

/** A sheet of equations, with no circuit: `p` from 0 to 10, and what it requires. */
const budget = (over: object): object => ({
  formatVersion: 3,
  title: 'budget',
  params: [{ ...find('p'), range: { min: 0, max: 10 } }],
  equations: [],
  checks: [],
  ...over,
});
const two = [find('p'), find('q')].map((x) => ({ ...x, range: { min: 0, max: 10 } }));
const square = [{ name: 'B', expr: 'p^2' }];
const BUDGETS: Record<string, { over: object; found: Record<string, number> }> = {
  'its value': { over: { required: { p: 5 } }, found: { p: 5 } },
  'a multiple of it': { over: { required: { 'p*2': 10 } }, found: { p: 5 } },
  'an equation of it': { over: { equations: square, required: { B: 9 } }, found: { p: 3 } },
  'two statements about two values': {
    over: { params: two, required: { 'p + q': 7, 'p - q': 1 } },
    found: { p: 4, q: 3 },
  },
  'two statements that need a search': {
    over: { params: two, equations: square, required: { B: 'q + 13', 'p - q': 1 } },
    found: { p: 4, q: 3 },
  },
};

describe.each(Object.entries(BUDGETS))('a sheet with no circuit that requires %s', (_, x) => {
  const inner = budget(x.over);
  const { formatVersion } = inner as FileSheet;
  const outer = {
    ...{ formatVersion, title: 'top', equations: [], checks: [] },
    blocks: [{ name: 'a', ref: 'budget' }],
    sheets: [{ name: 'budget', sheet: inner }],
  };
  it.each([
    ['at the top', inner, ''],
    ['in a block', outer, 'a.'],
  ])('finds each value %s', (_where, file, at) => {
    const lines = linesOf(file);
    const res = run(lines);
    expect(res.verdict!.verdict).toBe('compliant');
    const found = solvedValuesIn(res);
    for (const [name, value] of Object.entries(x.found))
      expect(apart(found[`${at}${name}`], value), name).toBeLessThan(1e-9);
  });
});

it('finds the gm/ID of a transistor that stands on no node', () => {
  const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'p', id: 1e-5, vds: 0.5, vsb: 0 };
  const params = [{ ...find('p'), range: { min: 5, max: 20 } }];
  const res = run(linesOf(budget({ params, transistors: [M1], required: { 'M1.gm': 1.5e-4 } })));
  expect(res.verdict!.verdict).toBe('compliant');
  expect(res.values.p).toBeCloseTo(15, 9);
});

it('says that nothing gives a value that no statement reads, where the sheet has no circuit', () => {
  const { verdict, items } = run(linesOf(budget({})));
  expect(verdict!.verdict).toBe('undetermined');
  expect(verdictReason(verdict!, items!).map(lineText)[1]).toMatch(/^No statement gives p/);
});

describe('a value beside numbers of its own size', () => {
  const from = (name: string, min: number, max: number) => ({ ...find(name), range: { min, max } });
  const half = (size: number) =>
    budget({
      params: [from('c', 0, size)],
      equations: [{ name: 'a', expr: `0.2*${size} - 0.5*c` }],
      required: { c: 'a' },
    });

  it.each([1, 1e-3, 1e-6, 1e-9, 1e-12, 1e-14])('is found where its range ends at %s', (size) => {
    const res = run(linesOf(half(size)));
    expect(res.verdict!.verdict).toBe('compliant');
    expect(res.values.c / size).toBeCloseTo(0.2 / 1.5, 6);
  });

  it('is found for a capacitor that its own load makes larger', () => {
    const C2 = { name: 'C2', expr: '0.1*Cc' };
    const need = { name: 'need', expr: '0.22*(2e-12 + C2)' };
    const params = [from('Cc', 1e-13, 5e-12)];
    const res = run(linesOf(budget({ params, equations: [C2, need], required: { Cc: 'need' } })));
    expect(res.verdict!.verdict).toBe('compliant');
    expect(res.values.Cc / 0.44e-12).toBeCloseTo(1 / (1 - 0.022), 6);
  });

  it.each([
    ['in a typed range', from('g', 5, 20)],
    ['without a typed range', find('g')],
  ])('is found from a share of the gate capacitance %s', (_, g) => {
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'g', id: 1e-5, vds: 0.5, vsb: 0 };
    const share = { name: 'k', expr: 'M1.cgg/(M1.cgg + 1e-14)' };
    const params = [g];
    const res = run(
      linesOf(budget({ params, transistors: [M1], equations: [share], required: { k: 0.6 } })),
    );
    expect(res.verdict!.verdict).toBe('compliant');
    expect(res.values.k).toBeCloseTo(0.6, 6);
  });

  it('is not given by a statement that holds for each number', () => {
    const equations = [{ name: 'a', expr: '2*c' }];
    const file = budget({ params: [from('c', 0, 1e-12)], equations, required: { a: '2*c' } });
    expect(run(linesOf(file)).verdict!.verdict).toBe('undetermined');
  });
});
