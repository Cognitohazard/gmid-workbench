import { describe, expect, it } from 'vitest';
import { LookupRangeError, type DeviceTable } from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import { foldedDemo } from '../../src/lookup/fold.fixtures';
import { alsoFits, limitFor } from './alsofits';
import { compared, fiveValues, valueIn, type FiveValues, type Limit } from './fivevalues';

const DEMO = generateDemoDevice({
  lengths: [1.8e-7, 5e-7, 1e-6, 2e-6],
  vds: { min: 0, max: 1.5, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});
const AT = { l: 5e-7, vds: 0.7, vsb: 0 };

const of = (
  values: Record<string, number>,
  limits: Record<string, Limit> = {},
  table: DeviceTable = DEMO,
): FiveValues => fiveValues(table, { values, limits }, AT);
/** What is left of some typed values without one of them. */
const without = (values: Record<string, number>, q: string): Record<string, number> =>
  Object.fromEntries(Object.entries(values).filter(([k]) => k !== q));

describe('what the typed values fix', () => {
  it('counts what is left to set, and tells what already follows', () => {
    const { left, isFixed, fit } = of({ ...AT, gm_id: 15 });
    expect(left).toBe(1);
    expect(['vgs', 'ft', 'gm_gds', 'id_w'].every(isFixed)).toBe(true);
    expect(['id', 'W', 'gm', 'cgg'].some(isFixed)).toBe(false);
    // The gate voltage is right for any width.
    expect(valueIn(fit!, 'vgs')).toBeCloseTo(
      valueIn(of({ ...AT, gm_id: 15, id: 1e-4 }).fit!, 'vgs')!,
      9,
    );
  });

  it('leaves a value open that nothing gives, and keeps the place of the charts', () => {
    const { left, isFixed, at, found } = of({ ...without(AT, 'vds'), gm_id: 15, id: 1e-5 });
    expect(left).toBe(1);
    expect(isFixed('gm')).toBe(true);
    expect(isFixed('vds')).toBe(false);
    expect(at.vds).toBe(0.7);
    expect(found).toBeUndefined();
  });
});

describe('a length or a voltage that another value gives', () => {
  const whole = of({ ...AT, vsb: 0.3, gm_id: 14, id: 2e-5 }).fit!;
  it.each([
    ['l', ['gm_id', 'id', 'gm_gds']],
    ['l', ['W', 'id', 'gm_gds']],
    ['vds', ['gm_id', 'id', 'gm_gds']],
    ['vds', ['W', 'vgs', 'id']],
    ['vsb', ['W', 'id', 'vgs']],
  ])('finds %s from %s', (axis, own) => {
    const place = without({ ...AT, vsb: 0.3 }, axis);
    const values = Object.fromEntries(own.map((q) => [q, valueIn(whole, q)!]));
    const { fit, others, found, left } = of({ ...place, ...values });
    expect(left).toBe(0);
    expect(found?.axis).toBe(axis);
    const wanted = valueIn(whole, axis)!;
    const all = [fit!, ...others].map((f) => valueIn(f, axis)!);
    expect(all.some((v) => Math.abs(v / wanted - 1) < 5e-3)).toBe(true);
    for (const q of own) expect(valueIn(fit!, q)! / values[q]).toBeCloseTo(1, 3);
  });

  it('takes the shortest length of the table that keeps a limit', () => {
    const gain = (l: number): number =>
      valueIn(of({ ...AT, l, gm_id: 15, id: 1e-5 }).fit!, 'gm_gds')!;
    const min = (gain(5e-7) + gain(1e-6)) / 2;
    const { fit, found, left } = of({ vds: 0.7, vsb: 0, gm_id: 15, id: 1e-5 }, { gm_gds: { min } });
    expect(left).toBe(0);
    expect(found).toEqual({ axis: 'l', by: 'gm_gds' });
    expect(fit!.at.l).toBe(1e-6);
  });

  it('finds a body voltage from a gm/ID and a gate voltage', () => {
    const drawn = of({ ...AT, vsb: 0.35, gm_id: 15, id: 1e-5 }).fit!;
    const typed = { ...without(AT, 'vsb'), gm_id: 15, vgs: drawn.result.vgs, id: 1e-5 };
    const { fit, found } = of(typed);
    expect(found).toEqual({ axis: 'vsb', by: 'vgs' });
    expect(fit!.at.vsb).toBeCloseTo(0.35, 4);
    expect(fit!.result.W / drawn.result.W).toBeCloseTo(1, 4);
  });

  it('says why there is none', () => {
    const typed = { vds: 0.7, vsb: 0, gm_id: 15, id: 1e-5 };
    expect(of(typed, { gm_gds: { min: 1e6 } }).problem).toEqual({
      kind: 'limit',
      quantity: 'gm_gds',
    });
    // A length between two stored ones has this gm/gds, and it was not simulated.
    const [a, b] = [5e-7, 1e-6].map((l) => valueIn(of({ ...typed, l }).fit!, 'gm_gds')!);
    const between = of({ ...typed, gm_gds: (a + b) / 2 });
    expect(between.problem).toEqual({ kind: 'steps', quantity: 'gm_gds' });
    expect([between.fit, between.found]).toEqual([undefined, undefined]);
    // The gm/ID of this table does not change with V_DS.
    expect(of({ ...without(AT, 'vds'), gm_id: 15, vgs: 0.6, id: 1e-5 }).problem).toEqual({
      kind: 'not-found',
      axis: 'vds',
    });
    expect(of({ vsb: 0, gm_id: 15, id: 1e-5, gm_gds: 50, ft: 1e9 }).problem).toEqual({
      kind: 'several-open',
      axes: ['l', 'vds'],
    });
    const outside = of({ ...AT, gm_id: 100, id: 1e-5 }).problem;
    expect(outside).toMatchObject({ kind: 'outside', works: [] });
    expect(outside?.kind === 'outside' && outside.error).toBeInstanceOf(LookupRangeError);
  });
});

describe('a value that the typed ones fix only weakly', () => {
  const whole = of({ ...AT, gm_id: 14, id: 2e-5 }).fit!.result;
  const place = without(AT, 'vds');

  it('is a found V_DS, with how far 1 % of each typed value moves it', () => {
    const typed = { ...place, W: whole.W, id: 2e-5, gm: whole.gm };
    const { fit, weak } = of(typed);
    expect(weak).toMatchObject({ name: 'vds', of: { node: 'vds' }, value: fit!.at.vds });
    expect(weak!.moves.map((m) => m.typed)).toEqual(['gm', 'id']);
    // A change that is a hundred times smaller moves it by a hundredth of that.
    for (const { typed: q, by } of weak!.moves as readonly { typed: 'gm' | 'id'; by: number }[]) {
      const moved = of({ ...typed, [q]: typed[q] * 1.0001 }).fit!.at.vds - fit!.at.vds;
      expect(moved / (by / 100)).toBeCloseTo(1, 1);
    }
  });

  it('is no V_DS that a gm/gds sets', () => {
    const { found, weak } = of({ ...place, W: whole.W, id: 2e-5, gm_gds: whole.quantities.gm_gds });
    expect(found?.axis).toBe('vds');
    expect(weak).toBeUndefined();
  });

  it('is a W close to the largest gm/gds of the table', () => {
    const W = (gm_gds: number): number => of({ ...AT, id: 2e-5, gm_gds }).fit!.result.W;
    const { weak } = of({ ...AT, id: 2e-5, gm_gds: 92 });
    expect(weak).toMatchObject({ name: 'W', value: W(92) });
    expect(weak!.moves.map((m) => m.typed)).toEqual(['gm_gds', 'l']);
    expect(weak!.moves[0].by).toBeCloseTo(Math.log(W(92 * 1.01) / W(92)), 9);
    expect(of({ ...AT, id: 2e-5, gm_gds: 50 }).weak).toBeUndefined();
  });
});

describe('several transistors with the same typed values', () => {
  // The gm/gds of this device falls, rises and falls again along the gate voltage.
  const table = foldedDemo(0.3, { vds: { min: 0.3, max: 1.2, step: 0.3 } });
  const typed = { l: 1.8e-7, vds: 0.9, gm_gds: 40, id: 1e-5 };
  const all = fiveValues(table, { values: typed, limits: {} }, typed);
  const fits = [all.fit!, ...all.others];
  const stated = [
    ['gm_gds', 40],
    ['id', 1e-5],
  ] as const;

  it('takes the one with the smallest current times area, and lists the others after it', () => {
    const widths = fits.map((f) => f.result.W);
    expect(widths).toHaveLength(3);
    expect(widths).toEqual([...widths].sort((a, b) => a - b));
    const several = compared(fits, stated);
    const { why, rows, columns, short } = alsoFits(several.fits, several.common);
    expect(why).toBe(
      'Three transistors have a g<sub>m</sub>/g<sub>ds</sub> of 40. ' +
        'The one with the smallest current × area is used.',
    );
    expect(columns).toEqual(['g<sub>m</sub>/I<sub>D</sub>', 'W', 'V<sub>GS</sub>', 'gate area']);
    expect(rows).toHaveLength(3);
    // They have nearly the same gm/ID, so the gate voltage tells them apart.
    const names = short.map((of) => of.map(([name]) => name));
    expect(names).toEqual([1, 2].map(() => ['W', 'V<sub>GS</sub>']));
  });

  it('says what lies between two of them', () => {
    const two = compared(fits.slice(0, 2), stated);
    expect(alsoFits(two.fits, two.common).between).toMatch(
      /^Between them, g<sub>m<\/sub>\/g<sub>ds<\/sub> is higher, up to [\d.]+\. .* ≥ 40 leaves /,
    );
  });

  it.each([1, 2])('takes the other one %i with a limit', (i) => {
    const { fits: all, common } = compared(fits, stated);
    const { quantity, ...limit } = limitFor(all[i], all, common.axes)!;
    // All three have nearly the same gm/ID, so the limit is on the gate voltage.
    expect(quantity).toBe('vgs');
    const now = fiveValues(table, { values: typed, limits: { [quantity]: limit } }, typed);
    expect(now.fit!.result.W).toBeCloseTo(fits[i].result.W, 12);
  });
});
