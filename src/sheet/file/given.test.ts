// A number that is given for a value stands in place of what the file states for it: a number, an
// expression, or nothing.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import { evaluateSheet } from '../eval';
import { table } from '../library.fixtures';
import { withParams, type SheetResult } from '../types';
import { amplifier, linesOfFile } from './file.fixtures';

const p = signedMirrorDemo(table);
const byName = Object.assign((name: string) => ({ n: table, p })[name as 'n' | 'p'], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** The amplifier with its output voltage as `value`, and a requirement that a low output fails. */
const linesWith = (value: unknown, range = {}) => {
  const params = amplifier().params!.map((q) =>
    q.name === 'V_out' ? { name: 'V_out', owner: 'spec', unit: 'V', value, ...range } : q,
  );
  const checks = [
    {
      id: 'swing',
      kind: 'critical',
      lhs: 'M1.vds - M1.vdsat',
      op: '>=',
      rhs: '0.4',
    },
  ];
  return linesOfFile(amplifier({ params, checks }));
};
const run = (lines: ReturnType<typeof linesWith>): SheetResult =>
  evaluateSheet(lines, table, byName);

describe('a number that is given for a value', () => {
  it.each([
    ['typed', 0.9],
    ['an expression', 'VDD/2'],
    ['empty', undefined],
  ])('is used where the value is %s', (_, value) => {
    const { values, checks } = run(withParams(linesWith(value), { V_out: 0.5 }));
    expect(values).toMatchObject({ V_out: 0.5, 'V(out)': 0.5 });
    expect(checks[0].status).toBe('fail');
  });

  it('leaves the expression of another value', () => {
    const { values } = run(withParams(linesWith('VDD/2'), { VDD: 1.6 }));
    expect(values.V_out).toBeCloseTo(0.8, 12);
  });

  it.each([
    ['typed', 0.9],
    ['an expression', 'VDD/2'],
  ])('is an end of the operating range where the value is %s', (_, value) => {
    const res = run(linesWith(value, { operatingRange: { min: 0.5, max: 1.1 } }));
    const ends = res.rangeEnds!.map(({ set, checks }) => [set.V_out, checks[0].status]);
    expect(ends).toEqual([
      [0.5, 'fail'],
      [1.1, 'pass'],
    ]);
    expect(res.verdict!.verdict).not.toBe('compliant');
  });
});
