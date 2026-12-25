import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import { lineText, runSheet, verdictReason } from '..';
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
    expect(res.verdict?.verdict).toBe('feasible');
    expect(apart(res.values.I1, HIGHER)).toBeLessThan(1e-6);
    expect(others(res)).toEqual([
      '8.83\u00a0µA meets P1 too, but V(out) is 1.36\u00a0V there, and its limit is 1\u00a0V.',
    ]);
  });

  it('stays at the first one where neither passes, and the line says what the other one misses', () => {
    const res = run(loaded({ checks: [limit('V(out)', '<=', 0.3)] }));
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(apart(res.values.I1, LOWER)).toBeLessThan(1e-6);
    expect(others(res)).toEqual([
      '27.2\u00a0µA meets P1 too, but V(out) is 0.442\u00a0V there, and its limit is 0.3\u00a0V.',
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

  it('stays at the first one where more of the sheet has no number at the other one', () => {
    const y = { name: 'y', expr: 'sqrt(V(out) - 1)', unit: 'V' };
    const file = loaded({ checks: [limit('V(out)', '<=', 1)] });
    const res = run({ ...file, equations: [...(file.equations ?? []), y] });
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(apart(res.values.I1, LOWER)).toBeLessThan(1e-6);
  });

  it('gives the same value as a run that is one of many, which has no table error', () => {
    const file = loaded({ checks: [limit('V(out)', '<=', 1)] });
    const trial = runSheet(linesOfFile(file), table, undefined, undefined, { trial: true });
    expect(trial.values).toEqual(run(file).values);
  });

  it('keeps the value of the design in each step of a slope', () => {
    const R = { name: 'R', owner: 'choice', value: 5e4, unit: 'Ω' };
    const file = loaded();
    const slopeOf = (max: number): number => {
      const sheet = linesOfFile({
        ...file,
        params: [...(file.params ?? []), R],
        elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 'R' }],
        checks: [limit('V(out)', '<=', max)],
      } as FileSheet);
      const [slope] = sheetSensitivities(sheet, table, undefined, { params: ['R'] });
      return slope.checks[0].dMarginPerUnit;
    };
    // At the higher current, V(out) is 0.4417 V, and it rises where the resistor is smaller.
    expect(slopeOf(0.442)).toBeCloseTo(slopeOf(1), 9);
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
      imposed: { ...file.imposed, high: 1 },
      elements: [...file.elements!, { ...source, ...over }],
    } as FileSheet);
  };

  it('is passed over where a current source has less than 0 V across it', () => {
    const res = withSource({});
    expect(res.verdict?.verdict).toBe('feasible');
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

  it('are tried up to eight, and with more the first value stays', () => {
    const roots = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 0.5);
    const at = (n: number): SheetResult =>
      run(valued(product(roots(n)), [limit('x', '>=', n - 1)], 16));
    expect(at(8).values.x).toBeCloseTo(7.5, 5);
    expect(at(10).values.x).toBeCloseTo(0.5, 5);
    expect(at(10).verdict?.verdict).toBe('non-compliant');
  });

  it('meet the requirement that the value itself has to meet', () => {
    expect(others(run(valued('(x - r)*(x - 3*r)')))[0]).toMatch(
      /^4\.38 meets \(x - r\)\*\(x - 3\*r\) = 0 too\./,
    );
  });
});

describe('at an end of the operating range, a value that the tool finds again', () => {
  const ends = (res: SheetResult): [number, string | undefined][] =>
    (res.rangeEnds ?? []).map((e) => [e.solved.x, e.verdict?.verdict]);

  it('stays with the answer of the design', () => {
    const res = run(valued('(x - r)*(x - 2*r)*(x - 3*r)', [limit('x', '<=', '1.5*r')]));
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(1.4615, 3);
    expect(ends(res)).toEqual([
      [expect.closeTo(1.5417, 3), 'compliant'],
      [expect.closeTo(1.3929, 3), 'compliant'],
    ]);
  });

  it('is not chosen by the requirements there', () => {
    // At the higher supply, 3*r is 4.18 and passes. The design is at r.
    const res = run(valued('(x - r)*(x - 3*r)', [limit('x', '>=', 1.4)]));
    expect(res.values.x).toBeCloseTo(1.4615, 3);
    expect(ends(res)).toEqual([
      [expect.closeTo(1.5417, 3), 'compliant'],
      [expect.closeTo(1.3929, 3), 'non-compliant'],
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
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
    expect(others(res)).toEqual([
      '0.4\u00a0V meets (V(out) - 0.4)*(V(out) - 0.7) = 0\u00a0V² too, but V_b is 1.05\u00a0V there, ' +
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
      '0.8\u00a0V meets y too. Add a requirement on V(out) to take it.',
    ]);
    const asked = run({ ...file, checks: [limit('V(out)', '>=', 0.75)] });
    expect(asked.verdict?.verdict).toBe('feasible');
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
    expect(inputs({})).toEqual(['1.35\u00a0V meets y too. Narrow the range to take it.']);
    const open = { name: 'V_b', owner: 'choice', value: 'find', unit: 'V' } as const;
    expect(inputs({ params: [open] })).toEqual([
      '1.35\u00a0V meets y too. Add a requirement on V_b to take it.',
    ]);
  });

  it('is passed over also where a requirement fails at both', () => {
    const res = run({ ...follower(1.3, 1.5), checks: [limit('V(out)', '<=', 0.3)] });
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.values['V(out)']).toBeCloseTo(0.7, 6);
  });

  it('stays where the other value misses the range too', () => {
    const res = run(follower(1.6, 1.8));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values['V(out)']).toBeCloseTo(0.4, 6);
    expect(reason(res)).toEqual([
      '(V(out) - 0.4)*(V(out) - 0.7) = 0\u00a0V² needs V_b = 1.05\u00a0V, but its range starts at 1.6\u00a0V.',
    ]);
  });
});
