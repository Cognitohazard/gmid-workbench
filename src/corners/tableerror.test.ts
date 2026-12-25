// The table error of a sheet's results. Every expectation is formed by hand: from single reads of
// the same table with one shift, or from the arithmetic of a small sheet.

import { describe, it, expect } from 'vitest';
import {
  groupDevices,
  runConditions,
  type CharacterizedDevice,
  type ConditionKey,
  type DeviceLookup,
} from './index';
import {
  TABLE_ERROR_LIMIT,
  sizingTableErrors,
  tableErrorDevice,
  tableErrorMarked,
  tableErrorMarks,
  tableErrors,
  type CheckTableError,
  type PointTableErrors,
} from './tableerror';
import type { TableErrorGap } from '../sheet';
import { withCondition } from '../condition';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { sizeDevice } from '../device';
import { interpolate, shiftedGrid, type ShiftBy } from '../read';
import { fixTable } from '../series';
import { treeCheckResults, type SheetDoc } from '../sheet';
import { loadLibrary, notACircuit, REFS } from '../sheet/library.fixtures';
import type { DeviceTable } from '../types';

const TT: ConditionKey = { corner: 'tt', temp: 27 };
const SS: ConditionKey = { corner: 'ss', temp: 27 };

const coarse = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.2 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const relabelled = (t: DeviceTable, corner: string): DeviceTable => {
  const r = withCondition(t, { corner });
  if (!r.ok) throw new Error(r.error);
  return r.table;
};
const deviceOn = (...tables: DeviceTable[]): CharacterizedDevice => groupDevices(tables)[0];
const none: DeviceLookup = () => undefined;

const params = (values: Record<string, number>): SheetDoc['params'] =>
  Object.entries(values).map(([name, value]) => ({ name, value }));

/** A device at a typed width and typed voltages: its current is one read of the table. */
const AT = { W: 5e-6, L: 7e-7, VG: 0.6, VD: 0.5, VB: 0.4 };
const device = (at: Partial<typeof AT> = {}, more: Partial<SheetDoc> = {}): SheetDoc =>
  notACircuit({
    title: 'One device',
    params: params({ ...AT, ...at }),
    givens: { W: 'W', L: 'L', vgs: 'VG', vds: 'VD', vsb: 'VB' },
    equations: [],
    checks: [],
    ...more,
  });

const errorsOf = (doc: SheetDoc, table = coarse): PointTableErrors =>
  tableErrors(doc, deviceOn(table), TT, none)[0];
const gapsOf = (doc: SheetDoc, table = coarse): readonly TableErrorGap[] =>
  errorsOf(doc, table).gaps;

/** The change of the current of `device()` under one shift, read straight from the table. */
const currentChange = (axis: string, by: ShiftBy, table = coarse, sign = 1): number => {
  const at = { l: AT.L, vds: sign * AT.VD, vsb: AT.VB, vgs: sign * AT.VG };
  const id = (grid: DeviceTable['grid']): number =>
    (AT.W / table.meta.W!) * interpolate(grid, at, ['id']).id;
  return id(shiftedGrid(table.grid, { axis, by })) - id(table.grid);
};
const largest = (...changes: number[]): number => Math.max(...changes.map(Math.abs));

describe('the table error of a value', () => {
  it('is the largest change along each axis, and the axes add', () => {
    const { values, gaps, reads } = errorsOf(device());
    const byAxis = {
      l: largest(
        currentChange('l', 'near'),
        currentChange('l', 'far'),
        currentChange('l', 'straight'),
      ),
      vds: largest(currentChange('vds', 'near'), currentChange('vds', 'far')),
      vsb: largest(currentChange('vsb', 'near'), currentChange('vsb', 'far')),
    };
    expect(values.id.error / (byAxis.l + byAxis.vds + byAxis.vsb)).toBeCloseTo(1, 9);
    const most = Object.entries(byAxis).sort((a, b) => b[1] - a[1])[0][0];
    expect(values.id.most?.axis).toBe(most);
    expect(gaps).toEqual([]);
    expect(reads).toEqual([
      { device: 'givens', axis: 'l', at: AT.L, points: [5e-7, 1e-6] },
      { device: 'givens', axis: 'vds', at: AT.VD, points: [0.4, expect.closeTo(0.6, 12)] },
      { device: 'givens', axis: 'vsb', at: AT.VB, points: [0.3, 0.6] },
    ]);
  });

  it('is 0 for what is typed, and where every device is read at a stored point', () => {
    const typed = errorsOf(device()).values;
    expect(typed.VD).toEqual({ error: 0 });
    expect(typed.W).toEqual({ error: 0 });
    const stored = errorsOf(device({ L: 5e-7, VD: 0.4, VB: 0.3 }));
    expect(stored.reads).toEqual([]);
    expect(Object.values(stored.values).every((e) => e.error === 0)).toBe(true);
    expect(stored.values.id).toEqual({ error: 0 });
  });

  it('is the same on a PMOS table stored with signs', () => {
    const p = signedMirrorDemo(coarse);
    const signed = errorsOf(device({ VG: -AT.VG, VD: -AT.VD }, { polarity: 'p' }), p).values;
    const plain = errorsOf(device()).values;
    for (const k of ['id', 'gm', 'gds', 'gm_id'])
      expect(signed[k].error / plain[k].error, k).toBeCloseTo(1, 9);
  });

  it('cancels in a result where the errors of two devices cancel', () => {
    const sheet = device({}, { provides: ['id'] });
    const mirror = notACircuit({
      title: 'Current mirror',
      params: params({ W_ref: AT.W }),
      blocks: [
        { name: 'ref', doc: sheet },
        { name: 'out', doc: sheet, params: { W: '4*W_ref' } },
      ],
      equations: [{ name: 'ratio', expr: 'out__id/ref__id' }],
      checks: [],
    });
    const { values } = errorsOf(mirror);
    expect(values['ref.id'].error / errorsOf(sheet).values.id.error).toBeCloseTo(1, 12);
    expect(values.out__id).toEqual(values['out.id']);
    expect(values.out__id.error / values.ref__id.error).toBeCloseTo(4, 9);
    expect(values.ratio).toEqual({ error: 0 });
  });

  it('covers a condition the design is held at, on the tables of that condition', () => {
    const other = generateDemoDevice({
      vds: { min: 0, max: 1.8, step: 0.3 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const dev = deviceOn(coarse, relabelled(other, 'ss'));
    const [, run] = runConditions(device(), dev, [TT, SS], none, undefined, TT);
    const [at] = tableErrors(device(), dev, SS, none, undefined, TT);
    expect(run.result!.values.id).toBeGreaterThan(0);
    expect(at.reads.find((r) => r.axis === 'vds')?.points).toEqual([
      expect.closeTo(0.3, 12),
      expect.closeTo(0.6, 12),
    ]);
    expect(at.values.id.error).toBeGreaterThan(0);
  });

  it('covers a design under an assumed voltage, which no corner check holds', () => {
    const doc = device({}, { operatingRange: [{ name: 'low', set: { VG: '0.55' } }] });
    const assumed: SheetDoc = {
      ...doc,
      params: doc.params.map((p) => (p.name === 'VB' ? { ...p, class: 'assumed' as const } : p)),
    };
    const [centre, low] = tableErrors(assumed, deviceOn(coarse), TT, none);
    expect(centre.values.id).toEqual(errorsOf(device()).values.id);
    expect(centre.gaps).toEqual([]);
    expect(low.gaps).toEqual([{ why: 'no-answer' }]);
  });

  it('takes the runs a caller has, and gives the same errors', () => {
    const dev = deviceOn(coarse);
    const runs = runConditions(device(), dev, [TT], none);
    expect(tableErrors(device(), dev, TT, none, undefined, TT, { runs })).toEqual(
      tableErrors(device(), dev, TT, none),
    );
  });
});

describe('a case with no estimate', () => {
  const twoVsb = generateDemoDevice({
    vds: { min: 0, max: 1.8, step: 0.2 },
    vsb: { min: 0, max: 0.9, step: 0.9 },
  });

  it('is named where an axis has two stored points, and the other axes still count', () => {
    const { gaps, values } = errorsOf(device(), twoVsb);
    expect(gaps).toEqual([
      { why: 'two-points', axis: 'vsb', table: 'nmos_demo', devices: ['givens'] },
    ]);
    expect(values.id.error).toBeGreaterThan(0);
    // At a stored point there is nothing to leave out.
    expect(gapsOf(device({ VB: 0 }), twoVsb)).toEqual([]);
  });

  it('is named with its devices where one is read below the first step of vds', () => {
    const sheet = device();
    const doc = notACircuit({
      title: 'Two switches and an amplifier',
      params: params({ low: 0.05 }),
      blocks: [
        { name: 'sw1', doc: sheet, params: { VD: 'low' } },
        { name: 'sw2', doc: sheet, params: { VD: 'low/2' } },
        { name: 'amp', doc: sheet },
      ],
      equations: [],
      checks: [],
    });
    const { gaps, values } = errorsOf(doc);
    expect(gaps).toEqual([{ why: 'first-step', axis: 'vds', step: 0.2, devices: ['sw1', 'sw2'] }]);
    expect(values['amp.id'].error).toBeGreaterThan(0);
  });

  it('is named where the design gives no result on a shifted table', () => {
    // Held at its width, this device needs the highest gate voltage of the table for its current,
    // so a shift that takes current away leaves it without a gate voltage.
    const full = interpolate(coarse.grid, { l: 5e-7, vds: 0.4, vsb: 0.4, vgs: 1.2 }, ['id']).id;
    const doc = device(
      { L: 5e-7, VD: 0.4 },
      {
        params: params({ ...AT, L: 5e-7, VD: 0.4, W: coarse.meta.W!, I: full * (1 - 1e-9) }),
        givens: { W: 'W', L: 'L', id: 'I', vds: 'VD', vsb: 'VB' },
      },
    );
    const { gaps, values } = errorsOf(doc);
    expect(gaps).toEqual([{ why: 'no-result', axis: 'vsb' }]);
    expect(values.vgs).toEqual({ error: 0 });
  });

  it('is named where the sheet has no sized design', () => {
    const doc = device({}, { givens: { L: 'L', id: '1e-6', gm_id: '500', vds: 'VD', vsb: 'VB' } });
    expect(errorsOf(doc)).toEqual({
      values: {},
      checks: {},
      reads: [],
      gaps: [{ why: 'no-design' }],
    });
  });

  it('is named at a range end that has no answer, and the centre has its errors', () => {
    const doc = device(
      {},
      {
        operatingRange: [
          { name: 'far', set: { VD: '3' } },
          { name: 'near', set: { VD: '0.7' } },
        ],
      },
    );
    const [centre, far, near] = tableErrors(doc, deviceOn(coarse), TT, none);
    expect(centre.gaps).toEqual([]);
    expect(centre.rangeEnd).toBeUndefined();
    expect(far).toEqual({
      rangeEnd: 'far',
      values: {},
      checks: {},
      reads: [],
      gaps: [{ why: 'no-answer' }],
    });
    expect(near.rangeEnd).toBe('near');
    expect(near.reads.find((r) => r.axis === 'vds')?.at).toBe(0.7);
    expect(near.values.id.error).toBeGreaterThan(0);
  });
});

describe('the margin rule', () => {
  // At this point the current has an error well under 1 %.
  const at = { L: 5e-7, VD: 0.4 };
  const { values } = errorsOf(device(at));
  const id = runConditions(device(at), deviceOn(coarse), [TT], none)[0].result!.values.id;
  const share = values.id.error / id;

  /** The marks of `id >= limit`, at the centre or at a range end. */
  const marksOf = (limit: number, more: Partial<SheetDoc> = {}, end?: string) => {
    const doc = device(
      {},
      {
        params: params({ ...AT, ...at, limit }),
        checks: [{ id: 'current', kind: 'spec', lhs: 'id', op: '>=', rhs: 'limit' }],
        ...more,
      },
    );
    const dev = deviceOn(coarse);
    const run = runConditions(doc, dev, [TT], none)[0].result!;
    const check = treeCheckResults(run).get(end ? `${end}@current` : 'current')!;
    const errors = tableErrors(doc, dev, TT, none).find((p) => p.rangeEnd === end)!;
    return {
      check,
      errors: errors.checks.current,
      marks: tableErrorMarks(check, errors.checks.current),
    };
  };

  it('reads a point whose error is under the limit of a value', () => {
    expect(share).toBeGreaterThan(1e-3);
    expect(share).toBeLessThan(TABLE_ERROR_LIMIT);
  });

  it('marks a check whose margin is smaller than its error, pass or fail', () => {
    for (const sign of [1, -1]) {
      const { check, errors, marks } = marksOf(id * (1 - (sign * share) / 2));
      expect(Math.sign(check.rawMargin)).toBe(sign);
      expect(errors.margin.error / values.id.error).toBeCloseTo(1, 9);
      expect(marks).toEqual({ lhs: true, rhs: false, within: true });
    }
  });

  it('leaves a check alone whose margin is larger than its error', () => {
    expect(marksOf(id * (1 - 2 * share)).marks).toEqual({ lhs: false, rhs: false, within: false });
  });

  it('marks a check with no margin at all where the error is real', () => {
    const { check, marks } = marksOf(id);
    expect(check.rawMargin).toBe(0);
    expect(marks.within).toBe(true);
  });

  it('does not mark a check with no margin where the error is rounding noise', () => {
    // Both sides are one current, so they move together to the last digits.
    const { check, errors, marks } = marksOf(0, {
      checks: [{ id: 'current', kind: 'spec', lhs: 'gm_id*id', op: '>=', rhs: 'gm*(1 - 1e-15)' }],
    });
    expect(Math.abs(check.rawMargin / check.lhsValue)).toBeLessThan(1e-14);
    expect(errors.lhs.error).toBeGreaterThan(0);
    expect(errors.margin).toEqual({ error: 0 });
    expect(marks).toEqual({ lhs: false, rhs: false, within: false });
  });

  it('reads the margin and the error of a range end at that end', () => {
    // The end reads the device at a stored body bias, so the current there has no error; the
    // centre has one.
    const range = { operatingRange: [{ name: 'low', set: { VB: '0.3' } }] };
    const low = interpolate(coarse.grid, { l: 5e-7, vds: 0.4, vsb: 0.3, vgs: AT.VG }, ['id']).id;
    const limit = low * (AT.W / coarse.meta.W!) * (1 - 1e-4);
    expect(marksOf(limit, range, 'low').marks.within).toBe(false);
    const between = { operatingRange: [{ name: 'low', set: { VB: '0.2' } }] };
    const there = marksOf(limit, between, 'low');
    expect(there.errors.margin.error).toBeGreaterThan(0);
    const near = marksOf(there.check.lhsValue * (1 - 1e-4), between, 'low');
    expect(near.marks).toEqual({ lhs: true, rhs: false, within: true });
    expect(marksOf(there.check.lhsValue * (1 - 1e-4), between).marks.within).toBe(false);
  });
});

describe('where a number is marked', () => {
  const e = (error: number): CheckTableError['lhs'] => ({ error });
  const check = (lhsValue: number, rhsValue: number) => ({
    lhsValue,
    rhsValue,
    rawMargin: lhsValue - rhsValue,
  });

  it('is above 1 % of the number, whatever its sign', () => {
    expect(tableErrorMarked(-2, e(0.021))).toBe(true);
    expect(tableErrorMarked(-2, e(0.019))).toBe(false);
    expect(tableErrorMarked(0, e(0))).toBe(false);
    expect(tableErrorMarked(0, e(1e-9))).toBe(true);
  });

  it('reads an error in dB as the ratio it is', () => {
    // 1 % is 0.0864 dB, on a gain of 60 dB as on one of 3 dB.
    expect(tableErrorMarked(60, e(0.09), 'dB')).toBe(true);
    expect(tableErrorMarked(3, e(0.08), 'dB')).toBe(false);
  });

  it('gives each side its own mark, and the larger error the mark of the margin alone', () => {
    const errors = (lhs: number, rhs: number, margin: number): CheckTableError => ({
      lhs: e(lhs),
      rhs: e(rhs),
      margin: e(margin),
    });
    expect(tableErrorMarks(check(100, 50), errors(2, 0.1, 2))).toEqual({
      lhs: true,
      rhs: false,
      within: false,
    });
    expect(tableErrorMarks(check(100, 99.9), errors(0.2, 0.3, 0.4))).toEqual({
      lhs: false,
      rhs: true,
      within: true,
    });
    // Errors that cancel leave a margin the table can decide.
    expect(tableErrorMarks(check(100, 99.5), errors(3, 3, 0.1)).within).toBe(false);
  });
});

describe('the device that causes most of an error', () => {
  const sheet = device({ L: 5e-7, VB: 0 }, { provides: ['id'] });
  const two = (vb: number, expr: string): SheetDoc =>
    notACircuit({
      title: 'Two devices',
      params: params({ VB_a: 0.4, VB_b: vb }),
      blocks: [
        { name: 'a', doc: sheet, params: { VB: 'VB_a' } },
        { name: 'b', doc: sheet, params: { VB: 'VB_b' } },
      ],
      equations: [{ name: 'out', expr }],
      checks: [{ id: 'some', kind: 'spec', lhs: 'out', op: '>=', rhs: '0' }],
    });
  const named = (doc: SheetDoc): string | undefined => {
    const dev = deviceOn(coarse);
    const [errors] = tableErrors(doc, dev, TT, none);
    const by = [{ value: 'out' } as const, { check: 'some', side: 'margin' } as const].map((of) =>
      tableErrorDevice(doc, dev, TT, none, undefined, TT, errors, of),
    );
    expect(by[0]).toEqual(by[1]);
    return by[0]?.device;
  };

  it('is the only one between two stored points', () => {
    const doc = two(0.3, 'a__id + b__id');
    expect(
      named({
        ...doc,
        blocks: doc.blocks!.map((b) => ({ ...b, params: { ...b.params, VD: '0.4' } })),
      }),
    ).toBe('a');
  });

  it('is the one without which less than half of the error remains', () => {
    expect(named(two(0.5, '10*a__id + b__id/10'))).toBe('a');
    expect(named(two(0.5, 'a__id/100 + b__id'))).toBe('b');
  });

  /** Three equal devices between stored points, and an equation over their currents. */
  const three = (expr: string): SheetDoc => {
    const pair = two(0.4, expr);
    return { ...pair, blocks: [...pair.blocks!, { ...pair.blocks![0], name: 'c' }] };
  };

  it('is the one that causes most, where another causes more than half as well', () => {
    // Without a, 40 % of the error remains. Without b, none does.
    expect(named(three('0.6*a__id + b__id - 0.6*c__id'))).toBe('b');
  });

  it('is none where three devices share the error, or two cancel most of each other', () => {
    expect(named(three('a__id + b__id + c__id'))).toBeUndefined();
    expect(named(two(0.42, 'a__id/b__id'))).toBeUndefined();
  });
});

describe('a transistor sized by itself', () => {
  const bias = { vds: 0.5, vsb: 0.4 };
  const pair = { L: 7e-7, gm_id: 12, id: 2e-5 };
  const widthOn = (table: DeviceTable): number =>
    sizeDevice({ ...pair, table: fixTable(table, bias) }).W;

  it('has the error of its width where the pair that sizes it is held', () => {
    const { values, reads, gaps } = sizingTableErrors({ ...pair, table: coarse }, bias)!;
    const change = (axis: string, by: ShiftBy): number =>
      widthOn({ ...coarse, grid: shiftedGrid(coarse.grid, { axis, by }) }) - widthOn(coarse);
    const along = (axis: string): number =>
      largest(
        change(axis, 'near'),
        change(axis, 'far'),
        ...(axis === 'l' ? [change(axis, 'straight')] : []),
      );
    expect(gaps).toEqual([]);
    expect(values.W.error).toBeGreaterThan(0);
    expect(values.W.error).toBeCloseTo(along('l') + along('vds') + along('vsb'), 15);
    for (const held of ['gm_id', 'id', 'gm']) expect(values[held].error, held).toBeLessThan(1e-12);
    expect(reads.map((r) => [r.axis, r.at])).toEqual([
      ['l', 7e-7],
      ['vds', 0.5],
      ['vsb', 0.4],
    ]);
  });

  it('has the errors of the numbers that the caller calculates from it', () => {
    const { values } = sizingTableErrors({ ...pair, table: coarse }, bias, (r) => ({
      area: r.W * pair.L,
    }))!;
    expect(values.area.error).toBeCloseTo(values.W.error * pair.L, 18);
  });

  it('has none at stored points, and no estimate where the pair can’t be met', () => {
    const stored = { table: coarse, ...pair, L: 5e-7 };
    const { values } = sizingTableErrors(stored, { vds: 0.4, vsb: 0.3 })!;
    expect(values.W.error).toBe(0);
    expect(sizingTableErrors({ ...stored, gm_id: 500 }, bias)).toBeUndefined();
  });
});

describe('a library sheet', () => {
  it('has the numbers of its corner check under its errors, and one entry for each point', () => {
    const { doc } = loadLibrary().find((s) => s.file === 'otas/differential-pair-tail.json')!;
    const dev = deviceOn(coarse, relabelled(coarse, 'ss'));
    const runs = runConditions(doc, dev, [TT, SS], none, REFS, TT);
    const errors = tableErrors(doc, dev, SS, none, REFS, TT, { runs });
    expect(errors.map((p) => p.rangeEnd)).toEqual(runs[1].points.map((p) => p.rangeEnd));
    expect(errors.length).toBeGreaterThan(1);
    const only = (points: 'centre' | 'ends'): PointTableErrors[] =>
      tableErrors(doc, dev, SS, none, REFS, TT, { runs, points });
    expect([...only('centre'), ...only('ends')]).toEqual(errors);
    for (const p of errors) {
      expect(p.gaps.filter((g) => g.why === 'no-design' || g.why === 'no-answer')).toEqual([]);
      expect(Object.keys(p.checks).length).toBeGreaterThan(0);
    }
    for (const name of Object.keys(runs[1].result!.values))
      expect(errors[0].values[name], name).toBeDefined();
    expect(Object.values(errors[0].values).some((e) => e.error > 0)).toBe(true);
  });
});
