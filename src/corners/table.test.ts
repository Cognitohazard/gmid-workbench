import { describe, expect, it } from 'vitest';
import { ota } from '../sheet/file/circuits.fixtures';
import { amplifier } from '../sheet/file/file.fixtures';
import { readSheet, type FileSheet } from '../sheet/file';
import { treeCheckResults, type LinedSheet } from '../sheet';
import type { ConditionKey } from '../types';
import { SLOW, TYPICAL, deviceOf, devices } from './conditions.fixtures';
import { aggregateConditionRuns, runConditions, type ConditionRun } from './index';
import { cornerTable, resultAt, type CornerCell } from './table';

// Sheet files that are sized at one condition and checked at a second one.

const [tt, ss] = [TYPICAL, SLOW];
const ff: ConditionKey = { corner: 'ff', temp: 27 };
const sheetOf = (file: FileSheet): LinedSheet => readSheet(file).lines!;
const runsOf = (file: FileSheet, keys = [tt, ss]): ConditionRun[] =>
  runConditions(sheetOf(file), devices.n, keys, deviceOf, undefined, tt);
const at = (runs: readonly ConditionRun[], key: ConditionKey, k: number): CornerCell =>
  cornerTable(runs).rows.find((r) => r.key === key)!.cells[k];

const gain = (rhs: number, kind = 'critical', id = 'gain') => ({
  id,
  kind,
  lhs: 'A0',
  op: '>=',
  rhs,
});
const current = (rhs: number) => ({ id: 'power', kind: 'critical', lhs: 'I1', op: '<=', rhs });
/** The gain of the amplifier at each corner of `runs`, in the order of the columns. */
const gains = (runs: readonly ConditionRun[]): number[] =>
  runs.flatMap(({ result }) => {
    const [lo, hi] = result!.rangeEnds!;
    return [lo, result!, hi].map((e) => e.checks.find((c) => c.id === 'gain')!.lhsValue);
  });

/** The OTA with an input and a supply that each have a range. */
const twoRanges = (min = 0.8): FileSheet => {
  const spec = { owner: 'spec', unit: 'V' };
  const params = [
    ...ota().params!,
    { ...spec, name: 'V_cm', value: 0.9, operatingRange: { min, max: 1.2 } },
    { ...spec, name: 'VDD', value: 1.8, operatingRange: { min: 1.6, max: 1.9 } },
  ];
  return ota({
    params,
    imposed: { vdd: 'VDD', inp: 'V_cm', inn: 'V_cm', vb: 'find' },
    equations: [{ name: 'A0', expr: 'M1.gm/(M2.gds + M4.gds)' }],
    checks: [gain(20)],
  });
};

describe('the columns of the corner table', () => {
  it('puts the design point between the two ends of a range', () => {
    const { columns, rows } = cornerTable(runsOf(amplifier()));
    expect(columns).toEqual([
      { rangeEnd: 'V_out=lo', axes: [{ param: 'V_out', end: 'lo', value: 0.7 }] },
      { axes: [{ param: 'V_out', value: 0.9 }] },
      { rangeEnd: 'V_out=hi', axes: [{ param: 'V_out', end: 'hi', value: 1.1 }] },
    ]);
    expect(rows.map((r) => [r.key, r.design])).toEqual([
      [tt, 'sized'],
      [ss, 'checked'],
    ]);
    expect(rows[1].cells.map((c) => [c.key, c.rangeEnd, c.index])).toEqual([
      [ss, 'V_out=lo', 1],
      [ss, undefined, 0],
      [ss, 'V_out=hi', 2],
    ]);
  });

  it('puts the design point between the ends of the first range where there are two', () => {
    const { columns } = cornerTable(runsOf(twoRanges(), [tt]));
    expect(columns.map((c) => c.axes.map((a) => a.value))).toEqual([
      [0.8, 1.6],
      [0.8, 1.9],
      [0.9, 1.8],
      [1.2, 1.6],
      [1.2, 1.9],
    ]);
  });

  it('puts a named range end, which is no corner of the axes, after them', () => {
    const lines = sheetOf(amplifier());
    const named = { ...lines, operatingRange: [{ name: 'hot-supply', set: { VDD: '1.9' } }] };
    const runs = runConditions(named, devices.n, [tt], deviceOf, undefined, tt);
    const { columns, rows } = cornerTable(runs);
    expect(columns.map((c) => c.rangeEnd)).toEqual([
      'V_out=lo',
      undefined,
      'V_out=hi',
      'hot-supply',
    ]);
    expect(columns[3].axes).toEqual([]);
    expect(rows[0].cells.map((c) => c.index)).toEqual([1, 0, 2, 3]);
  });

  it('has one column where the sheet has no range', () => {
    const { columns, rows } = cornerTable(runsOf(ota()));
    expect(columns).toEqual([{ axes: [] }]);
    expect(rows.map((r) => r.cells.length)).toEqual([1, 1]);
  });

  it('reads the values of a range at a condition that was run', () => {
    const [sized, missing] = runsOf(amplifier(), [tt, ff]);
    const { columns } = cornerTable([missing, sized]);
    expect(columns.map((c) => c.axes[0].value)).toEqual([0.7, 0.9, 1.1]);
  });

  it('is empty where nothing was run', () => {
    expect(cornerTable([])).toEqual({ columns: [], rows: [] });
  });
});

describe('a cell of the corner table', () => {
  it('names the tightest requirement at a corner that complies', () => {
    const runs = runsOf(amplifier({ checks: [gain(15), current(2.2e-5)] }));
    expect(at(runs, tt, 1)).toEqual({
      key: tt,
      index: 0,
      verdict: 'compliant',
      check: { id: 'power', marginPct: expect.closeTo(0.0909, 4) as number },
      fails: 0,
    });
  });

  it('names the requirement that fails worst, and counts the others that fail', () => {
    const highest = Math.max(...gains(runsOf(amplifier())));
    const checks = [gain(1.1 * highest), gain(4 * highest, 'critical', 'more'), current(3e-5)];
    const cell = at(runsOf(amplifier({ checks })), ss, 0);
    expect(cell).toMatchObject({ verdict: 'non-compliant', check: { id: 'more' }, fails: 2 });
    expect(cell.check!.marginPct).toBeLessThan(-0.7);
  });

  it('keeps the verdict where only an advisory requirement is missed', () => {
    const checks = [gain(1e4, 'advisory', 'wish'), gain(5)];
    const { rows } = cornerTable(runsOf(amplifier({ checks })));
    for (const cell of rows.flatMap((r) => r.cells))
      expect(cell).toMatchObject({ verdict: 'compliant', check: { id: 'gain' }, fails: 0 });
  });

  it('has as many compliant cells as the count of the runs', () => {
    const sorted = gains(runsOf(amplifier())).sort((a, b) => a - b);
    // Two of the six corners have less gain than this.
    const runs = runsOf(amplifier({ checks: [gain((sorted[1] + sorted[2]) / 2)] }));
    // A condition that was asked for twice is one row.
    const { rows } = cornerTable([...runs, runs[1]]);
    const comply = rows.flatMap((r) => r.cells).filter((c) => c.verdict === 'compliant');
    expect(comply).toHaveLength(4);
    expect(aggregateConditionRuns(runs).checkedPoints).toMatchObject({ compliant: 4, total: 6 });
  });

  it('has no verdict and no check at a condition without a table', () => {
    const { columns, rows } = cornerTable(runsOf(amplifier(), [tt, ff]));
    expect(columns).toHaveLength(3);
    expect(rows[1]).toMatchObject({ key: ff, design: 'checked' });
    for (const cell of rows[1].cells) {
      expect(cell.verdict).toBeUndefined();
      expect(cell.check).toBeUndefined();
    }
  });

  it('has its verdict and no check where the design gives no answer', () => {
    // An input at 0.2 V would need the tail below ground.
    const runs = runsOf(twoRanges(0.2), [tt]);
    expect(at(runs, tt, 0)).toMatchObject({ verdict: 'no-operating-point', fails: 0 });
    expect(at(runs, tt, 0).check).toBeUndefined();
    const [run] = runs;
    const verdict = { verdict: 'undetermined', failed: [], unknown: [] } as const;
    const open = { ...run, points: run.points.map((p) => ({ ...p, verdict })) } as ConditionRun;
    expect(at([open], tt, 0)).toMatchObject({ verdict: 'undetermined', fails: 0 });
    expect(at([open], tt, 0).check).toBeUndefined();
  });
});

describe('the full result at one corner', () => {
  const askAt =
    (file: FileSheet, key: ConditionKey, runs: readonly ConditionRun[]) => (k: number) => {
      const { rangeEnd } = at(runs, key, k);
      const point = { key, ...(rangeEnd === undefined ? {} : { rangeEnd }) };
      return resultAt(sheetOf(file), devices.n, point, deviceOf, undefined, tt, { runs });
    };

  it('is the calculation of the run, with every value of the sheet', () => {
    const file = twoRanges();
    const runs = runsOf(file);
    for (const key of [tt, ss]) {
      const run = runs.find((r) => r.key === key)!;
      const ask = askAt(file, key, runs);
      for (const k of [0, 1, 3, 4]) {
        const end = run.result!.rangeEnds![at(runs, key, k).index - 1];
        const res = ask(k)!;
        expect(treeCheckResults(res)).toEqual(treeCheckResults(end));
        expect(res.items).toEqual(end.items);
        expect(res.designPoint!.verdict).toBe(at(runs, key, k).verdict);
        expect(res.values).toMatchObject(end.solved);
        expect(new Set(Object.keys(res.values))).toEqual(new Set(Object.keys(run.result!.values)));
      }
      expect(ask(2)).toBe(run.result);
    }
  });

  it('keeps the sizes of the design, and gives each transistor its point at the corner', () => {
    const file = twoRanges();
    const runs = runsOf(file);
    const end = askAt(file, ss, runs)(4)!;
    const design = runs[0].result!;
    expect(end.values.M1__W).toBeCloseTo(design.values.M1__W, 12);
    expect(end.values.M2__vds).not.toBeCloseTo(design.values.M2__vds, 2);
    // A gm/ID of 15 sized M1. It has another one at this corner.
    const { M1__gm, M1__id, M1__gm_id } = end.values;
    expect(design.values.M1__gm_id).toBeCloseTo(15, 9);
    expect(M1__gm_id).toBeCloseTo(M1__gm / M1__id, 9);
    expect(M1__gm_id).not.toBeCloseTo(15, 0);
  });

  it('is not there where the corner was not calculated', () => {
    const file = amplifier();
    const runs = runsOf(file, [tt, ff]);
    const ask = askAt(file, ff, runs);
    expect([ask(0), ask(1), ask(2)]).toEqual([undefined, undefined, undefined]);
  });

  it('is not there at an end whose own entry gives no value', () => {
    // The low end lies above the design value, so the range does not hold it.
    const lines = sheetOf(amplifier());
    const axes = [{ param: 'V_out', lo: '1.0', hi: '1.1' }];
    const sheet = { ...lines, operatingAxes: axes };
    const runs = runConditions(sheet, devices.n, [tt], deviceOf, undefined, tt);
    expect(at(runs, tt, 0).verdict).toBe('undetermined');
    const point = { key: tt, rangeEnd: 'V_out=lo' };
    expect(resultAt(sheet, devices.n, point, deviceOf, undefined, tt, { runs })).toBeUndefined();
  });
});
