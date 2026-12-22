// Why an expression gives no number where every name it reads has one, and what the run of a sheet
// says of the value, the device and the block input that such an expression sets.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { evaluateSheet, runSheet } from './index';
import { noNumberIn } from './nonumber';
import type { SheetDoc, SheetResult } from './types';

const dev = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

const doc = (over: Partial<SheetDoc>): SheetDoc => ({
  title: 'no number',
  polarity: 'n',
  formatVersion: 2,
  nodes: 'none',
  params: [],
  equations: [],
  checks: [],
  ...over,
});

/** The findings of a run that are errors. */
const errors = (r: SheetResult): string[] =>
  r.warnings.filter((w) => w.severity === 'error').map((w) => w.message);

describe('noNumberIn', () => {
  it('names the operation that gives no number and the part it fails on', () => {
    const at = { a: 2, b: 2, n: -4, z: 0 };
    expect(noNumberIn('1/(a - b)', at)).toEqual({ kind: 'zero-divisor', part: 'a - b' });
    expect(noNumberIn('3 + sqrt(n)*a', at)).toEqual({ kind: 'negative-root', part: 'n' });
    expect(noNumberIn('log(z)', at)).toEqual({ kind: 'log', part: 'z' });
    expect(noNumberIn('n^0.5', at)).toEqual({ kind: 'power', part: 'n' });
  });

  it('reads only the branch that a condition selects', () => {
    expect(noNumberIn('z > 0 ? 1/z : a', { a: 2, z: 0 })).toBeUndefined();
    expect(noNumberIn('z > 0 ? a : 1/z', { a: 2, z: 0 })).toEqual({
      kind: 'zero-divisor',
      part: 'z',
    });
  });

  it('gives nothing where the expression gives a number, does not parse, or reads a name with none', () => {
    expect(noNumberIn('a/2', { a: 2 })).toBeUndefined();
    expect(noNumberIn('a/', { a: 2 })).toBeUndefined();
    expect(noNumberIn('a/2', { a: Number.NaN })).toBeUndefined();
  });
});

describe('a value, a device and a block input that give no number', () => {
  it('names the operation in the expression of a value', () => {
    const r = runSheet(
      doc({ params: [{ name: 'I', value: 0 }], equations: [{ name: 'R', expr: '1/I' }] }),
      dev,
    );
    expect(errors(r)).toEqual(['R gives no number. R divides by I, which is zero.']);
  });

  it('names the column that the table of a device lacks', () => {
    const quantities = new Map(dev.grid.quantities);
    quantities.delete('cgg');
    const bare = { ...dev, grid: { ...dev.grid, quantities } };
    const r = runSheet(
      doc({
        givens: { L: '0.5e-6', id: '1e-5', gm_id: '12', vds: '0.6' },
        equations: [{ name: 'Cm', expr: '2*cgg' }],
      }),
      bare,
    );
    expect(r.sizing?.ok).toBe(true);
    // A warning, because a sheet can carry an equation for a column that only some tables have.
    expect(r.warnings.map((w) => [w.severity, w.message])).toEqual([
      [
        'warning',
        'Cm gives no number. The table holds no column for cgg. Load a table that holds a column ' +
          'for cgg.',
      ],
    ]);
  });

  it('names the given of a device that gives no number', () => {
    const r = runSheet(
      doc({
        params: [{ name: 'z', value: 0 }],
        givens: { L: '0.5e-6', id: '1e-5', gm_id: '12/z', vds: '0.6' },
      }),
      dev,
    );
    expect(errors(r)).toEqual([
      'The device of this sheet cannot be sized, because gm_id gives no number. gm_id divides ' +
        'by z, which is zero.',
    ]);
  });
});

describe('a param with the name of a physical constant', () => {
  it('is what the sheet reads in every expression, also where the engine withholds it', () => {
    // `q` is a solved param with no solution in its range. What reads it waits on the search: the
    // elementary charge is not read in its place.
    const r = evaluateSheet(
      doc({
        params: [
          { name: 'q', value: 1, min: 0, max: 1, designConstraint: { lhs: 'q + 1', rhs: '5' } },
        ],
        checks: [{ id: 'small', kind: 'spec', lhs: 'q', op: '<=', rhs: '1' }],
      }),
      dev,
    );
    expect(r.checks[0].status).toBe('na');
    expect(r.feasible).toBe(false);
  });
});

describe('a check with an operator the engine does not know', () => {
  it('has no outcome, though its two sides are equal, and the sheet is not feasible', () => {
    const r = runSheet(
      doc({ checks: [{ id: 'c', kind: 'spec', lhs: '1', op: '=<' as never, rhs: '1' }] }),
      dev,
    );
    expect(r.checks[0].status).toBe('na');
    expect(r.feasible).toBe(false);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(errors(r)).toEqual([
      'Check c compares its two sides with =<. A check compares with >=, <= or ==. Give check c ' +
        'one of these three comparisons.',
    ]);
  });
});
