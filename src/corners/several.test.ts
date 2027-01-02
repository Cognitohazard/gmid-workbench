// A sheet that several transistors fit, with a design that has to work at several conditions. Each transistor is
// judged at every condition, and the goal of the sheet decides only between those that pass everywhere.

import { describe, expect, it } from 'vitest';
import { foldedDemo } from '../lookup/fold.fixtures';
import { numbersOf } from '../grid';
import { findLength, worksOver } from '../find';
import { columnOf } from '../read';
import { lineText, textOf, verdictReason, type SheetResult } from '../sheet';
import { linesOfFile } from '../sheet/file/file.fixtures';
import type { FileSheet, FileTransistor } from '../sheet/file';
import { rankOf, verdictOver } from '../sheet/verdict';
import type { ConditionKey, DeviceTable } from '../types';
import { devices, lookupOf, shiftedThreshold, SLOW, TYPICAL } from './conditions.fixtures';
import { groupDevices, runConditions, sweepAtCondition, type ConditionRun } from './index';

const SHIFT = 0.05;
const folded = foldedDemo(0.3, {
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});
const at = (t: DeviceTable, condition: ConditionKey): DeviceTable => ({
  ...t,
  id: { device: 'n', condition },
});
const [device] = groupDevices([at(folded, TYPICAL), at(shiftedThreshold(folded, SHIFT), SLOW)]);
const deviceOf = lookupOf({ ...devices, n: device });

/** A transistor that has its gm/gds at three gate voltages: 0.265 V, 0.363 V and 0.394 V. Each one is 50 mV higher at
 *  the slow condition. The highest one has the smallest width, so the goal prefers it. */
const M = (k: number, over: Partial<FileTransistor> = {}): FileTransistor => ({
  ...{ name: `M${k}`, type: 'n', d: `d${k}`, g: `g${k}`, s: 'gnd', b: 'gnd' },
  ...{ L: 0.18e-6, region: 'none', id: 1e-5, gm_gds: 40 },
  ...over,
});
const limit = (
  lhs: string,
  op: '<=' | '>=',
  rhs: number,
): NonNullable<FileSheet['checks']>[number] => ({ id: 'limit', kind: 'critical', lhs, op, rhs });
const file = (
  checks: FileSheet['checks'],
  transistors: readonly FileTransistor[] = [M(1)],
  over: Partial<FileSheet> = {},
): FileSheet => ({
  formatVersion: 3,
  title: 'transistors that fit at three gate voltages',
  ports: transistors.map(({ d }) => d!),
  imposed: Object.fromEntries(
    transistors.flatMap(({ d, g }) => [
      [d!, 0.9],
      [g!, 'find'],
    ]),
  ),
  transistors: [...transistors],
  checks,
  ...over,
});

const runs = (sheet: FileSheet, keys: readonly ConditionKey[] = device.keys): ConditionRun[] =>
  runConditions(linesOfFile(sheet), device, keys, deviceOf, TYPICAL);
const over = (of: readonly ConditionRun[]): string => {
  const points = of.flatMap((r) => r.points.map((p) => ({ at: p, verdict: p.verdict })));
  return verdictOver(points, points[0])!.verdict;
};
const vgsOf = ([own]: readonly ConditionRun[], name = 'M1'): number =>
  own.result!.values[`${name}__vgs`];
const notes = ({ warnings }: SheetResult): string[] =>
  warnings.filter((w) => w.rule === 'sheet-other-value').map((w) => w.message);

describe('how far a drain voltage can go with the sizes of the design', () => {
  const ranged = (check: ReturnType<typeof limit>, over: object = {}): FileSheet =>
    file([check], [M(1)], {
      params: [{ name: 'VD', owner: 'spec', unit: 'V', value: 0.9, ...over }],
      imposed: { d1: 'VD', g1: 'find' },
    });

  it.each([
    ['the slow condition', ranged(limit('M1.vgs', '<=', 0.4))],
    [
      'the lowest drain voltage of its operating range',
      ranged(limit('M1.vgs - M1.vds', '<=', 0.15), { operatingRange: { min: 0.2, max: 1 } }),
    ],
  ])('is about the transistor of the sheet where %s decides which one this is', (_, sheet) => {
    const known = runs(sheet);
    expect(vgsOf(known)).toBeCloseTo(0.265, 3);
    const reach = (of?: readonly ConditionRun[]) =>
      worksOver('VD', linesOfFile(sheet), device, device.keys, deviceOf, TYPICAL, { runs: of });
    expect(reach().ends!.map(({ by }) => by)).toEqual([undefined, undefined]);
    expect(reach()).toEqual(reach(known));
  });
});

describe('a requirement that the preferred transistor misses only at the slow condition', () => {
  const sheet = file([limit('M1.vgs', '<=', 0.4)]);
  const res = runs(sheet);

  it('is met by another transistor that fits', () => {
    expect(over(res)).toBe('compliant');
    expect(vgsOf(res)).toBeCloseTo(0.265, 3);
    expect(vgsOf(runs(sheet, [TYPICAL]))).toBeCloseTo(0.394, 3);
  });

  it('is named in the note on the transistors that are not taken, with the condition', () => {
    expect(notes(res[0].result!)).toEqual([
      expect.stringMatching(/M1\.vgs is 0\.4[14]\d\sV at ss, and its limit is 0\.4\sV\.$/),
    ]);
  });

  it('is named there with a comma between the corner and the temperature', () => {
    const cold: ConditionKey = { corner: 'ss', temp: -40 };
    const [own] = groupDevices([at(folded, TYPICAL), at(shiftedThreshold(folded, SHIFT), cold)]);
    const of = lookupOf({ ...devices, n: own });
    const [{ result }] = runConditions(linesOfFile(sheet), own, own.keys, of, TYPICAL);
    expect(notes(result!)[0]).toMatch(/V at ss, −40\s°C, and its limit is 0\.4\sV\.$/);
  });

  it('gives way too where a transistor has no number there, and the note says so', () => {
    // At the slow condition, the highest gate voltage is 0.44 V.
    const below = { ...limit('ln(0.42 - M1.vgs)', '>=', -100), id: 'below' };
    const res = runs(file([below, limit('M1.vgs', '>=', 0.3)]));
    expect(over(res)).toBe('compliant');
    expect(vgsOf(res)).toBeCloseTo(0.363, 3);
    expect(notes(res[0].result!)[0]).toMatch(/ too, but below has no number at ss\.$/);
  });

  it('decides which transistor a sweep draws, although it draws only the other condition', () => {
    const swept: FileSheet = {
      ...file([limit('M1.vgs', '<=', 0.4)], [M(1, { id: 'I' })]),
      params: [
        { name: 'I', owner: 'choice', unit: 'A', value: 1e-5, range: { min: 8e-6, max: 1.2e-5 } },
      ],
    };
    const marginAt = (decidedAt?: readonly ConditionKey[]): number =>
      sweepAtCondition(linesOfFile(swept), 'I', device, TYPICAL, deviceOf, { points: 5, decidedAt })
        .checks[0].marginPct[2]!;
    const own = res[0].result!.checks[0];
    expect(marginAt(device.keys) / own.marginPct!).toBeCloseTo(1, 6);
    expect(marginAt()).toBeLessThan(own.marginPct! / 10);
  });

  it('is asked of each transistor at each length that a search tries', () => {
    const lengths = [...numbersOf(columnOf(folded.grid, 'l')!)];
    const withLength = (L: number | 'find'): FileSheet => ({
      ...file([limit('M1.vgs', '<=', 0.4)], [M(1, { L: 'L1' })]),
      params: [{ name: 'L1', owner: 'choice', unit: 'm', value: L }],
      goal: { min: 'L1' },
    });
    const passing = [...new Set(lengths)].filter((L) => over(runs(withLength(L))) === 'compliant');
    const found = findLength(linesOfFile(withLength('find')), device, device.keys, deviceOf);
    expect(found.length!.value).toBe(Math.min(...passing));
  });
});

describe('two transistors that each fit at three gate voltages', () => {
  const taken = (names: readonly [number, number], isTurned = false): number[] => {
    const [a, b] = names;
    const pair = [M(a), M(b, { id: 1.5e-5 })];
    const sum = [limit(`M${a}.vgs + M${b}.vgs`, '<=', 0.7)];
    const res = runs(file(sum, isTurned ? pair.reverse() : pair));
    expect(over(res)).toBe('compliant');
    return names.map((k) => vgsOf(res, `M${k}`));
  };

  it('are the same with other names, and in another order in the file', () => {
    const own = taken([1, 2]);
    expect(own[0] + own[1]).toBeLessThan(0.7 - 2 * SHIFT);
    for (const other of [taken([2, 1]), taken([1, 2], true), taken([7, 3], true)])
      other.forEach((vgs, i) => expect(vgs).toBeCloseTo(own[i], 9));
  });
});

describe('a sheet with more combinations of transistors than are calculated', () => {
  const three = [M(1), M(2), M(3)];
  const SUM = 'M1.vgs + M2.vgs + M3.vgs';
  const reasonOf = ([{ result }]: readonly ConditionRun[]): string[] =>
    verdictReason(result!.verdict!, result!.items).map(lineText);

  it('is undetermined where each one that was calculated fails', () => {
    // Only the lowest gate voltage of all three transistors meets this, and it is not among the first nine.
    const res = runs(file([limit(SUM, '<=', 0.8)], three));
    expect(over(res)).toBe('undetermined');
    expect(reasonOf(res)).toEqual([
      'More than 9 designs fit the typed values. 9 were calculated, and each one misses.',
      'Choose one with a range for M1.gm_id.',
    ]);
  });

  it('names a transistor whose range chooses one of them, and what tells its solutions apart', () => {
    const [{ result }] = runs(file([limit(SUM, '<=', 0.8)], three));
    const [{ cause, ...item }] = result!.verdict!.failed;
    expect(cause).toEqual({
      kind: 'not-all-designs',
      data: { tried: 9, choose: { device: 'M1', by: 'gm_id' } },
    });
    const { because, change } = textOf(cause, item);
    const said = [...because!.fields, ...change!].map(({ name, value }) =>
      [name!, value].map(lineText).join(': '),
    );
    expect(said).toEqual([
      'designs that fit: more than 9',
      'calculated: 9, each one misses',
      'choose one with a range for: M1.gm_id',
    ]);
  });

  it('is undetermined at the condition at which each one fails, and no note repeats the number', () => {
    const res = runs(file([limit(SUM, '<=', 1.1)], three));
    expect(res.map(({ points }) => points[0].verdict!.verdict)).toEqual([
      'compliant',
      'undetermined',
    ]);
    expect(reasonOf([res[1]])[0]).toMatch(/^More than 9 designs fit the typed values\./);
    expect(notes(res[0].result!).filter((text) => text.startsWith('More than'))).toEqual([]);
  });

  it('is undetermined where each one is outside a typed range', () => {
    const x = (k: number) =>
      ({ name: `x${k}`, owner: 'choice', unit: 'V', value: 'find', range: { max: 0.3 } }) as const;
    const typed = three.map((t, k) => ({ ...t, vgs: `x${k + 1}` }));
    const res = runs(file([], typed, { params: [x(1), x(2), x(3)] }));
    expect(over(res)).toBe('undetermined');
    expect(reasonOf(res)[0]).toMatch(/^More than 9 designs fit the typed values\./);
  });

  it('is compliant where one of the first nine passes', () => {
    expect(over(runs(file([limit(SUM, '<=', 1.4)], three)))).toBe('compliant');
  });
});

describe('a transistor that fits at three gate voltages, beside a switch', () => {
  /** A switch to a capacitor, with its gate on the node `gate`. */
  const withSwitch = (gate: 'ck' | 'g1', own: ReturnType<typeof limit>): FileSheet => {
    const { ports = [], imposed, transistors = [], ...more } = file([own]);
    return {
      ...more,
      ports: [...ports, 'in', 'ck'],
      imposed: { ...imposed, in: 0, ck: 1 },
      transistors: [
        ...transistors,
        {
          ...{ name: 'S1', type: 'n', d: 'in', g: gate, s: 'out', b: 'gnd' },
          ...{ L: 0.18e-6, W: 1e-6, region: 'triode' },
        },
      ],
      elements: [{ name: 'CH', kind: 'C', between: ['out', 'gnd'], value: 1e-12 }],
    };
  };
  const alone = (gate: 'ck' | 'g1', own: ReturnType<typeof limit>): ConditionRun[] =>
    runs(withSwitch(gate, own), [TYPICAL]);

  it('takes the one that passes', () => {
    const res = alone('ck', limit('M1.vgs', '<=', 0.3));
    expect(over(res)).toBe('compliant');
    expect(vgsOf(res)).toBeCloseTo(0.265, 3);
  });

  it('fails where each one fails, and the switch is the same in each', () => {
    expect(over(alone('ck', limit('M1.vgs', '>=', 0.5)))).toBe('non-compliant');
  });

  it('is undetermined where the switch is off in one of them, because that one was not calculated', () => {
    // The switch conducts at a gate voltage of 0.394 V, and it is off at 0.265 V.
    const res = alone('g1', limit('M1.vgs', '>=', 0.5));
    expect(vgsOf(res)).toBeCloseTo(0.394, 3);
    expect(over(res)).toBe('undetermined');
  });
});

describe('a requirement that gets harder in steps', () => {
  const steps = (op: '<=' | '>=', lhs: string, from: number, to: number, of = [M(1)]): number[] =>
    Array.from({ length: 8 }, (_, k) =>
      rankOf(over(runs(file([limit(lhs, op, from + (k / 7) * (to - from))], of))) as never),
    );

  it.each([
    ['<=', 'M1.vgs', 0.5, 0.2],
    ['>=', 'M1.vgs', 0.2, 0.5],
    ['<=', 'M1.W', 1e-4, 1e-6],
    ['>=', 'M1.cgg', 1e-15, 2e-13],
  ] as const)('never gets a better verdict: %s on %s', (op, lhs, from, to) => {
    const ranks = steps(op, lhs, from, to);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBeGreaterThan(1);
  });
});
