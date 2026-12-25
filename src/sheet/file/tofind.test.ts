// A value that a sheet file leaves to the tool: what a script that sets it gets back, and the lists that
// tell such a value from one that the designer types.

import { describe, expect, it } from 'vitest';
import { typedAxisReads } from '../axisreads';
import { lineText, standardProblems, verdictReason } from '../describe';
import { evaluateLines } from '../eval';
import { table } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { devicePropertySensitivities } from '../properties';
import { namedResults } from '../sensitivity';
import { axisEligible, choiceKnobs, solvedValuesIn, type SheetResult } from '../types';
import { validateSheet } from '../validate';
import { apart, ota, settings } from './circuits.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

const linesOf = (file: object): LinedSheet => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return lines!;
};
const run = (lines: LinedSheet, imposed?: Record<string, number>): SheetResult =>
  evaluateLines(lines, table, undefined, { settings, ...(imposed ? { imposed } : {}) });
const imposedWarnings = ({ warnings }: SheetResult): string[] =>
  warnings.filter(({ rule }) => rule === 'sheet-imposed').map(({ message }) => message);

const wordProblems = (messages: string[]): string[] =>
  messages.flatMap((m) => m.split(/(?<=\.) /).flatMap(standardProblems));

const find = (name: string, unit?: string) => ({
  name,
  owner: 'choice',
  value: 'find',
  ...(unit ? { unit } : {}),
});
const I_tail = ota().params![0];
const withPair = (sizes: object) =>
  ota().transistors!.map((t) => (/^M[12]$/.test(t.name) ? { ...t, ...sizes } : t));

/** The OTA with one value to find, the number that a script sets it to, and its words. */
const CASES: Record<string, { file: FileSheet; name: string; to: number; said: string }> = {
  'a parameter that the circuit does not read': {
    file: ota({ params: [I_tail, find('p')], required: { p: 5 } }),
    name: 'p',
    to: 3,
    said: 'p to 3',
  },
  'a length': {
    file: ota({
      params: [I_tail, find('L_in', 'm')],
      transistors: withPair({ L: 'L_in' }),
      required: { L_in: 1e-6 },
    }),
    name: 'L_in',
    to: 5e-7,
    said: 'L_in to 500\u00a0nm',
  },
  'a current': {
    file: ota({ params: [find('I_tail', 'A')], required: { 'M3.id': 1e-5 } }),
    name: 'I_tail',
    to: 3e-5,
    said: 'I_tail to 30\u00a0µA',
  },
  'a gate voltage': {
    file: ota({
      params: [I_tail, find('V_cm', 'V')],
      imposed: { ...ota().imposed!, inp: 'V_cm', inn: 'V_cm' },
      required: { 'V(tail)': 0.25 },
    }),
    name: 'V_cm',
    to: 0.95,
    said: 'V_cm to 0.95\u00a0V',
  },
};

/** A sheet as a block of a sheet that gives it the same supply and inputs. */
const asBlock = ({ imposed = {}, ...inner }: FileSheet): object => {
  const outside = Object.fromEntries(
    Object.entries(imposed).filter(([, v]) => typeof v === 'number'),
  );
  const own = Object.fromEntries(Object.entries(imposed).filter(([, v]) => typeof v !== 'number'));
  const ports = (inner.ports ?? []).filter((p) => p in outside);
  return {
    formatVersion: 3,
    title: 'top',
    imposed: outside,
    blocks: [{ name: 'a', ref: 'ota', ports: Object.fromEntries(ports.map((p) => [p, p])) }],
    sheets: [{ name: 'ota', sheet: { ...inner, ports, imposed: own } }],
    equations: [],
    checks: [],
  };
};

describe.each(Object.entries(CASES))('%s that a script sets', (_, { file, name, to, said }) => {
  it.each([
    ['at the top', file, name, name],
    ['in a block', asBlock(file), `a.${name}`, `${name} in block a`],
  ])('reads undetermined and says which value, %s', (_where, sheet, path, reason) => {
    const lines = linesOf(sheet);
    const free = run(lines);
    expect(free.verdict!.verdict).toBe('feasible');
    expect(imposedWarnings(free)).toEqual([]);

    const res = run(lines, { [path]: to });
    expect(solvedValuesIn(res)[path]).toBe(to);
    expect(res.verdict!.verdict).toBe('undetermined');
    expect(res.verdict!.imposed).toMatchObject([{ path: path === name ? [] : ['a'], name }]);
    expect(lineText(verdictReason(res.verdict!, res.items!)[0])).toBe(
      `${reason} is imposed and not solved.`,
    );
    const warnings = imposedWarnings(res);
    expect(warnings).toEqual([
      `The script sets ${path === name ? '' : 'a.'}${said}, so no search ran for it. The tool did ` +
        `not check what the sheet requires of it, and the verdict is undetermined.`,
    ]);
    expect(wordProblems(warnings)).toEqual([]);
  });

  it('gives the same design where the script sets the value that the tool found', () => {
    const lines = linesOf(file);
    const free = run(lines);
    const again = run(lines, solvedValuesIn(free));
    for (const [at, value] of Object.entries(free.values))
      expect(apart(again.values[at], value), at).toBeLessThan(1e-6);
  });
});

it('says that it did not use a number for a voltage that needs no search', () => {
  const file = ota({
    imposed: { ...ota().imposed!, inp: 'find' },
    required: { 'V(out)': 0.9 },
  });
  const lines = linesOf(file);
  const res = run(lines, { 'V(inp)': 0.95 });
  expect(res.values['V(inp)']).toBe(run(lines).values['V(inp)']);
  expect(imposedWarnings(res)).toEqual([
    'The script sets V(inp) to 0.95, and the tool did not use this value. A script can set a ' +
      'parameter that the tool finds, or a node voltage that it searches for.',
  ]);
  expect(wordProblems(imposedWarnings(res))).toEqual([]);
});

describe('a value to find', () => {
  const lines = linesOf(CASES['a length'].file);
  const res = run(lines);

  it('is a result, and not a value of the designer', () => {
    expect(namedResults(lines, res).map(({ name }) => name)).toContain('L_in');
    expect(solvedValuesIn(res).L_in).toBeCloseTo(1e-6, 12);
    expect(choiceKnobs(lines).map(({ name }) => name)).toEqual(['I_tail']);
    expect(typedAxisReads(lines).map(({ param }) => param)).not.toContain('L_in');
  });

  it('cannot be an end of the operating range', () => {
    const L_in = lines.params.find((p) => p.name === 'L_in')!;
    expect(axisEligible(L_in)).toBe(false);
    const said = validateSheet({
      ...lines,
      operatingAxes: [{ param: 'L_in', lo: '5e-7', hi: '1e-6' }],
    });
    expect(said.map(({ message }) => message)).toEqual([
      'the operating axis "L_in" moves a param the engine solves — the solve would discard it',
    ]);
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
    expect(res.verdict!.verdict).toBe('feasible');
    const found = solvedValuesIn(res);
    for (const [name, value] of Object.entries(x.found))
      expect(apart(found[`${at}${name}`], value), name).toBeLessThan(1e-9);
  });
});

it('finds the gm/ID of a transistor that stands on no node', () => {
  const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'p', id: 1e-5, vds: 0.5, vsb: 0 };
  const params = [{ ...find('p'), range: { min: 5, max: 20 } }];
  const res = run(linesOf(budget({ params, transistors: [M1], required: { 'M1.gm': 1.5e-4 } })));
  expect(res.verdict!.verdict).toBe('feasible');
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
    expect(res.verdict!.verdict).toBe('feasible');
    expect(res.values.c / size).toBeCloseTo(0.2 / 1.5, 6);
  });

  it('is found for a capacitor that its own load makes larger', () => {
    const C2 = { name: 'C2', expr: '0.1*Cc' };
    const need = { name: 'need', expr: '0.22*(2e-12 + C2)' };
    const params = [from('Cc', 1e-13, 5e-12)];
    const res = run(linesOf(budget({ params, equations: [C2, need], required: { Cc: 'need' } })));
    expect(res.verdict!.verdict).toBe('feasible');
    expect(res.values.Cc / 0.44e-12).toBeCloseTo(1 / (1 - 0.022), 6);
  });

  it('is found from a share of the gate capacitance', () => {
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'g', id: 1e-5, vds: 0.5, vsb: 0 };
    const share = { name: 'k', expr: 'M1.cgg/(M1.cgg + 1e-14)' };
    const params = [from('g', 5, 20)];
    const res = run(
      linesOf(budget({ params, transistors: [M1], equations: [share], required: { k: 0.6 } })),
    );
    expect(res.verdict!.verdict).toBe('feasible');
    expect(res.values.k).toBeCloseTo(0.6, 6);
  });

  it('is not given by a statement that holds for each number', () => {
    const equations = [{ name: 'a', expr: '2*c' }];
    const file = budget({ params: [from('c', 0, 1e-12)], equations, required: { a: '2*c' } });
    expect(run(linesOf(file)).verdict!.verdict).toBe('undetermined');
  });
});
