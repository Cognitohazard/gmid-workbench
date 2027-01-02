import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import { lineText, runSheet, sweepOf, sweepSheet, verdictReason, type SweepSample } from '..';
import type { LinedSheet } from '../lines';
import type { SheetResult } from '../types';
import { sheetSensitivities } from '../sensitivity';
import { apart, wired } from './circuits.fixtures';
import { linesOfFile, sought } from './file.fixtures';
import type { FileSheet } from './form';

const table = generateDemoDevice({
  lengths: [1.8e-7, 5e-7, 1e-6, 2e-6],
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});

const run = (file: FileSheet): SheetResult => runSheet(linesOfFile(file), table);
const reason = (res: SheetResult): string[] =>
  res.verdict ? verdictReason(res.verdict, res.items).map(lineText) : [];
/** What a result says of the values that it did not take. */
const others = (res: SheetResult): string[] =>
  res.warnings.filter((w) => w.rule === 'sheet-other-value').map((w) => w.message);

/** A transistor with its load resistor. The power in the transistor is 12 µW at 8.83 µA, where V(out) is
 *  1.36 V, and at 27.2 µA, where it is 0.442 V. */
const loaded = (over: Partial<FileSheet> = {}): FileSheet => ({
  formatVersion: 3,
  title: 'transistor with a load resistor',
  params: [sought('I1', 2e-6, 3.5e-5, 'A')],
  ports: ['in'],
  imposed: { vdd: 1.8, in: 'find' },
  transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, gm_id: 10, id: 'I1' }],
  elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 5e4 }],
  equations: [{ name: 'P1', expr: 'V(out)*M1.id', unit: 'W' }],
  required: { P1: 1.2e-5 },
  ...over,
});
const LOWER = 8.834849e-6;
const HIGHER = 2.7165151e-5;

const limit = (
  lhs: string,
  op: '<=' | '>=',
  rhs: number | string,
  kind: 'critical' | 'advisory' = 'critical',
): NonNullable<FileSheet['checks']>[number] => ({ id: `${lhs} limit`, kind, lhs, op, rhs });

describe('of two values that meet the same target', () => {
  it('takes the one at which the critical requirements hold', () => {
    const res = run(loaded({ checks: [limit('V(out)', '<=', 1)] }));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-6);
    expect(others(res)).toEqual([
      '8.83\u00a0µA meets P1 too, but V(out) is 1.36\u00a0V there, and its limit is 1\u00a0V.',
    ]);
  });

  it('takes the closest one where neither passes, and the line says what the other one misses', () => {
    const res = run(loaded({ checks: [limit('V(out)', '<=', 0.3)] }));
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-6);
    expect(others(res)).toEqual([
      '8.83\u00a0µA meets P1 too, but V(out) is 1.36\u00a0V there, and its limit is 0.3\u00a0V.',
    ]);
  });

  it('names the same requirement in each order of the sheet, where the value misses two', () => {
    const checks = [limit('V(out)', '<=', 1), limit('M1.id', '>=', 2e-5)];
    const line = (sheet: typeof checks) => others(run(loaded({ checks: sheet })));
    expect(line(checks)).toEqual([expect.stringContaining('its limit is 20\u00a0µA')]);
    expect(line([...checks].reverse())).toEqual(line(checks));
  });

  it('does not count an advisory requirement', () => {
    const res = run(loaded({ checks: [limit('V(out)', '<=', 1, 'advisory')] }));
    expect(apart(res.values.I1, LOWER)).toBeLessThan(1e-6);
    expect(others(res)).toEqual(['27.2\u00a0µA meets P1 too. Narrow the range to take it.']);
  });

  it('takes it also while another value is left to set', () => {
    const open = { name: 'y', expr: 'Q*2' };
    const file = loaded({ checks: [limit('V(out)', '<=', 1)] });
    const res = run({
      ...file,
      params: [...(file.params ?? []), { name: 'Q', owner: 'choice' }],
      equations: [...(file.equations ?? []), open],
    } as FileSheet);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-6);
  });

  it('leaves the sheet undetermined where the one that misses nothing leaves something without a number', () => {
    const y = { name: 'y', expr: 'sqrt(V(out) - 1)', unit: 'V' };
    const file = loaded({ checks: [limit('V(out)', '<=', 1)] });
    const res = run({ ...file, equations: [...(file.equations ?? []), y] });
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-6);
  });

  it('gives the same value as a run that is one of many, which has no table error', () => {
    const file = loaded({ checks: [limit('V(out)', '<=', 1)] });
    const trial = runSheet(linesOfFile(file), table, undefined, { trial: true });
    expect(trial.values).toEqual(run(file).values);
  });

  it('keeps the value of the design in each step of a choice', () => {
    const R = { name: 'R', owner: 'choice', value: 5e4, unit: 'Ω' };
    const file = loaded();
    const changesFor = (max: number): number[] => {
      const sheet = linesOfFile({
        ...file,
        params: [...(file.params ?? []), R],
        elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 'R' }],
        checks: [limit('V(out)', '<=', max)],
      } as FileSheet);
      const [{ checks }] = sheetSensitivities(sheet, table, undefined, { params: ['R'] });
      return [checks[0].more.delta, checks[0].less.delta];
    };
    // At the higher current, V(out) is 0.4417 V, and it rises where the resistor is smaller.
    const [near, far] = [changesFor(0.442), changesFor(1)];
    for (const [i, x] of near.entries()) expect(x).toBeCloseTo(far[i], 6);
  });
});

/** A transistor at a fixed current, and a value x that follows from its gds: `expr` is zero there. */
const valued = (expr: string, checks: FileSheet['checks'] = [], max = 5): FileSheet =>
  loaded({
    params: [
      { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V', operatingRange: { min: 1.7, max: 1.9 } },
      { name: 'I1', owner: 'choice', value: 1e-5, unit: 'A' },
      { name: 'x', owner: 'choice', value: 'find', range: { min: 0, max } },
    ],
    imposed: { vdd: 'VDD', in: 'find' },
    equations: [{ name: 'r', expr: '1/(M1.gds*M1.vds*200k)' }],
    required: { [expr]: 0 },
    checks,
  });
const product = (roots: readonly number[]): string => roots.map((r) => `(x - ${r})`).join('*');

describe('a value that the circuit cannot have', () => {
  /** With a source that brings a very small current from a node at 1 V to the drain. */
  const withSource = (over: object, checks: FileSheet['checks'] = []): SheetResult => {
    const file = loaded({ checks });
    const source = {
      name: 'i2',
      kind: 'I' as const,
      value: 1e-9,
      between: ['high', 'out'] as const,
    };
    return run({
      ...file,
      ports: ['in', 'high'],
      supplies: ['high'],
      imposed: { ...file.imposed, high: 1 },
      elements: [...file.elements!, { ...source, ...over }],
    } as FileSheet);
  };

  it('is passed over where a current source has less than 0 V across it', () => {
    const res = withSource({});
    expect(res.verdict?.verdict).toBe('compliant');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-3);
    expect(others(res)).toEqual([
      '8.83\u00a0µA meets P1 too, but the source i2 would need less than 0 V across it there.',
    ]);
  });

  it('is passed over where a source that stands for a load cannot take its node there', () => {
    expect(others(withSource({ testbench: true }))).toEqual([
      '8.83\u00a0µA meets P1 too, but V(out) is 1.36\u00a0V there, and its range ends at 1\u00a0V.',
    ]);
  });

  it('comes after one at which only a requirement fails', () => {
    const res = withSource({}, [limit('V(out)', '>=', 0.5)]);
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-3);
  });
});

describe('the other values of a search', () => {
  it('are each named once, also where one is at a point that is read', () => {
    // The points of a range from 0 to 16 are at the whole numbers.
    const res = run(valued(product([2, 5, 8]), [limit('x', '>=', 4)], 16));
    expect(res.values.x).toBeCloseTo(5, 5);
    expect(others(res)).toEqual([
      '8 meets (x - 2)*(x - 5)*(x - 8) = 0 too. Narrow the range to take it.',
    ]);
  });

  it('are tried up to eight, and with more the result says so', () => {
    const roots = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 0.5);
    const at = (n: number): SheetResult =>
      run(valued(product(roots(n)), [limit('x', '>=', n - 1)], 16));
    const more =
      'More than 8 other combinations of the found values meet the targets. 8 of them were compared.';
    expect(at(9).values.x).toBeCloseTo(8.5, 5);
    expect(others(at(9))).not.toContain(more);
    expect(at(10).values.x).toBeCloseTo(8.5, 5);
    // The tenth value passes, and it was not calculated.
    expect(at(10).verdict?.verdict).toBe('undetermined');
    expect(reason(at(10))).toEqual([
      'More than 9 designs fit the typed values. 9 were calculated, and each one misses.',
    ]);
    // The reason has the numbers, so no note repeats them.
    expect(others(at(10))).not.toContain(more);
    const passing = run(valued(product(roots(10)), [limit('x', '>=', 8)], 16));
    expect(passing.values.x).toBeCloseTo(8.5, 5);
    expect(others(passing)).toContain(more);
  });

  it('are named up to three, the nearest to the found one first, with how many are left', () => {
    const of = (roots: readonly number[]): string =>
      others(run(valued(product(roots), [], 16)))[0].replace(/ meet .* too/, ' meet y too');
    expect(of([0.5, 1.5, 2.5, 3.5, 4.5, 5.5])).toBe(
      '1.5, 2.5, 3.5 and 2 more meet y too. Narrow the range to take one of them.',
    );
    expect(of([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5])).toBe(
      '1.5, 2.5, 3.5 and more meet y too. Narrow the range to take one of them.',
    );
  });

  it('are found where two of them are close together', () => {
    const res = run(valued(product([5.1, 5.4]), [limit('x', '>=', 5.2)], 16));
    expect(res.values.x).toBeCloseTo(5.4, 5);
    expect(others(res)).toEqual([expect.stringMatching(/^5\.1 meets .* its limit is 5\.2\.$/)]);
  });

  it('are found for a pair of values that are searched together', () => {
    const pair = (checks: FileSheet['checks']): SheetResult =>
      run({
        ...valued('x + y - 5', checks),
        params: [sought('x', 0.1, 4.9), sought('y', 0.1, 4.9)],
        required: { 'x + y': 5, 'x*y': 4 },
        ...{ ports: [], imposed: {}, transistors: [], elements: [], equations: [] },
      });
    const low = pair([]);
    expect([low.values.x, low.values.y]).toEqual([expect.closeTo(1, 5), expect.closeTo(4, 5)]);
    expect(others(low)).toEqual(['4 meets x + y = 5 too. Narrow the range to take it.']);
    const high = pair([limit('x', '>=', 3)]);
    expect([high.values.x, high.values.y]).toEqual([expect.closeTo(4, 5), expect.closeTo(1, 5)]);
  });

  it('are named beside the same value of another search, which moves with this one', () => {
    // y is x or 3x, and x is 1 or 2.
    const at = (checks: FileSheet['checks']): SheetResult =>
      run(
        loaded({
          params: [sought('x', 0.5, 2.5), sought('y', 0.5, 7)],
          transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, gm_id: 10, id: 1e-5 }],
          equations: [
            { name: 'A', expr: '(x - 1)*(x - 2)' },
            { name: 'B', expr: '(y - x)*(y - 3*x)' },
          ],
          required: { A: 0, B: 0 },
          checks,
        }),
      );
    const more = 'Narrow the range to take it.';
    expect(others(at([]))).toEqual([`2 meets A too. ${more}`, `3 meets B too. ${more}`]);
    const res = at([limit('y', '>=', 5)]);
    expect([res.values.x, res.values.y]).toEqual([expect.closeTo(2, 6), expect.closeTo(6, 6)]);
    expect(others(res)).toEqual([
      '1 meets A too, but y is 3 there, and its limit is 5.',
      '2 meets B too, but y is 2 there, and its limit is 5.',
    ]);
  });

  it('meet the requirement that the value itself has to meet', () => {
    expect(others(run(valued('(x - r)*(x - 3*r)')))[0]).toMatch(
      /^4\.38 meets \(x - r\)\*\(x - 3\*r\) = 0 too\./,
    );
  });
});

/** A transistor at 100 µA whose gate loads its own output. Two sizes reach the target: 1.01 µm in strong inversion, and
 *  156 µm in weak inversion, where the gate is most of the load. */
const loadedByItself = (
  transistor: object,
  over: Partial<FileSheet> = {},
): SheetResult & { readonly width: number } => {
  const res = run({
    formatVersion: 3,
    title: 'transistor that loads itself',
    ports: ['in'],
    imposed: { vdd: 1.8, out: 0.9, in: 'find' },
    elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'gnd'], value: 1e6 }],
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, id: 1e-4, ...transistor }],
    equations: [{ name: 'speed', expr: 'M1.gm/(40f + 1n*M1.W)', unit: '1/s' }],
    required: { speed: 1.2e10 },
    ...over,
  });
  expect(res.verdict?.verdict).toBe('compliant');
  return { ...res, width: res.values.M1__W };
};

describe('of two sizes that meet every target', () => {
  const SMALL = 1.01165e-6;
  const LARGE = 1.56387e-4;

  it('takes the one that the goal prefers, whichever quantity of the transistor is found', () => {
    const all = [
      loadedByItself({}),
      loadedByItself({ gm_id: 'g' }, { params: [sought('g', 3, 25, '1/V')] }),
      loadedByItself({ W: 'w' }, { params: [sought('w', 1e-6, 1e-3, 'm')] }),
    ];
    for (const { width } of all) expect(apart(width, SMALL)).toBeLessThan(1e-4);
    expect(all.map(others)).toEqual([
      ['With other sizes, 0.395\u00a0V meets speed too. Add a requirement on V(in) to take it.'],
      ['With other sizes, 0.395\u00a0V meets speed too. Add a requirement on V(in) to take it.'],
      ['156\u00a0µm meets speed too. Narrow the range to take it.'],
    ]);
  });

  it('takes the lowest value where the sheet has no goal', () => {
    // The gate voltage is the value that is found, and it is lower for the larger transistor.
    expect(apart(loadedByItself({}, { goal: 'none' }).width, LARGE)).toBeLessThan(1e-4);
  });

  it('does not let the goal win over a requirement', () => {
    const weak = loadedByItself({}, { checks: [limit('V(in)', '<=', 0.5)] });
    expect(apart(weak.width, LARGE)).toBeLessThan(1e-4);
  });
});

describe('a value that leaves something else without a number', () => {
  it('is passed over where nothing is found from it', () => {
    // B has a value only at A = 8.
    const res = run({
      formatVersion: 3,
      title: 'one value from another',
      params: [sought('A', 0.5, 9.4), sought('B', 0, 10)],
      equations: [
        { name: 'P', expr: 'A*(10 - A)' },
        { name: 'Q', expr: 'B*B - A' },
      ],
      required: { P: 16, Q: -5 },
    });
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.A).toBeCloseTo(8, 5);
    expect(others(res)).toEqual(['2 meets P too, but the tool finds no B there.']);
  });

  it('is passed over where a transistor is outside its table', () => {
    const file = loaded({
      params: [sought('I1', 2e-6, 4.6e-5, 'A')],
      imposed: { vdd: 2.4, in: 'find' },
      equations: [{ name: 'P1', expr: 'V(out)*I1', unit: 'W' }],
    });
    const res = run(file);
    expect(res.values.I1).toBeCloseTo(4.233e-5, 8);
    expect(others(res)).toEqual(['5.67\u00a0µA meets P1 too, but M1 is outside its table there.']);
  });
});

describe('a latch of two transistors with the same size', () => {
  const load = (node: string) => ({
    ...{ name: `R${node}`, kind: 'R' as const, between: ['vdd', node] as const, value: 5e4 },
  });
  const latch = (required: FileSheet['required'], tail: Partial<FileSheet> = {}): SheetResult => {
    const s = tail.elements ? 't' : 'gnd';
    const any = { L: 5e-7, region: 'none' as const };
    return run({
      formatVersion: 3,
      title: 'latch',
      imposed: { vdd: 1.2 },
      required,
      ...tail,
      transistors: [
        { ...wired('M1', 'n', `a b ${s} gnd`), ...any, ...(tail.params ? { W: 'w' } : {}) },
        { ...wired('M2', 'n', `b a ${s} gnd`), ...any, W: 'M1.W' },
      ],
      elements: [load('a'), load('b'), ...(tail.elements ?? [])],
    } as FileSheet);
  };

  it('has the same size whichever of its two nodes is the low one', () => {
    const [a, b] = ['V(a)', 'V(b)'].map((node) => latch({ [node]: 0.3 }));
    expect([a, b].map((res) => res.verdict?.verdict)).toEqual(['compliant', 'compliant']);
    expect(apart(a.values.M1__W, 6.0781e-8)).toBeLessThan(1e-4);
    expect(apart(b.values.M1__W, a.values.M1__W)).toBeLessThan(1e-6);
    expect(others(b)).toEqual([
      'With other sizes, 0.3\u00a0V meets V(b) too, but the circuit has several operating points there.',
    ]);
  });

  it('is found where the current of one transistor is almost zero', () => {
    // M2 is off, so the tail resistor has only 1 pA more than the load of M1. V(t) is 5 nV above the voltage at which
    // M2 would have no current.
    const res = latch(
      { 'V(a)': 0.2 },
      {
        params: [sought('w', 1e-7, 2e-4, 'm')],
        elements: [{ name: 'RT', kind: 'R', between: ['t', 'gnd'], value: 5e3 }],
        checks: [limit('V(b)', '>=', 1.1)],
      },
    );
    expect(res.verdict?.verdict).toBe('compliant');
    expect(apart(res.values.w, 1.01836e-7)).toBeLessThan(1e-4);
    // With 0.2 V at V(b) too, the tail would be at 0.2 V, and no current flows without a V_DS.
    expect(others(res)).toEqual([]);
  });
});

describe('a sweep over a value that gives the search more solutions', () => {
  const leveled =
    (relation: string) =>
    (level: number): FileSheet => {
      const file = valued(relation, [limit('x', '>=', 4)], 16);
      const value = { name: 'level', owner: 'choice', value: level } as const;
      return { ...file, params: [...file.params!, { ...value, range: { min: 0.5, max: 3.5 } }] };
    };
  /** x can be 1 at each level. Below a level of 2, it can also be the square root of `2 - level` away from 6. */
  const withLevel = leveled('(x - 1)*((x - 6)^2 + level - 2)');

  it('gives the design of each sample as the sheet by itself does', () => {
    const { x, values, verdicts } = sweepSheet(linesOfFile(withLevel(1)), 'level', table, 41);
    const found = values.find(({ name }) => name === 'x')!.y;
    expect(x).toHaveLength(41);
    const own = x.map((level) => expect.closeTo(run(withLevel(level)).values.x, 5) as number);
    expect(found).toEqual(own);
    expect(found[0]).toBeCloseTo(6 - Math.sqrt(1.5), 5);
    expect(found[40]).toBeCloseTo(1, 5);
    // Up to a level of 2, a solution near 6 meets it.
    expect(verdicts).toEqual(x.map((level) => (level <= 2 ? 'compliant' : 'non-compliant')));
  });

  it('gives it also where the other solution exists only between two ends of the parts', () => {
    // The second solution, near 6, exists within 0.1 of a level of 2.15.
    const near = leveled('(x - 1)*((x - 6)^2 + ((level - 2.15)/0.1)^2 - 1)');
    const { x, verdicts } = sweepSheet(linesOfFile(near(1)), 'level', table, 41);
    const passing = x.filter((_, i) => verdicts[i] === 'compliant');
    expect(passing).toEqual([2.075, 2.15, 2.225].map((v) => expect.closeTo(v, 9) as number));
  });

  /** The samples of a sweep, and those of them that looked for other solutions. */
  const askedIn = (file: FileSheet): { x: readonly number[]; asked: readonly number[] } => {
    const asked: number[] = [];
    const sample = (d: LinedSheet, _: unknown, hasOne: boolean): SweepSample => {
      if (!hasOne) asked.push(d.params.find(({ name }) => name === 'level')!.value);
      const res = runSheet(d, table);
      return { res, verdict: null, complete: false, isOne: !others(res).length };
    };
    const { x } = sweepOf(linesOfFile(file), 'level', 41, sample, 'not-checked');
    return { x, asked: asked.sort((a, b) => a - b) };
  };

  it('looks for them only next to a sample that has several', () => {
    const { x, asked } = askedIn(withLevel(0.5));
    // The samples at the ends of each part, and all of them up to the first of these above 2.
    expect(asked).toEqual(x.filter((level, i) => i % 4 === 0 || level < x[24]));
  });

  it('looks for them at the value of the sheet too', () => {
    const { x, asked } = askedIn(leveled('x - 1')(2.15));
    expect(asked).toEqual(x.filter((level, i) => i % 4 === 0 || Math.abs(level - 2.15) < 1e-9));
  });
});

describe('at an end of the operating range, a value that the tool finds again', () => {
  const ends = (res: SheetResult): [number, string | undefined][] =>
    (res.rangeEnds ?? []).map((e) => [e.solved.x, e.verdict?.verdict]);

  it('stays with the answer of the design', () => {
    const res = run(valued('(x - r)*(x - 2*r)*(x - 3*r)', [limit('x', '<=', '1.5*r')]));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.x).toBeCloseTo(1.4615, 3);
    expect(ends(res)).toEqual([
      [expect.closeTo(1.5417, 3), 'compliant'],
      [expect.closeTo(1.3929, 3), 'compliant'],
    ]);
  });

  it('is not chosen by the requirements there', () => {
    // At the higher supply, 3*r is 4.18 and passes. It is 4.38 in the design, which misses, so the design is at r.
    const checks = [limit('x', '>=', 1.4), { ...limit('x', '<=', 4.2), id: 'highest x' }];
    const res = run(valued('(x - r)*(x - 3*r)', checks));
    expect(res.values.x).toBeCloseTo(1.4615, 3);
    expect(ends(res)).toEqual([
      [expect.closeTo(1.5417, 3), 'compliant'],
      [expect.closeTo(1.3929, 3), 'non-compliant'],
    ]);
  });
});

describe('a requirement that fails at an end of the operating range', () => {
  it('leaves out the value that misses it there, and the line says where', () => {
    // r is 1.46 in the design and 1.39 at the higher supply.
    const res = run(valued('(x - r)*(x - 3*r)', [limit('x', '>=', 1.4)]));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.x).toBeCloseTo(4.3846, 3);
    expect(others(res)).toEqual([
      '1.46 meets (x - r)*(x - 3*r) = 0 too, but x is 1.39 at VDD\u00a0=\u00a01.9\u00a0V, and its limit is 1.4.',
    ]);
  });
});

describe('a value that puts another one outside its typed range', () => {
  const follower = (min: number, max: number): FileSheet => ({
    formatVersion: 3,
    title: 'source follower',
    params: [sought('V_b', min, max, 'V')],
    imposed: { vdd: 1.8, in: 'V_b' },
    required: { '(V(out) - 0.4)*(V(out) - 0.7)': 0 },
    transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 12 }],
    elements: [{ name: 'is', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
  });
  it('is passed over, also where the wiring gives the range of its search', () => {
    // V_b is 1.05 V at the lower output voltage and 1.41 V at the higher one.
    const res = run(follower(1.3, 1.5));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
    expect(others(res)).toEqual([
      'With other sizes, 0.4\u00a0V meets (V(out) - 0.4)*(V(out) - 0.7) = 0\u00a0V² too, but V_b is 1.05\u00a0V there, ' +
        'and its range starts at 1.3\u00a0V.',
    ]);
    expect(run(follower(1, 1.2)).values['V(out)']).toBeCloseTo(0.4, 6);
  });

  it('is taken where a requirement on the voltage of its node asks for it, as the line says', () => {
    // V_b misses its range at 0.4 V, and both other voltages would do.
    const file: FileSheet = {
      ...follower(1.3, 1.8),
      equations: [{ name: 'y', expr: '(V(out) - 0.4)*(V(out) - 0.7)*(V(out) - 0.8)' }],
      required: { y: 0 },
    };
    const res = run(file);
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
    expect(others(res)).toEqual([
      'With other sizes, 0.8\u00a0V meets y too. Add a requirement on V(out) to take it.',
    ]);
    const asked = run({ ...file, checks: [limit('V(out)', '>=', 0.75)] });
    expect(asked.verdict?.verdict).toBe('compliant');
    expect(asked.values['V(out)']).toBeCloseTo(0.8, 6);
  });

  it('is chosen by the range where the input has one, and else by a requirement too', () => {
    const inputs = (range: Partial<FileSheet>) =>
      others(
        run({
          ...follower(1.1, 1.5),
          equations: [{ name: 'y', expr: '(V(in) - 1.2)*(V(in) - 1.35)*(V(in) - 1.45)' }],
          required: { y: 0 },
          checks: [limit('V(in)', '<=', 1.4)],
          ...range,
        }),
      );
    expect(inputs({})).toEqual([
      'With other sizes, 1.35\u00a0V meets y too. Narrow the range to take it.',
    ]);
    const open = { name: 'V_b', owner: 'choice', value: 'find', unit: 'V' } as const;
    expect(inputs({ params: [open] })).toEqual([
      'With other sizes, 1.35\u00a0V meets y too. Add a requirement on V_b to take it.',
    ]);
  });

  it('is passed over also where a requirement fails at both', () => {
    const res = run({ ...follower(1.3, 1.5), checks: [limit('V(out)', '<=', 0.3)] });
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
  });

  it('is taken where it misses the range by less', () => {
    const res = run(follower(1.6, 1.8));
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
    expect(reason(res)).toEqual([
      'V_b 1.41\u00a0V\u00a0/\u00a01.6\u00a0V, the start of its range.',
      'The other values of the design give V_b = 1.41\u00a0V.',
      'Widen its range.',
    ]);
  });

  it('is not taken for a transistor with almost no V_DS, which is wide enough for any requirement', () => {
    const { params: _, ...circuit } = follower(1, 1.8);
    const near = (checks: FileSheet['checks'] = []): SheetResult =>
      run({
        ...circuit,
        imposed: { vdd: 1.8, in: 'find' },
        transistors: [{ ...wired('M1', 'n', 'vdd in out out'), L: 5e-7, gm_id: 12 }],
        required: { '(V(out) - 1.7)*(V(out) - 1.7999)': 0 },
        checks,
      });
    const res = near();
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(others(res)).toEqual([expect.stringContaining('but M1 is not in saturation there.')]);
    const wide = near([limit('M1.W', '>=', 10 * res.values.M1__W)]);
    expect([res, wide].map(({ values }) => values['V(out)'])).toEqual([
      expect.closeTo(1.7, 6),
      expect.closeTo(1.7, 6),
    ]);
  });
});
