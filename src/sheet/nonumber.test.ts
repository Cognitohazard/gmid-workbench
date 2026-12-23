// Why an expression gives no number where every name it reads has one, and what the run of a sheet
// says of the value, the device and the block input that such an expression sets.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { runSheet } from './index';
import { REFS, sheet, table } from './library.fixtures';
import { noNumberIn } from './nonumber';
import type { DeviceTable } from '../types';
import type { SheetDoc, SheetResult, SheetVar } from './types';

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
    expect(noNumberIn('ln(z)', at)).toEqual({ kind: 'log', part: 'z' });
    expect(noNumberIn('dB(z)', at)).toEqual({ kind: 'log', part: 'z' });
    expect(noNumberIn('dB(n)', at)).toBeUndefined();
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
    expect(errors(r)).toEqual(['R gives no number. R divides by I, which is zero. Change I or R.']);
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
        'by z, which is zero. Change z or gm_id of the device of this sheet.',
    ]);
  });
});

describe('a hold that reads a transistor whose parent gives it no number', () => {
  it('is no finding of its own: the value with no number is the only one', () => {
    const follower = sheet('multistage/flipped-voltage-follower.json');
    const params = follower.params.map((p) => (p.name === 'gm_id_in' ? { ...p, value: NaN } : p));
    const res = runSheet({ ...follower, params }, table, undefined, REFS);
    expect(errors(res)).toHaveLength(1);
    expect(errors(res)[0]).toContain('gm_id_in');
  });
});

describe('an equation and a check that read one quantity of a transistor with no number', () => {
  /** A sheet whose block `m1` has a transistor of the length `L`, with an equation and a check that
   *  read `q` of it, and the two items of its run on `table`. */
  const readBy = (q: string, L: string, table: DeviceTable) => {
    const r = runSheet(
      doc({
        blocks: [
          {
            name: 'm1',
            doc: doc({
              givens: { L, id: '1e-5', gm_id: '12', vds: '0.6' },
              provides: [q],
            }),
          },
        ],
        equations: [{ name: 'twice', expr: `2*m1__${q}` }],
        checks: [{ id: 'enough', kind: 'spec', lhs: `m1__${q}`, op: '>=', rhs: '0' }],
      }),
      table,
    );
    return ['twice', 'enough'].map((n) => r.items?.find((i) => i.name === n));
  };
  const withQuantities = (change: (q: Map<string, Float64Array>) => void): DeviceTable => {
    const quantities = new Map(dev.grid.quantities);
    change(quantities);
    return { ...dev, grid: { ...dev.grid, quantities } };
  };

  it('both name the column that the table lacks', () => {
    // The name of this column is also the name of a constant, which the block does not provide.
    const bare = withQuantities((q) => ['gamma', 'sth'].forEach((k) => q.delete(k)));
    const by = { kind: 'device', path: ['m1'] };
    for (const item of readBy('gamma', '0.5e-6', bare))
      expect(item).toMatchObject({
        status: 'failed',
        cause: { kind: 'cannot-evaluate', data: { why: 'no-column', name: 'gamma', by } },
      });
  });

  it('both wait on the transistor, also for a column that only its table has', () => {
    const more = withQuantities((q) => q.set('foo', q.get('gm') as Float64Array));
    for (const q of ['cgg', 'foo'])
      for (const item of readBy(q, '5e-3', more))
        expect(item, q).toMatchObject({
          status: 'withheld',
          on: [{ kind: 'device', path: ['m1'], cause: 'outside-table' }],
        });
  });
});

describe('a name of the sheet that the engine also gives a number', () => {
  // A physical constant (`q`, `gamma`), a number of the table (`T`, `UT`, `w`), and a quantity that
  // the sizing writes (`gm`).
  const names = ['q', 'gamma', 'T', 'UT', 'w', 'gm'];
  const givens = { L: '0.5e-6', id: '1e-5', gm_id: '12', vds: '0.6' };
  const reads = (n: string): Pick<SheetDoc, 'checks'> => ({
    checks: [{ id: 'small', kind: 'spec', lhs: n, op: '<=', rhs: '1e6' }],
  });

  const solving = (n: string, sized: Partial<SheetDoc>, given: Partial<SheetVar>) =>
    runSheet(
      doc({
        ...sized,
        ...reads(n),
        params: [
          { name: n, value: 1, ...given },
          {
            name: 'z',
            value: 0,
            min: -1e3,
            max: 1e3,
            designConstraint: { lhs: `z + ${n}`, rhs: '2' },
          },
        ],
        equations: [{ name: 'twice', expr: `2*${n}` }],
      }),
      dev,
    );
  const unsolvable = (n: string): Partial<SheetVar> => ({
    min: 0,
    max: 1,
    designConstraint: { lhs: `${n} + 1`, rhs: '5' },
  });

  it.each(names)('is the solved param %s wherever the sheet reads it, also with no value', (n) => {
    // The search of `n` has no solution. What reads it waits on the search, a second search too.
    for (const sized of n === 'q' ? [{}, { givens }] : [{}]) {
      const r = solving(n, sized, unsolvable(n));
      expect([r.values[n], r.values.z, r.values.twice]).toEqual([undefined, undefined, undefined]);
      expect(r.checks[0].status).toBe('na');
      expect(r.verdict?.verdict).toBe('undetermined');
    }
  });

  it.each(names.filter((n) => n !== 'q'))(
    'is the %s that the sizing gives, for what a sheet with a transistor reads after it',
    (n) => {
      // The relation of a solved param of that name reads the transistor's number too. So nothing
      // determines the param, and what reads the name has the transistor's number all the same.
      const typed = solving(n, { givens }, {});
      const r = solving(n, { givens }, unsolvable(n));
      expect(typed.verdict?.verdict).toBe('feasible');
      expect([r.values[n], r.values.z, r.values.twice]).toEqual([
        typed.values[n],
        typed.values.z,
        typed.values.twice,
      ]);
      expect(r.items?.find((i) => i.kind === 'search' && i.name === n)).toMatchObject({
        status: 'failed',
        cause: { kind: 'not-determined', data: { why: 'under', names: [n] } },
      });
      expect(r.verdict?.verdict).toBe('undetermined');
    },
  );

  it.each(names)('is the equation %s for what reads it later, also with no value', (n) => {
    for (const sized of [{}, { givens }]) {
      const r = runSheet(
        doc({
          ...sized,
          ...reads(n),
          params: [{ name: 'k', value: 0 }],
          equations: [
            { name: n, expr: '1/k' },
            { name: 'twice', expr: `2*${n}` },
          ],
        }),
        dev,
      );
      expect([r.values[n], r.values.twice]).toEqual([undefined, undefined]);
      expect(r.checks[0].status).toBe('na');
      expect(r.verdict?.verdict).toBe('undetermined');
    }
  });
});

describe('a check with an operator the engine does not know', () => {
  it('has no outcome, though its two sides are equal, and the sheet is not feasible', () => {
    const r = runSheet(
      doc({ checks: [{ id: 'c', kind: 'spec', lhs: '1', op: '=<' as never, rhs: '1' }] }),
      dev,
    );
    expect(r.checks[0].status).toBe('na');
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(errors(r)).toEqual([
      'Check c compares its two sides with =<. A check compares with >=, <= or ==. Give check c ' +
        'one of these three comparisons.',
    ]);
  });
});
