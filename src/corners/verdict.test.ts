import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { conditionOf } from '../condition';
import { runSheet, sweepSheet, type SheetDoc } from '../sheet';
import { lineText } from '../sheet/describe';
import type { FileParam, FileSheet } from '../sheet/file';
import { ota } from '../sheet/file/circuits.fixtures';
import { linesOfFile, oneTransistor } from '../sheet/file/file.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { olderForm } from '../sheet/lines.fixtures';
import { sizedNetlist } from '../sheet/spice';
import {
  aggregateConditionRuns,
  blockOver,
  conditionVerdict,
  groupDevices,
  runConditions,
} from './index';
import { pointReason } from './describe';

// Every reader of a run gets the same verdict: the result of the sheet, the points of a condition
// run, the count over the points, the samples of a sweep and the header of a netlist. Each sheet is
// one transistor on the synthetic device, checked at both ends of its drain-source voltage.

const table = ekvTable();
const device = groupDevices([table])[0];
const key = conditionOf(table.id);

type Range = { min: string; max: string };
const amplifierFile = (
  over: Partial<FileSheet> = {},
  { lo = 0.7, hi = 1.1, range = { min: 'V_lo', max: 'V_hi' } as Range | undefined } = {},
): FileSheet =>
  oneTransistor(
    { id: 'I', gm_id: 'g', L: 'L', vds: 'V' },
    {
      title: 'amplifier',
      params: [
        { name: 'I', owner: 'choice', value: 20e-6, unit: 'A' },
        { name: 'g', owner: 'choice', value: 12, unit: '1/V', range: { min: 8, max: 14 } },
        { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm' },
        { name: 'V', owner: 'spec', value: 0.9, unit: 'V', operatingRange: range },
        { name: 'V_lo', owner: 'spec', value: lo, unit: 'V' },
        { name: 'V_hi', owner: 'spec', value: hi, unit: 'V' },
      ],
      equations: [{ name: 'gain', expr: 'M1.gm/M1.gds' }],
      checks: gainOf(10),
      ...over,
    },
  );
const amplifier = (...over: Parameters<typeof amplifierFile>): LinedSheet =>
  linesOfFile(amplifierFile(...over));
/** The requirement that the gain is at least `target`. */
const gainOf = (target: number): FileSheet['checks'] => [
  { id: 'gain-target', kind: 'critical', lhs: 'gain', op: '>=', rhs: target },
];

/** The amplifier in the older form, without a range. */
const older = (over: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'amplifier',
    formatVersion: 2,
    polarity: 'n',
    nodes: 'none',
    params: [
      { name: 'g', value: 12, min: 8, max: 14, unit: '1/V', role: 'choice' },
      { name: 'V', value: 0.9, unit: 'V', class: 'independent' },
      { name: 'V_lo', value: 0.7, unit: 'V', class: 'independent' },
      { name: 'V_hi', value: 1.1, unit: 'V', class: 'independent' },
    ],
    givens: { id: '20e-6', gm_id: 'g', L: '0.5e-6', vds: 'V' },
    equations: [{ name: 'gain', expr: 'gm/gds' }],
    checks: [{ id: 'gain-target', kind: 'spec', lhs: 'gain', op: '>=', rhs: '10' }],
    ...over,
  });

/** The verdict as each reader gives it. A point with no verdict reads `not calculated`. */
const readers = (doc: SheetDoc | LinedSheet) => {
  const word = (p: { verdict?: { verdict: string } }) => p.verdict?.verdict ?? 'not calculated';
  const res = runSheet(doc, table);
  const runs = runConditions(doc, device, [key], () => undefined, undefined, key);
  const all = aggregateConditionRuns(runs);
  const { total, ...counts } = all.checkedPoints;
  return {
    result: word(res),
    ends: (res.rangeEnds ?? []).map(word),
    points: runs[0].points.map(word),
    aggregate: word(all),
    counts: [Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0)), total],
    sample: sweepSheet(doc, 'g', table, 3, undefined, undefined, { range: 'checked' }).verdicts[1],
    header: sizedNetlist(doc, res).verdict,
  };
};

describe('the verdict of a run, by each reader', () => {
  it('is feasible, and compliant at each end, where the target is met', () => {
    expect(readers(amplifier())).toEqual({
      result: 'feasible',
      ends: ['compliant', 'compliant'],
      points: ['compliant', 'compliant', 'compliant'],
      aggregate: 'feasible',
      counts: [{ compliant: 3 }, 3],
      sample: 'feasible',
      header: 'feasible',
    });
  });

  it('is non-compliant where the target is missed', () => {
    expect(readers(amplifier({ checks: gainOf(1000) }))).toEqual({
      result: 'non-compliant',
      ends: ['non-compliant', 'non-compliant'],
      points: ['non-compliant', 'non-compliant', 'non-compliant'],
      aggregate: 'non-compliant',
      counts: [{ nonCompliant: 3 }, 3],
      sample: 'non-compliant',
      header: 'non-compliant',
    });
  });

  it('is non-compliant where the target is missed at the low end alone', () => {
    // The gain grows with the drain-source voltage, so a target just above the gain at 0.7 V fails
    // at the low end only.
    const target = 1.001 * runSheet(amplifier(), table).rangeEnds![0].checks[0].lhsValue;
    const checks = gainOf(target);
    expect(readers(amplifier({ checks }))).toEqual({
      result: 'non-compliant',
      ends: ['non-compliant', 'compliant'],
      points: ['compliant', 'non-compliant', 'compliant'],
      aggregate: 'non-compliant',
      counts: [{ compliant: 2, nonCompliant: 1 }, 3],
      sample: 'non-compliant',
      header: 'non-compliant',
    });
    const { verdict, designPoint } = runSheet(amplifier({ checks }), table);
    expect(designPoint).toEqual({ verdict: 'compliant', failed: [] });
    expect(verdict).toMatchObject({
      decidedBy: [{ rangeEnd: 'V=lo' }],
      failed: [{ kind: 'requirement', name: 'gain-target', end: 'V=lo' }],
    });
    // A sweep that leaves the range ends out speaks of its design point alone. The third of its four
    // samples is the sheet's own gm/ID.
    const swept = (range?: 'checked') =>
      sweepSheet(amplifier({ checks }), 'g', table, 4, undefined, undefined, { range });
    expect(swept().x[2]).toBeCloseTo(12, 9);
    expect(swept().verdicts[2]).toBe('compliant');
    expect(swept('checked').verdicts[2]).toBe('non-compliant');
  });

  const undetermined = {
    result: 'undetermined',
    ends: ['undetermined', 'undetermined'],
    points: ['undetermined', 'undetermined', 'undetermined'],
    aggregate: 'undetermined',
    counts: [{ undetermined: 3 }, 3],
    sample: 'undetermined',
    header: 'undetermined',
  };

  it('is undetermined where the target reads an equation with a mistyped name', () => {
    const equations = [{ name: 'gain', expr: 'M1.gm/M1.gdz' }];
    expect(readers(amplifier({ equations }))).toEqual(undetermined);
  });

  it('is undetermined where an equation that no target reads has a mistyped name', () => {
    const equations = [
      { name: 'gain', expr: 'M1.gm/M1.gds' },
      { name: 'unread', expr: 'M1.gm/M1.gdz' },
    ];
    expect(readers(amplifier({ equations }))).toEqual(undetermined);
  });

  it('is undetermined, with no end calculated, where a voltage is assumed', () => {
    // A sheet file has no assumed voltage: each one is typed or found.
    const { params } = older();
    const assumed = older({
      params: params.map((p) => (p.name === 'V' ? { ...p, class: 'assumed' } : p)),
      operatingAxes: [{ param: 'V', lo: 'V_lo', hi: 'V_hi' }],
    });
    expect(readers(assumed)).toEqual({
      ...undetermined,
      ends: ['not calculated', 'not calculated'],
      points: ['undetermined', 'not calculated', 'not calculated'],
      counts: [{ undetermined: 1, notCalculated: 2 }, 3],
    });
  });
});

describe('a range end whose own entry gives no point to check', () => {
  const reasonAt = (doc: SheetDoc | LinedSheet, index: number) => {
    const run = runConditions(doc, device, [key], () => undefined, undefined, key)[0];
    return {
      verdicts: run.points.map((p) => p.verdict?.verdict),
      lines: pointReason({ run, index, device, doc }).lines.map(lineText),
    };
  };

  it('is undetermined where the low end of the axis lies above the high end', () => {
    const { verdicts, lines } = reasonAt(amplifier({}, { lo: 1.1, hi: 0.8 }), 1);
    expect(verdicts).toEqual(['compliant', 'undetermined', 'undetermined']);
    expect(lines).toEqual([
      'V_hi is below V_lo.',
      'At this corner, V would run from 1.1\u00a0V down to 0.8\u00a0V.',
      'Set V_hi above V_lo.',
    ]);
  });

  it('is undetermined at both ends where one of them gives no number', () => {
    const range = { min: '0.8', max: '1/(V_hi-1.1)' };
    const { verdicts, lines } = reasonAt(amplifier({}, { range }), 2);
    expect(verdicts).toEqual(['compliant', 'undetermined', 'undetermined']);
    expect(lines[0]).toMatch(/gives no number\.$/);
  });

  it('is undetermined where a set gives no number, and the other end is checked', () => {
    const operatingRange = [
      { name: 'low', set: { V: '0.8' } },
      { name: 'high', set: { V: '1/(V_hi-1.1)' } },
    ];
    const { verdicts, lines } = reasonAt(older({ operatingRange }), 2);
    expect(verdicts).toEqual(['compliant', 'compliant', 'undetermined']);
    expect(lines[0]).toMatch(/gives no number\.$/);
  });
});

describe('a block of the design, over every point', () => {
  // Two copies of the amplifier. The first gets the voltage of the range, so only it fails at the low
  // end; the second stays at 0.9 V.
  const target = 1.001 * runSheet(amplifier(), table).rangeEnds![0].checks[0].lhsValue;
  const stage = amplifierFile({ checks: gainOf(target) }, { range: undefined });
  const pair = linesOfFile({
    formatVersion: 3,
    title: 'pair',
    params: amplifierFile().params!.filter((p: FileParam) => p.name.startsWith('V')),
    blocks: [
      { name: 'first', ref: 'stage', params: { V: 'V' } },
      { name: 'second', ref: 'stage', params: { V: 0.9 } },
    ],
    sheets: [{ name: 'stage', sheet: stage }],
  });
  const runs = runConditions(pair, device, [key], () => undefined, undefined, key);

  it('has a failure of its own at any point, with its report there', () => {
    const first = blockOver(runs, ['first']);
    expect(first).toMatchObject({
      verdict: 'non-compliant',
      decidedBy: [{ key, rangeEnd: 'V=lo' }],
    });
    expect(first?.report?.verdict?.failed).toMatchObject([
      { kind: 'requirement', name: 'gain-target' },
    ]);
    expect(runs[0].result?.blocks?.find((b) => b.name === 'first')?.verdict?.verdict).toBe(
      'compliant',
    );
  });

  it('is feasible where only another block fails', () => {
    expect(blockOver(runs, ['second'])).toEqual({ verdict: 'feasible', decidedBy: [] });
    expect(blockOver(runs, ['third'])).toBeUndefined();
  });

  it('has no design where the search inside it has none, and its report has no operating point', () => {
    // Half of the tail current is more than the range of the whole.
    const range = { min: 1e-6, max: 1e-5 };
    const apart = {
      ports: [],
      params: [{ name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range }],
      required: { 'M1.id': 2e-5 },
    };
    const top = linesOfFile({
      formatVersion: 3,
      title: 'top',
      blocks: [{ name: 'first', ref: 'ota' }],
      sheets: [{ name: 'ota', sheet: ota(apart) }],
    });
    const inside = runConditions(top, device, [key], () => undefined, undefined, key);
    expect(inside[0].result?.verdict?.verdict).toBe('infeasible');
    const first = blockOver(inside, ['first']);
    expect(first).toMatchObject({ verdict: 'infeasible', decidedBy: [{ key }] });
    expect(first?.report?.verdict?.verdict).toBe('no-operating-point');
  });

  it('leaves the condition with the worst of its points', () => {
    expect(runs[0].points[0].verdict?.verdict).toBe('compliant');
    expect(conditionVerdict(runs[0])?.verdict).toBe('non-compliant');
  });
});
