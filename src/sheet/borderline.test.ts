// Borderline: a design that misses by less than the error of the table. The error of the current of one
// transistor at typed voltages follows by hand from single reads of the same table with one shift.

import { describe, expect, it, vi } from 'vitest';
import type { ConditionKey, DeviceTable } from '../types';
import { withCondition } from '../condition';
import {
  aggregateConditionRuns,
  groupDevices,
  missedChecks,
  pointCheck,
  runConditions,
  sweepAtCondition,
  withTableErrors,
  worstPointByCheck,
  type ConditionRun,
} from '../corners';
import { checkedPointsText, pointText } from '../corners/describe';
import { tableErrors } from '../corners/tableerror';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { interpolate, shiftedGrid, type ShiftBy } from '../read';
import { UNIT_SPACE } from '../units';
import { Calculation } from './calculate';
import {
  describe as textOfItem,
  findingLines,
  fixOf,
  lineText,
  standardProblems,
  verdictReason,
  type Line,
} from './describe';
import { split, type FileSheet } from './file';
import { ota, wired } from './file/circuits.fixtures';
import { linesOfFile, oneTransistor, searching, sought } from './file/file.fixtures';
import { evaluatePartly, holdDesign } from './held';
import { runSheet, sweepSheet, withParams, type SheetResult } from './index';
import { sizedNetlist, spiceText } from './spice';
import { errorsAt, failsOf } from './tableerror';
import type { Cause } from './states';
import { withoutLengthNotes } from './trial.fixtures';

const VOLTAGES = {
  vds: { min: 0, max: 1.8, step: 0.2 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
};
const coarse = generateDemoDevice(VOLTAGES);
const AT = { W: 5e-6, L: 7e-7, VG: 0.6, VD: 0.5, VB: 0.4 };

/** The current of the transistor at AT, and the error of a verdict on it: the largest change along each axis. */
function currentOf(table: DeviceTable, at: Partial<typeof AT> = {}): { id: number; error: number } {
  const { W, L, VG, VD, VB } = { ...AT, ...at };
  const read = (grid: DeviceTable['grid']): number =>
    (W / table.meta.W!) * interpolate(grid, { l: L, vds: VD, vsb: VB, vgs: VG }, ['id']).id;
  const id = read(table.grid);
  const along = (axis: string, ...by: ShiftBy[]): number =>
    Math.max(...by.map((b) => Math.abs(read(shiftedGrid(table.grid, { axis, by: b })) - id)));
  const isBetween = ![...table.grid.axes[0].values].includes(L);
  const length = isBetween
    ? along('l', 'near', 'far', 'straight', 'below', 'above', 'lower', 'upper')
    : 0;
  return { id, error: length + along('vds', 'near', 'far') + along('vsb', 'near', 'far') };
}

type Check = NonNullable<FileSheet['checks']>[number];
const atMost = (rhs: string | number, over: Partial<Check> = {}): Check =>
  ({ id: 'I_max', kind: 'critical', lhs: 'I', op: '<=', rhs, ...over }) as Check;

/** The transistor at typed voltages, with checks. `most` is the high end of the operating range of a value. */
const device = (checks: Check[], at: Partial<typeof AT> = {}, most: Partial<typeof AT> = {}) =>
  linesOfFile(
    oneTransistor(
      { W: 'W', L: 'L', vgs: 'VG', vds: 'VD', vsb: 'VB' },
      {
        params: Object.entries({ ...AT, ...at }).map(([name, value]) => {
          const max = (most as Record<string, number>)[name];
          return { name, owner: 'spec', value, ...(max ? { operatingRange: { max } } : {}) };
        }),
        equations: [{ name: 'I', expr: 'M1.id', unit: 'A' }],
        checks,
      },
    ),
  );

const run = (sheet: ReturnType<typeof device>, table = coarse): SheetResult =>
  runSheet(sheet, table);
const plain = (l: Line): string => lineText(l).replaceAll(UNIT_SPACE, ' ');
const reason = (r: SheetResult): string[] => verdictReason(r.verdict!, r.items).map(plain);

describe('a requirement that fails', () => {
  const { id, error } = currentOf(coarse);

  it('is borderline while it misses by less than the error of its margin', () => {
    const verdict = (part: number): string | undefined =>
      run(device([atMost(id - part * error)])).verdict?.verdict;
    expect([-0.5, -0.001].map(verdict)).toEqual(['compliant', 'compliant']);
    expect([0.001, 0.5, 0.999].map(verdict)).toEqual(['borderline', 'borderline', 'borderline']);
    expect([1.001, 2].map(verdict)).toEqual(['non-compliant', 'non-compliant']);
  });

  /** The limit of a `==` that the current misses by `part` of the error, `side` 1 above it and -1 below it. */
  const missedBy = (part: number, side: 1 | -1, tolPct = 0.1): number =>
    (id - side * part * error) / (1 + (side * tolPct) / 100);

  it.each([
    ['without a tolerance', undefined],
    ['with ± 1 %', 1],
    ['with an exact match', 0],
  ])('has the same edge above and below the limit of a ==, %s', (_, tolPct) => {
    const verdict = (part: number, side: 1 | -1): string | undefined =>
      run(device([atMost(missedBy(part, side, tolPct), { op: '==', tolPct })])).verdict?.verdict;
    for (const side of [1, -1] as const) {
      expect([0.05, 0.95, 0.999].map((part) => verdict(part, side))).toEqual(
        Array.from({ length: 3 }, () => 'borderline'),
      );
      expect([1.001, 1.05].map((part) => verdict(part, side))).toEqual([
        'non-compliant',
        'non-compliant',
      ]);
    }
  });

  it('says how far the value is from the limit of a ==, and how far outside its tolerance', () => {
    const limit = missedBy(0.5, 1, 1);
    const above = ((id - limit) / limit) * 100;
    const lines = reason(run(device([atMost(limit, { op: '==', tolPct: 1 })])));
    expect(lines[1]).toMatch(
      /^I is [\d.]+ µA, and I_max requires a value equal to [\d.]+ µA ± 1 %\.$/,
    );
    expect(lines[2]).toMatch(
      /^It is [\d.]+ % above, [\d.]+ % outside its tolerance, and its table error is [\d.]+ %\.$/,
    );
    expect(parseFloat(lines[2].slice(6))).toBeCloseTo(above, 0);
    const below = reason(run(device([atMost(missedBy(3, -1), { op: '==' })])));
    expect(below[2]).toMatch(/^It is [\d.]+ % below\.$/);
  });

  it('judges a == with zero by the error of the table alone', () => {
    const missed = (part: number): SheetResult =>
      run(device([atMost(0, { lhs: `I - ${id - part * error}`, op: '==', tolPct: 1 })]));
    for (const side of [1, -1]) {
      expect(missed(side * 0.95).verdict?.verdict).toBe('borderline');
      expect(missed(side * 1.05).verdict?.verdict).toBe('non-compliant');
    }
    expect(reason(missed(0.5))[2]).toMatch(/^The margin is /);
    expect(reason(missed(3))[2]).toBe(undefined);
  });

  it('says by how much, and what to simulate', () => {
    const r = run(device([atMost(id - 0.5 * error)]));
    const lines = reason(r);
    expect(lines[0]).toBe('I_max misses by less than the error of the table.');
    expect(lines[2]).toMatch(/^The margin is −[\d.]+ %, and its table error is [\d.]+ %\.$/);
    expect(lines[3]).toBe('Simulate M1 at L = 700 nm to find out.');
    for (const l of verdictReason(r.verdict!, r.items)) expect(standardProblems(l)).toEqual([]);
    // A clear miss reads as before.
    expect(reason(run(device([atMost(id - 2 * error)])))[0]).toBe('I_max fails.');
  });

  it('does not decide beside a clear miss or beside a requirement with no number', () => {
    const near = atMost(id - 0.5 * error);
    const clear = atMost(id - 3 * error, { id: 'clear' });
    const unknown = atMost('log10(0 - W)', { id: 'unknown' });
    const names = (...checks: Check[]) => {
      const { verdict } = run(device(checks));
      return [verdict?.verdict, ...verdict!.failed.map((f) => f.name)];
    };
    expect(names(near)).toEqual(['borderline', 'I_max']);
    expect(names(near, clear)).toEqual(['non-compliant', 'clear']);
    expect(names(near, unknown)).toEqual(['undetermined', 'unknown']);
    expect(names(near, clear, unknown)).toEqual(['non-compliant', 'clear']);
    expect(names({ ...near, kind: 'advisory' })).toEqual(['compliant']);
  });

  it('is not compared in a trial, which says so', () => {
    const at = (part: number) =>
      runSheet(device([atMost(id - part * error)]), coarse, undefined, { trial: true });
    expect(at(0.5).verdict).toMatchObject({ verdict: 'non-compliant', notCompared: true });
    expect(at(-0.5).verdict).toEqual(run(device([atMost(id + 0.5 * error)])).verdict);
    expect(run(device([atMost(id - 2 * error)])).verdict).not.toHaveProperty('notCompared');
  });

  it('is decided by its number where its error is not known, and the message has no hint', () => {
    // A table with two lengths shows nothing of the error between them. The voltages are stored ones.
    const two = generateDemoDevice({ lengths: [5e-7, 1e-6], ...VOLTAGES });
    const stored = { VD: 0.4, VB: 0.3 };
    const r = run(device([atMost(currentOf(two, stored).id * 0.9999)], stored), two);
    expect(r.verdict?.verdict).toBe('non-compliant');
    expect(failsOf(r.items!.find(failsOf)!)?.tableError?.gaps).toMatchObject([
      { why: 'two-points', axis: 'l' },
    ]);
    expect(reason(r)).toHaveLength(3);
  });
});

describe('a value that is found outside its typed range', () => {
  const byChannel = { n: coarse, p: signedMirrorDemo(coarse) };
  const tables = Object.assign((name: string) => byChannel[name as 'n' | 'p'], {
    byPolarity: (q: 'n' | 'p') => [q],
  });
  /** A source follower at a length between two stored ones. Its current and its gm give its gm/ID, 12 /V. */
  const follower = (over: Partial<FileSheet> = {}): FileSheet => ({
    formatVersion: 3,
    title: 'source follower',
    params: [{ name: 'g', owner: 'choice', value: 'find', unit: '1/V' }],
    ports: ['vdd', 'out'],
    imposed: { vdd: 1.8, in: 1.1 },
    transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 7e-7, gm_id: 'g' }],
    elements: [{ name: 'is', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    required: { 'M1.gm': 1.2e-4 },
    ...over,
  });
  const calculated = (file: FileSheet, range?: [string, object]): SheetResult => {
    const { sheet, design } = split(file);
    const values = range && { [range[0]]: { value: 'find' as const, range: range[1] } };
    const lines = linesOfFile(sheet, { ...design, values: { ...design.values, ...values } });
    return runSheet(lines, coarse, tables);
  };
  const { g, 'V(out)': out } = calculated(follower()).values;
  const least = (lhs: string, op: '<=' | '>=', rhs: number): Partial<FileSheet> => ({
    checks: [{ id: 'limit', kind: 'critical', lhs, op, rhs }],
  });

  it.each([
    ['a gm/ID', 0.05, 'borderline'],
    ['a gm/ID', 2, 'borderline'],
    ['a gm/ID', 3, 'non-compliant'],
    ['a node voltage', 1e-3, 'borderline'],
    ['a node voltage', 0.03, 'borderline'],
    ['a node voltage', 0.05, 'non-compliant'],
  ])(
    'has the verdict of a requirement with the same limit: %s that misses by %s',
    (of, by, verdict) => {
      const [range, required] =
        of === 'a gm/ID'
          ? [calculated(follower(), ['g', { max: g - by }]), least('M1.gm_id', '<=', g - by)]
          : [
              calculated(follower(), ['V(out)', { min: out + by }]),
              least('V(out)', '>=', out + by),
            ];
      expect(range.verdict?.verdict).toBe(verdict);
      expect(calculated(follower(required)).verdict?.verdict).toBe(verdict);
      // The design was found, so its numbers are there.
      expect(range.values['V(out)']).toBeCloseTo(out, 6);
      expect(range.verdict).not.toHaveProperty('notCompared');
    },
  );

  it('has the same verdict where a block uses the choice of the sheet around it', () => {
    const { required, ...rest } = follower();
    const kid = {
      ...{ ...rest, required, ports: ['vdd'], imposed: { in: 1.1 } },
      params: [{ name: 'g', owner: 'choice', unit: '1/V' }],
    };
    const around = (range: object) =>
      calculated(
        {
          formatVersion: 3,
          title: 'a follower in a block',
          params: [{ name: 'g_in', owner: 'choice', value: 'find', unit: '1/V' }],
          imposed: { vdd: 1.8 },
          blocks: [{ name: 'a', ref: 'kid', ports: { vdd: 'vdd' }, params: { g: 'g_in' } }],
          sheets: [{ name: 'kid', sheet: kid }],
        } as unknown as FileSheet,
        ['g_in', range],
      ).verdict?.verdict;
    expect([0.05, 3].map((by) => around({ max: g - by }))).toEqual(['borderline', 'non-compliant']);
  });

  it('says by how much, with every digit of the limit, and what to simulate', () => {
    const r = calculated(follower(), ['g', { max: 11.95 }]);
    expect(reason(r)).toEqual([
      expect.stringMatching(/^g 12\s\/\s11\.95\s−[\d.]+\s%\s±\s[\d.]+\s%, the end of its range\.$/),
      'M1.gm = 120 µS needs g = 12.',
      'Simulate M1 at L = 700 nm to find out.',
    ]);
    for (const l of verdictReason(r.verdict!, r.items)) expect(standardProblems(l)).toEqual([]);
  });

  it('is not compared in a trial, which says so', () => {
    const { sheet, design } = split(follower());
    const values = { ...design.values, g: { value: 'find' as const, range: { max: 11.95 } } };
    const lines = linesOfFile(sheet, { ...design, values });
    const { verdict } = runSheet(lines, coarse, tables, { trial: true });
    expect(verdict).toMatchObject({ verdict: 'non-compliant', notCompared: true });
  });
});

describe('the hint', () => {
  /** The hint for a requirement on the sum of the currents of transistors at typed voltages. */
  const hint = (...own: object[]) => {
    const states = { W: 5e-6, L: 7e-7, vgs: 0.6, vds: 0.4, vsb: 0.3 };
    const file = (limit: number) =>
      linesOfFile({
        formatVersion: 3,
        title: 'transistors side by side',
        params: [{ name: 'L_all', owner: 'choice', value: 7e-7, unit: 'm' }],
        transistors: own.map((o, i) => ({ name: `M${i + 1}`, type: 'n', ...states, ...o })),
        equations: [{ name: 'I', expr: own.map((_, i) => `M${i + 1}.id`).join(' + '), unit: 'A' }],
        checks: [atMost(limit)],
      } as unknown as FileSheet);
    const { I } = run(file(1)).values;
    const r = run(file(I * (1 - 1e-4)));
    expect(r.verdict?.verdict).toBe('borderline');
    return reason(r).at(-1);
  };

  it('names the transistor whose length the sheet writes', () => {
    expect(hint({ L: 'M2.L' }, {})).toBe('Simulate M2 at L = 700 nm to find out.');
    expect(hint({}, { L: 'M1.L' })).toBe('Simulate M1 at L = 700 nm to find out.');
  });

  it('names the same transistor for any order of the entries, where a value of the sheet gives the length', () => {
    const [m1, m2] = ['M1', 'M2'].map((name) => ({ name, L: 'L_all' }));
    expect(hint(m1, m2)).toBe('Simulate M1 at L = 700 nm to find out.');
    expect(hint(m2, m1)).toBe(hint(m1, m2));
  });

  it('names the length that gives most of the error, and the design where none does', () => {
    expect(hint({ W: 5e-5 }, { L: 1.4e-6 })).toBe('Simulate M1 at L = 700 nm to find out.');
    // Each of the three gives about a third of it.
    expect(hint({ L: 6.9e-7 }, {}, { L: 7.1e-7 })).toBe('Simulate the design to find out.');
    // At a stored length, the error comes from the voltages.
    expect(hint({ L: 5e-7, vsb: 0.4 })).toBe('Simulate the design to find out.');
  });
});

/** The same table at two corners. */
function atTwoCorners() {
  const TT: ConditionKey = { corner: 'tt', temp: 27 };
  const SS: ConditionKey = { corner: 'ss', temp: 27 };
  const relabelled = (corner: string): DeviceTable => {
    const r = withCondition(coarse, { corner });
    if (!r.ok) throw new Error(r.error);
    return r.table;
  };
  const devices = groupDevices([relabelled('tt'), relabelled('ss')])[0];
  return { devices, none: () => undefined, TT, SS };
}

describe('several points of one design', () => {
  const { devices, none, TT, SS } = atTwoCorners();
  const high = currentOf(coarse, { VD: 1.1 });
  const most = { VD: 1.1 };
  const limit = high.id - 0.3 * (high.id - currentOf(coarse).id);

  it('are borderline where the worst of them is, and name it', () => {
    expect(currentOf(coarse).id).toBeLessThan(limit);
    const r = run(device([atMost(limit)], {}, most));
    expect(r.designPoint?.verdict).toBe('compliant');
    expect(r.rangeEnds!.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'borderline']);
    expect(r.verdict).toMatchObject({
      verdict: 'borderline',
      decidedBy: [{ rangeEnd: r.rangeEnds![1].name }],
      failed: [{ name: 'I_max', end: r.rangeEnds![1].name }],
    });
    const clear = run(device([atMost(high.id - 2 * high.error)], {}, most));
    expect(clear.verdict?.verdict).toBe('non-compliant');
  });

  it('read alike from a run at one condition and from a corner check', () => {
    const sheet = device([atMost(limit)], {}, most);
    const own = run(sheet);
    const verdicts = ['compliant', 'compliant', 'borderline'];
    const [tt, ss] = runConditions(sheet, devices, [TT, SS], none, TT);
    expect(tt.result!.verdict).toEqual(own.verdict);
    expect(tt.points.map((p) => p.verdict?.verdict)).toEqual(verdicts);
    expect(ss.points.map((p) => p.verdict?.verdict)).toEqual(verdicts);
    const { checkedPoints, verdict } = aggregateConditionRuns([tt, ss]);
    expect(verdict?.verdict).toBe('borderline');
    expect(checkedPoints).toMatchObject({ compliant: 4, borderline: 2, total: 6 });
    expect(checkedPointsText(checkedPoints)).toMatchObject({
      chip: 'borderline at 2 of 6 points',
    });
    expect(pointText({ run: ss, index: 2 }).lines.map(plain).slice(1)).toEqual([
      'The sized design is borderline there, because I_max misses by less than the error of the table.',
      'Simulate M1 at L = 700 nm to find out.',
    ]);
  });
});

describe('a sweep', () => {
  const { devices, none, TT, SS } = atTwoCorners();
  // The current passes its limit 1 mV above the third number of VG, so the fourth is a near miss.
  const { id } = currentOf(coarse, { VG: 0.601 });
  const sheet = device([atMost(id)], {}, { VD: 0.6 });
  const numbers = [0.55, 0.59, 0.6, 0.602, 0.75];
  const ends = { min: 0.5, max: 0.8 };
  const at = (VG: number) => withParams(sheet, { VG });

  it.each(['checked', 'not-checked'] as const)(
    'gives each sample the verdict of the finished design with that number, with the range %s',
    (range) => {
      const swept = sweepSheet(sheet, 'VG', coarse, numbers, undefined, { ends, range });
      const own = numbers.map((v) => {
        const r = runSheet(at(v), coarse);
        return (range === 'checked' ? r.verdict : r.designPoint)?.verdict;
      });
      expect(swept.verdicts).toEqual(own);
      if (range === 'not-checked')
        expect(own.slice(1)).toEqual(['compliant', 'compliant', 'borderline', 'non-compliant']);
    },
  );

  it('does so for a design that is held at another corner', () => {
    const swept = sweepAtCondition(sheet, 'VG', devices, SS, none, { base: TT, points: 9, ends });
    const own = swept.x.map((v) => {
      const runs = runConditions(at(v), devices, [SS], none, TT);
      return runs[1].points[0].verdict?.verdict;
    });
    expect(swept.verdicts).toEqual(own);
    expect(own).toContain('non-compliant');
  });

  it('leaves the comparison out of a trial', () => {
    const options = { ends, trial: true };
    const { verdicts } = sweepSheet(sheet, 'VG', coarse, numbers, undefined, options);
    expect(verdicts[3]).toBe('non-compliant');
  });
});

describe('a result whose errors come later', () => {
  const TT: ConditionKey = { corner: 'tt', temp: 27 };
  const [devices] = groupDevices([coarse]);
  const none = () => undefined;
  const { id, error } = currentOf(coarse);
  /** The runs of a trial, compared with the errors that a second calculation gives for each point. */
  const inTwoSteps = (sheet: ReturnType<typeof device>): [ConditionRun[], ConditionRun[]] => {
    const first = runConditions(sheet, devices, [TT], none, TT, { trial: true });
    const options = { runs: first };
    const errors = tableErrors(sheet, devices, TT, none, TT, options);
    const errorsOf = (rangeEnd?: string) => errors.find((e) => e.rangeEnd === rangeEnd);
    return [first, withTableErrors(sheet, first, () => (_, end) => errorsOf(end))];
  };

  it('reads as one that is compared at once', () => {
    const near = atMost(id - 0.5 * error);
    // The search for a gate voltage that carries 1 A fails, so the design has a value without an answer.
    const unsolved = linesOfFile(
      oneTransistor(
        { W: 'W', L: 'L', vgs: 'VG', vds: 'VD', vsb: 'VB' },
        {
          params: Object.entries(AT).map(([name, value]) => ({ name, owner: 'spec', value })),
          equations: [
            { name: 'I', expr: 'M1.id', unit: 'A' },
            { name: 'none', expr: 'log10(0 - W)' },
          ],
          checks: [near, atMost(0, { id: 'other', lhs: 'none' })],
        },
      ),
    );
    const most = { VD: 1.1 };
    const high = currentOf(coarse, most);
    for (const sheet of [device([near]), device([atMost(high.id * 0.99)], {}, most), unsolved]) {
      const [first, second] = inTwoSteps(sheet);
      expect(first[0].result!.verdict).toMatchObject({
        verdict: 'non-compliant',
        notCompared: true,
      });
      expect(second).toEqual(withoutLengthNotes(runConditions(sheet, devices, [TT], none, TT)));
      expect(second[0].result!.verdict).not.toHaveProperty('notCompared');
    }
  });

  it('names a clear miss before a larger one that the table leaves open', () => {
    // A width is typed, so no table is read for it.
    const width = atMost(0.99 * AT.W, { id: 'width', lhs: 'W' });
    const [run] = runConditions(device([atMost(id - 0.4 * error), width]), devices, [TT], none);
    expect(run.result!.verdict).toMatchObject({
      verdict: 'non-compliant',
      failed: [{ name: 'width' }],
    });
    expect(pointCheck(run, 0)?.id).toBe('width');
    expect(missedChecks([run]).map((m) => m.ref.name)).toEqual(['width', 'I_max']);
  });

  it('shows a requirement at the condition of a clear miss, not where it misses by more within its error', () => {
    const SS: ConditionKey = { corner: 'ss', temp: 27 };
    // Every voltage and the length are stored ones of the second table, so it has no error there.
    const lengths = [5e-7, 7e-7, 1e-6];
    const fine = withCondition(
      generateDemoDevice({
        lengths,
        vds: { min: 0, max: 1.8, step: 0.1 },
        vsb: { min: 0, max: 0.8, step: 0.1 },
      }),
      { corner: 'ss' },
    );
    if (!fine.ok) throw new Error(fine.error);
    const [both] = groupDevices([coarse, fine.table]);
    const exact = currentOf(fine.table).id;
    expect(exact).toBeGreaterThan(id);
    const sheet = device([atMost(exact * 1.001, { op: '>=' })]);
    const runs = runConditions(sheet, both, [TT, SS], none, TT);
    expect(runs.map((r) => r.points[0].verdict?.verdict)).toEqual(['borderline', 'non-compliant']);
    expect(worstPointByCheck(runs).get('I_max')?.key).toEqual(SS);
    expect(missedChecks(runs).map((m) => m.at.key)).toEqual([SS]);
  });
});

describe('a table with two stored V_SB', () => {
  const two = generateDemoDevice({
    vds: { min: 0, max: 1.5, step: 0.1 },
    vsb: { min: 0, max: 0.6, step: 0.6 },
  });
  /** A transistor that is read between two stored points of V_SB alone. */
  const at = { L: 5e-7, VD: 0.5, VB: 0.3 };
  const { id } = currentOf(two, at);
  const byEnds = [0, 0.6].map((VB) => Math.abs(currentOf(two, { ...at, VB }).id - id));

  it('gives a requirement the error of the curves at the two of them', () => {
    const verdict = (miss: number): string | undefined =>
      run(device([atMost(id - miss)], at), two).verdict?.verdict;
    const error = Math.max(...byEnds);
    expect(verdict(0.99 * error)).toBe('borderline');
    expect(verdict(1.01 * error)).toBe('non-compliant');
  });

  it('gives a proof the same error', () => {
    const SOURCE = 0.3;
    const TYPED = 1e-5;
    /** M1 with its source at 0.3 V, against a typed current. It carries the most at the supply. */
    const against = (gate: number): SheetResult =>
      run(
        linesOfFile({
          formatVersion: 3,
          title: 'a source above ground',
          ports: ['vdd', 'a', 's'],
          imposed: { vdd: 1.2, a: gate, b: 'find', s: SOURCE },
          transistors: [
            { ...wired('M1', 'n', 'out a s gnd'), L: 5e-7, W: 1e-5 },
            { ...wired('M2', 'p', 'out b vdd vdd'), L: 5e-7, gm_id: 10, id: TYPED },
          ],
        } as unknown as FileSheet),
        two,
      );
    // A miss of a ratio is on its logarithm: how far the current is below the typed one, and how far the
    // curve at either end of V_SB moves it.
    const most = (gate: number, VB: number) =>
      Math.log(currentOf(two, { L: 5e-7, W: 1e-5, VG: gate - SOURCE, VD: 1.2 - SOURCE, VB }).id);
    const gateAt = (share: number): number => {
      let [lo, hi] = [0.3, 1.2];
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2;
        const own = most(mid, SOURCE);
        const error = Math.max(...[0, 0.6].map((VB) => Math.abs(most(mid, VB) - own)));
        if (Math.log(TYPED) - own > share * error) lo = mid;
        else hi = mid;
      }
      return lo;
    };
    expect(against(gateAt(0.98)).verdict?.verdict).toBe('borderline');
    expect(against(gateAt(1.02)).verdict?.verdict).toBe('no-operating-point');
  });
});

describe('a proof that compares two currents', () => {
  /** M1 with its gate at `gate`, and a typed current of 10 µA into the same node. */
  const against = (gate: number, table = coarse, low?: number): SheetResult =>
    run(
      linesOfFile({
        formatVersion: 3,
        title: 'two currents',
        params: [
          {
            name: 'V',
            owner: 'spec',
            value: 1.2,
            ...(low ? { operatingRange: { min: low } } : {}),
          },
        ],
        ports: ['vdd', 'a'],
        imposed: { vdd: 'V', a: gate, b: 'find' },
        transistors: [
          { ...wired('M1', 'n', 'out a gnd gnd'), L: 7e-7, W: 1e-5 },
          { ...wired('M2', 'p', 'out b vdd vdd'), L: 5e-7, gm_id: 10, id: 1e-5 },
        ],
      } as unknown as FileSheet),
      table,
    );
  /** The gate at which M1 carries the current with the whole supply across it. */
  const limit = (() => {
    let [lo, hi] = [0.2, 0.6];
    const carries = (VG: number) => currentOf(coarse, { W: 1e-5, VG, VD: 1.2, VB: 0 }).id;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (carries(mid) > 1e-5) hi = mid;
      else lo = mid;
    }
    return lo;
  })();
  const causeOf = (r: SheetResult): Cause =>
    r.items!.flatMap((i) => (i.kind === 'search' && i.status === 'failed' ? [i.cause] : []))[0];

  it('counts where one of them is a million times the other', () => {
    const r = against(0);
    expect(r.verdict?.verdict).toBe('no-operating-point');
    expect(plain(fixOf(causeOf(r))!)).toBe('Raise W of M1.');
  });

  it('is borderline where they miss by a small part of themselves', () => {
    const r = against(limit - 0.002);
    expect(r.verdict?.verdict).toBe('borderline');
    const item = r.items!.find((i) => i.kind === 'search' && i.status === 'failed')!;
    const lines = findingLines(textOfItem(item)).map(plain);
    expect(lines).toContain('Simulate M1 at L = 700 nm to find out.');
    expect(lines[0]).toMatch(/−[\d.]+ % at /);
  });

  it('is undetermined where the error is not known', () => {
    // A table with two lengths shows nothing of the error between them.
    const two = generateDemoDevice({ lengths: [5e-7, 1e-6], ...VOLTAGES });
    expect(against(0.05, two).verdict?.verdict).toBe('undetermined');
  });

  it('decides the sheet where the ends of a range wait for it', () => {
    const r = against(limit - 0.002, coarse, 1.1);
    expect(r.rangeEnds!.every((e) => !e.verdict)).toBe(true);
    expect(r.verdict?.verdict).toBe('borderline');
  });
});

/** The OTA with a requirement on its gain, `share` above the gain it has. */
const gainAbove = (share: number) => {
  const file = (limit: number) =>
    linesOfFile(
      ota({
        equations: [{ name: 'Av', expr: 'M1.gm/(M2.gds + M4.gds)', unit: 'V/V' }],
        checks: [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: limit }],
      }),
    );
  return file(run(file(0)).values.Av * (1 + share));
};

it('a netlist of a borderline design has the verdict and every size', () => {
  const sheet = gainAbove(1e-4);
  const net = sizedNetlist(sheet, run(sheet));
  expect(net.verdict).toBe('borderline');
  expect(net.devices.length).toBeGreaterThan(4);
  expect(net.devices.filter((d) => !d.W || !d.L)).toEqual([]);
  expect(spiceText(net)).toContain('borderline');
});

it('one number has one error, in its row, in its requirement and in its equation', () => {
  const sheet = gainAbove(1e-4);
  const r = run(sheet);
  expect(r.verdict?.verdict).toBe('borderline');
  const { values, checks } = errorsAt(
    holdDesign(sheet, r, coarse, () => undefined, undefined),
    { ...r, set: {} },
  );
  const { error } = failsOf(r.items!.find(failsOf)!)!.tableError!;
  expect(error).toBeGreaterThan(0);
  expect([values.Av.error, checks.gain.lhs.error, checks.gain.margin.error]).toEqual([
    error,
    error,
    error,
  ]);
});

it('a design is calculated alike from voltages that are near and from voltages that are far off', () => {
  const sheet = gainAbove(0);
  const design = holdDesign(sheet, run(sheet), coarse, () => undefined, undefined);
  const nodes = (near?: Readonly<Record<string, number>>) => {
    const { values } = evaluatePartly(design, {}, undefined, { near });
    return ['V(tail)', 'V(out)'].map((name) => values[name]);
  };
  const [tail, out] = nodes();
  for (const by of [0.001, 0.3]) {
    const [t, o] = nodes({ 'V(tail)': tail + by, 'V(out)': out - by });
    expect(t).toBeCloseTo(tail, 5);
    expect(o).toBeCloseTo(out, 5);
  }
});

it('a value that is known on almost the same table is followed and not searched for', () => {
  const sheet = linesOfFile(searching([sought('x', 0, 20)], { 'x*x - 9': 0 }));
  const design = holdDesign(sheet, run(sheet), coarse, () => undefined, undefined);
  const calculated = vi.spyOn(Calculation.prototype, 'run');
  const count = (near?: Readonly<Record<string, number>>): number => {
    calculated.mockClear();
    expect(evaluatePartly(design, {}, undefined, { near }).values.x).toBeCloseTo(3, 4);
    return calculated.mock.calls.length;
  };
  // This search starts at the value of the design, so it is a short one too.
  const searched = count();
  expect(count({ x: 3.003 })).toBeLessThan(searched);
  // It moves by at most 2 % of its range, so a value further off is searched for.
  expect(count({ x: 3.5 })).toBeGreaterThanOrEqual(searched);
  calculated.mockRestore();
});
