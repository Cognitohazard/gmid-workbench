// What becomes of single entries of a sheet file: which of them are in the result, and what a sweep and
// the exported netlist make of them.

import { m1Of } from './file.fixtures';
import { describe, expect, it } from 'vitest';
import { columnOf } from '../../read';
import type { DeviceTable } from '../../types';
import { countStatements } from '../count';
import { describe as describeItem } from '../describe';
import { evaluateSheet } from '../eval';
import { runSheet, sizedNetlist, sweepSheet } from '../index';
import { table } from '../library.fixtures';
import { solvedValuesIn } from '../types';
import { ota, settings } from './circuits.fixtures';
import { readSheet } from './read';

const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 12, vds: 0.5, vsb: 0, id: 1e-5 };
const sheet = (over: object) => ({ formatVersion: 3, title: 'one', transistors: [M1], ...over });
const linesOf = (file: object) => readSheet(file).lines!;
const run = (file: object, t: DeviceTable = table) =>
  evaluateSheet(linesOf(file), t, undefined, { settings });
/** A choice from 1 to 4 that the sheet leaves open, or that has the value `value`. */
const choice = (name: string, value?: unknown) => ({
  ...{ name, owner: 'choice', range: { min: 1, max: 4 } },
  ...(value === undefined ? {} : { value }),
});

it('withholds a number that rests on a value with a name of the language', () => {
  const params = [{ name: 'not', owner: 'spec', value: 2 }];
  const res = run(sheet({ params, equations: [{ name: 'x', expr: 'not + 1' }] }));
  expect(res.values.x).toBeUndefined();
  expect(res.verdict!.verdict).toBe('undetermined');
});

it('lists every column of the table at the transistor, also one that only an equation knows', () => {
  const { quantities } = table.grid;
  const more = ['ueff', 'k'].map((name) => [name, quantities.get('id')!] as const);
  const wide = { ...table, grid: { ...table.grid, quantities: new Map([...quantities, ...more]) } };
  const res = run(sheet({ equations: [{ name: 'U', expr: 'M1.ueff' }] }), wide);
  const { values } = m1Of(res);
  expect(res.values.U).toBeGreaterThan(0);
  expect(values.ueff).toBe(res.values.U);
  expect(Object.values(values)).toHaveLength(Object.values(m1Of(run(sheet({}))).values).length + 2);
});

it.each([-1, '0/0'])(
  'names a tolerance of %s once, and has no outcome for its requirement',
  (tolPct) => {
    const checks = [{ id: 'c', kind: 'critical', lhs: 'M1.gm', op: '==', rhs: 1, tolPct }];
    const res = runSheet(linesOf(sheet({ checks })), table, undefined, { settings });
    expect(res.checks[0].status).toBe('na');
    expect(res.verdict!.verdict).toBe('undetermined');
    const errors = res.warnings.filter((w) => w.severity === 'error');
    expect(errors.map((w) => w.message)).toEqual([
      `tolPct of requirement c is ${tolPct}. It takes a number of 0 or more.`,
    ]);
  },
);

describe('a component whose value gives no finite number', () => {
  const amplifier = (kind: string, value: unknown) =>
    ota({
      params: [...ota().params!, { name: 'z', owner: 'spec', value: 0 }],
      elements: [{ name: 'X1', kind, between: ['out', 'gnd'], value }],
      checks: [{ id: 'g', kind: 'critical', lhs: 'M1.gm', op: '>=', rhs: 1 }],
    } as Parameters<typeof ota>[0]);
  const errorsIn = (file: object): (string | undefined)[] => {
    const res = runSheet(linesOf(file), table, undefined, { settings });
    const failed = res.items!.find((i) => i.kind === 'sheet' && i.status === 'failed');
    const { lines = [], fixText } = failed ? describeItem(failed, []) : {};
    return [res.verdict!.verdict, ...lines, ...(fixText ? [fixText] : [])];
  };

  it.each([
    ['R', '1/z'],
    ['C', '1/z'],
    ['C', 'sqrt(z - 1)'],
  ])('is an error that names it: %s of %s', (kind, value) => {
    // The values are not those of the design, so the requirement that fails proves nothing.
    expect(errorsIn(amplifier(kind, value))).toEqual([
      'undetermined',
      `The value of component X1 is ${value}, which gives no finite number.`,
      'Change the value of component X1, or a value that it reads.',
    ]);
    expect(errorsIn(amplifier(kind, kind === 'R' ? 1e6 : 1e-12))).toEqual(['non-compliant']);
  });

  it('is named by the path of its block, one time', () => {
    const cell = {
      ...{ formatVersion: 3, title: 'load', ports: ['a'], equations: [], checks: [] },
      params: [{ name: 'k', owner: 'spec', value: 0 }],
      elements: [{ name: 'C1', kind: 'C', between: ['a', 'gnd'], value: '1p/k' }],
    };
    const { params, transistors, ports, imposed } = ota();
    const file = {
      ...{ formatVersion: 3, title: 'two loads', params, transistors, ports, imposed },
      blocks: [
        { name: 'a', ref: 'load', ports: { a: 'out' } },
        { name: 'b', placed: 'a', ports: { a: 'x' } },
      ],
      sheets: [{ name: 'load', sheet: cell }],
    };
    expect(errorsIn(file)).toEqual([
      'undetermined',
      'The value of component a.C1 is 1p/k, which gives no finite number.',
      'Change the value of component a.C1, or a value that it reads.',
    ]);
  });
});

it('gives the values that the tool found, with the node voltages', () => {
  const file = ota();
  const found = solvedValuesIn(run(file));
  expect(Object.keys(found)).toContain('V(tail)');
  expect(found['V(tail)']).toBe(run(file).values['V(tail)']);
});

it('sets the gate voltage of a diode-connected transistor by its typed drain-source voltage', () => {
  const file = (over: object) => ({
    ...{ formatVersion: 3, title: 'diode', imposed: { vdd: 1.8 } },
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'd'], value: 1e-5 }],
    transistors: [{ name: 'M1', type: 'n', d: 'd', g: 'd', s: 'gnd', b: 'gnd', L: 5e-7, ...over }],
  });
  const [byDrain, byGate] = [{ vds: 0.6 }, { vgs: 0.6 }].map((x) => run(file(x)));
  expect(byDrain.verdict!.verdict).toBe('compliant');
  expect(byDrain.values['V(d)']).toBeCloseTo(0.6, 12);
  expect(byDrain.values).toEqual(byGate.values);
});

/** The lines of what a sheet file fails for, with the last advice of each item. */
const failedIn = (file: object, t: DeviceTable = table): string[] => {
  const res = runSheet(linesOf(file), t, undefined, { settings });
  return [res, ...(res.rangeEnds ?? [])]
    .flatMap(({ items = [] }) => items)
    .filter((i) => i.status === 'failed')
    .flatMap((i) => {
      const { lines, fixText } = describeItem(i, []);
      return fixText ? [...lines, fixText] : lines;
    });
};

describe('a sheet for one transistor without nodes', () => {
  const alone = (required: object, L: number | 'find' = 'find') =>
    sheet({
      params: [{ name: 'L', owner: 'choice', value: L }],
      transistors: [{ ...M1, L: 'L' }],
      equations: [{ name: 'a0', expr: 'M1.gm/M1.gds' }],
      required,
    });

  it.each([['a0'], ['M1.gm/M1.gds']])('finds a value from %s', (name) => {
    const run = (file: object) => runSheet(linesOf(file), table, undefined, { settings });
    const { a0 } = run(alone({}, 1e-6)).values;
    const res = run(alone({ [name]: a0 }));
    expect(res.verdict!.verdict).toBe('compliant');
    expect(res.values.L).toBe(1e-6);
    expect(res.values.a0).toBeCloseTo(a0, 9);
    expect(res.warnings).toEqual([]);
  });

  it('has no node whose voltage it can require', () => {
    expect(failedIn(alone({ 'V(out)': 0.5 }))[1]).toBe(
      'A requirement names V(out), and the sheet has no node out.',
    );
  });
});

it('calculates a block with a circuit that has no ports', () => {
  const nodes = { d: 'd', g: 'g', s: 'gnd', b: 'gnd' };
  const stage = {
    ...{ formatVersion: 3, title: 'stage', imposed: { d: 1, g: 0.6 } },
    transistors: [{ name: 'M1', type: 'n', ...nodes, L: 5e-7, W: 1e-6 }],
  };
  const blocks = [{ name: 'b', ref: 'stage' }];
  const file = {
    ...{ formatVersion: 3, title: 'top', blocks, sheets: [{ name: 'stage', sheet: stage }] },
  };
  expect(run(file).verdict!.verdict).toBe('compliant');
  expect(failedIn(file)).toEqual([]);
});

describe('a requirement on a column that only the table has', () => {
  const { quantities } = table.grid;
  const bump = columnOf(table.grid, 'id')!.map(() => 0.2);
  const wide = {
    ...table,
    grid: { ...table.grid, quantities: new Map([...quantities, ['bump', bump] as const]) },
  };
  const requires = (left: string) =>
    sheet({
      params: [{ name: 'g', owner: 'choice', value: 'find', range: { min: 5, max: 20 } }],
      transistors: [{ ...M1, gm_id: 'g' }],
      required: { [left]: 0.3 },
    });

  it('is met like any other', () => {
    const res = run(requires('M1.vgs - M1.bump'), wide);
    expect(res.verdict!.verdict).toBe('compliant');
    expect(m1Of(res).values.vgs).toBeCloseTo(0.5, 6);
  });

  it('names a column that the table does not have', () => {
    expect(failedIn(requires('M1.vgs - M1.bmp'), wide).slice(1, 3)).toEqual([
      'M1.vgs - M1.bmp reads M1.bmp, and M1 has no quantity or table column of that name.',
      'Load a table with that column, or change M1.vgs - M1.bmp.',
    ]);
  });

  it('is no mistake while the table is not known', () => {
    expect(countStatements(linesOf(requires('M1.vgs - M1.bump'))).unread).toEqual([]);
  });
});

it.each([
  ['min', 'C1 || C2', 'The low end of C is C1 || C2.', 'so write C1 + C2.'],
  ['max', 'C1 || C2', 'The high end of C is C1 || C2.', 'so write C1 + C2.'],
  ['max', '2*(C2', 'The high end of C is 2*(C2, which has a syntax error.', 'Correct the high end'],
])('names the %s of an operating range that is %s', (end, written, line, advice) => {
  const value = (name: string, over = {}) => ({
    name,
    owner: 'spec',
    value: 1e-12,
    unit: 'F',
    ...over,
  });
  const params = [value('C1'), value('C2'), value('C', { operatingRange: { [end]: written } })];
  const [first, second] = failedIn(sheet({ params }));
  expect(first).toBe(line);
  expect(second).toContain(advice);
});

describe('a sweep of a choice', () => {
  const y = { equations: [{ name: 'y', expr: 'k*2' }] };
  const checks = [{ id: 'c', kind: 'critical', lhs: 'y', op: '>=', rhs: 5 }];
  const swept = (file: object, name: string) => sweepSheet(linesOf(file), name, table, 4);

  it.each([['with a range alone'], ['with a value', 2]] as [string, number?][])(
    'gives a verdict at each step: %s',
    (_, value) => {
      const res = swept(sheet({ ...y, params: [choice('k', value)], checks }), 'k');
      expect(res.verdicts).toEqual(['non-compliant', 'non-compliant', 'compliant', 'compliant']);
    },
  );

  it('has no verdict but undetermined while another choice is still to set', () => {
    const res = swept(sheet({ ...y, params: [choice('k'), choice('other')] }), 'k');
    expect(new Set(res.verdicts)).toEqual(new Set(['undetermined']));
  });

  it('has no step for a value that the tool finds', () => {
    const file = sheet({ ...y, params: [choice('k', 'find')], required: { y: 6 } });
    expect(run(file).values.k).toBeCloseTo(3, 9);
    expect(swept(file, 'k')).toMatchObject({ x: [], none: 'found' });
  });

  it('takes its ends from the caller where the value is typed, or says that there are none', () => {
    const k = { name: 'k', owner: 'choice', value: 2 };
    const lines = linesOf(sheet({ ...y, params: [k], checks }));
    const between = (ends?: { min: number; max: number }) =>
      sweepSheet(lines, 'k', table, 3, undefined, { ends });
    expect(between()).toMatchObject({ x: [], none: 'no-ends' });
    expect(between({ min: 3, max: 3 })).toMatchObject({ x: [], none: 'no-ends' });
    expect(between({ min: 1, max: 4 })).toMatchObject({
      x: [1, 2.5, 4],
      verdicts: ['non-compliant', 'compliant', 'compliant'],
    });
    expect(between({ min: 1, max: 4 })).not.toHaveProperty('none');
    expect(swept(sheet(y), 'other')).toMatchObject({ x: [], none: 'no-value' });
  });
});

describe('the exported netlist', () => {
  it('writes the names of an equation as the sheet does', () => {
    const equations = [{ name: 'A', expr: 'M1.gm/M1.gds' }];
    const file = ota({ equations });
    const { figures } = sizedNetlist(linesOf(file), run(file));
    expect(figures).toMatchObject([{ name: 'A', expr: 'M1.gm/M1.gds' }]);
  });

  it('gives the reason where the sheet has no nodes', () => {
    expect(sizedNetlist(linesOf(sheet({})), run(sheet({}))).noCircuit).toBe(
      'No part of the sheet has nodes, so there is no circuit to write. ' +
        'Give each transistor and each component its nodes.',
    );
  });
});
