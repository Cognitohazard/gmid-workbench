// The verdict of one design at its design point, at a corner and over all its points. A corner with the same tables
// has the same circuit with the same values, so it reads the same word.

import { describe, expect, it } from 'vitest';
import type { ConditionKey, DeviceTable } from '../types';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { sweepSheet } from '../sheet';
import { lineText, verdictReason } from '../sheet/describe';
import type { FileSheet } from '../sheet/file';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, oneTransistor, searching, sought } from '../sheet/file/file.fixtures';
import { sheet, table as libraryTable, withNumbers } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { shiftedThreshold } from './conditions.fixtures';
import {
  aggregateConditionRuns,
  conditionVerdict,
  groupDevices,
  runConditions,
  type ConditionRun,
  type DeviceLookup,
} from './index';

const DESIGN: ConditionKey = { corner: 'tt', temp: 27 };
const CORNER: ConditionKey = { corner: 'ss', temp: 27 };
const table = ekvTable();
/** The runs of a design, whose two devices have these tables at the design point and at the corner. */
const tablesAt = (design: DeviceTable, corner = design) => {
  const both = (device: string, channel: (t: DeviceTable) => DeviceTable) =>
    groupDevices(
      (
        [
          [design, DESIGN],
          [corner, CORNER],
        ] as const
      ).map(([t, condition]) => ({
        ...channel(t),
        id: { device, condition },
      })),
    )[0];
  const devices = { n: both('n', (t) => t), p: both('p', signedMirrorDemo) };
  const deviceOf: DeviceLookup = Object.assign((name: string) => devices[name as 'n' | 'p'], {
    byPolarity: (q: 'n' | 'p') => [q],
    nameOf: (name: string) => name,
  });
  return (doc: LinedSheet, keys = [DESIGN, CORNER]): ConditionRun[] =>
    runConditions(doc, devices.n, keys, deviceOf, DESIGN);
};
const alike = tablesAt(table);
/** At this corner, each threshold voltage is 0.1 V higher. */
const slower = tablesAt(table, shiftedThreshold(table, 0.1));
const wordOf = (r: { readonly verdict?: { readonly verdict: string } }) => r.verdict?.verdict;
const wordsOf = (runs: readonly ConditionRun[]) => runs.map((r) => r.points.map(wordOf));
const reasonOf = ({ result }: ConditionRun): string =>
  verdictReason(result!.verdict!, result!.items).map(lineText).join(' ').replaceAll('\u00a0', ' ');

const linesOf = (file: Partial<FileSheet>): LinedSheet =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...file });
const sized = (name: string, type: 'n' | 'p', nodes: string, W: number, L = 5e-7) => ({
  ...wired(name, type, nodes),
  ...{ L, W, region: 'none' as const },
});
const least = (lhs: string, rhs: number | string): Partial<FileSheet> => ({
  checks: [{ id: 'limit', kind: 'critical', lhs, op: '>=', rhs }],
});
/** An OTA with typed sizes, biased by a source of 20 µA through a diode. */
const sizedOta = (
  vdd: number,
  input: number,
  over: Partial<FileSheet> = {},
): Partial<FileSheet> => ({
  imposed: { vdd, inp: input, inn: input },
  transistors: [
    sized('M1', 'n', 'x inp tail gnd', 1e-5, 7e-7),
    sized('M2', 'n', 'out inn tail gnd', 1e-5, 7e-7),
    sized('M3', 'p', 'x x vdd vdd', 5e-6),
    sized('M4', 'p', 'out x vdd vdd', 5e-6),
    sized('M5', 'n', 'tail mir gnd gnd', 2e-6, 1e-6),
    sized('M6', 'n', 'mir mir gnd gnd', 2e-6, 1e-6),
  ],
  elements: [{ name: 'iref', kind: 'I', between: ['vdd', 'mir'], value: 2e-5 }],
  ...over,
});

describe('a design with typed sizes', () => {
  const { M1__gm: gm } = alike(linesOf(sizedOta(1.8, 0.9)), [DESIGN])[0].result!.values;

  it.each<[string, string, Partial<FileSheet>]>([
    ['compliant', 'every requirement holds', sizedOta(1.8, 0.9)],
    ['non-compliant', 'a requirement fails', sizedOta(1.8, 0.9, least('M1.gm', 1))],
    [
      'borderline',
      'a requirement misses by less than the table error',
      sizedOta(1.8, 0.9, least('M1.gm', gm * 1.001)),
    ],
    [
      'undetermined',
      'a requirement has no number',
      sizedOta(1.8, 0.9, least('M1.gm', 'log10(0 - M1.gm)')),
    ],
    ['no-operating-point', 'a current source has less than 0 V', sizedOta(0.6, 0.55)],
    [
      'no-operating-point',
      'a requirement fails beside such a source',
      sizedOta(0.6, 0.55, least('M1.gm', 1)),
    ],
  ])(
    'is %s at the design point and at a corner with the same tables, where %s',
    (word, _, file) => {
      const runs = alike(linesOf(file));
      expect(wordsOf(runs)).toEqual([[word], [word]]);
      expect(runs.map((r) => conditionVerdict(r)?.verdict)).toEqual([word, word]);
      expect(aggregateConditionRuns(runs).verdict?.verdict).toBe(word);
    },
  );

  it('is non-compliant where only a corner has no operating point, in any order of the conditions', () => {
    // The gate of M6 needs 0.1 V more there, and the supply does not have it.
    const doc = linesOf(sizedOta(0.68, 0.6));
    for (const keys of [
      [DESIGN, CORNER],
      [CORNER, DESIGN],
    ]) {
      const runs = slower(doc, keys);
      const words = keys.map((k) => (k === DESIGN ? 'compliant' : 'no-operating-point'));
      expect(wordsOf(runs)).toEqual(words.map((w) => [w]));
      const { verdict, checkedPoints } = aggregateConditionRuns(runs);
      expect(verdict).toMatchObject({ verdict: 'non-compliant', decidedBy: [{ key: CORNER }] });
      expect(checkedPoints).toMatchObject({ compliant: 1, 'no-operating-point': 1, total: 2 });
    }
  });

  it('keeps the word of the centre of a condition where one end of its range has no operating point', () => {
    const supplied = (value: number, operatingRange: object) =>
      linesOf({
        ...sizedOta(1.8, 0.55),
        imposed: { vdd: 'VDD', inp: 0.55, inn: 0.55 },
        params: [{ name: 'VDD', owner: 'spec', value, unit: 'V', operatingRange }],
      });
    const words = (doc: LinedSheet) =>
      alike(doc).map((r) => [...wordsOf([r])[0], conditionVerdict(r)?.verdict]);
    const none = 'no-operating-point';
    const low = ['compliant', none, 'compliant', 'non-compliant'];
    expect(words(supplied(0.7, { min: 0.6 }))).toEqual([low, low]);
    const centre = [none, none, 'compliant', none];
    expect(words(supplied(0.6, { max: 0.7 }))).toEqual([centre, centre]);
  });
});

it('an OTA whose supply is too low has no operating point, and the reason names the source and the node', () => {
  const doc = withNumbers(sheet('otas/five-transistor-ota.json'), {
    VDD: 0.6,
    V_out_dc: 0.3,
    gm_id_ld: 6,
  });
  const runs = tablesAt(libraryTable)(doc);
  expect(runs[0].points[0].verdict?.verdict).toBe('no-operating-point');
  const reason = reasonOf(runs[0]);
  expect(reason).toMatch(/^V\(mir\) = −0\.162 V, but node mir can take only 0 V to 0\.6 V\./);
  expect(reason).toContain('The source iref in block bias would need less than 0 V across it.');
});

describe('a value that is found outside its typed range', () => {
  const byChannel = Object.assign(
    (name: string) => (name === 'p' ? signedMirrorDemo(table) : table),
    { byPolarity: (q: 'n' | 'p') => [q] },
  );
  /** A pair whose tail current is to find, and whose sides carry 20 µA each. */
  const PAIR: Partial<FileSheet> = {
    params: [
      { name: 'I_tail', owner: 'choice', value: 'find', unit: 'A', range: { max: 3e-5 } },
      { name: 'g', owner: 'choice', value: 12, unit: '1/V', range: { min: 8, max: 16 } },
    ],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 'g', id: 2e-5 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
  };

  it('has its numbers at the design point, at a corner and along a sweep', () => {
    const doc = linesOf(PAIR);
    const runs = alike(doc);
    // At the corner the sizes stay, and the range says nothing.
    expect(wordsOf(runs)).toEqual([['non-compliant'], ['compliant']]);
    for (const { result } of runs) expect(result!.values['M1__gm']).toBeGreaterThan(1e-4);
    const { verdict } = aggregateConditionRuns(runs);
    expect(verdict?.verdict).toBe('non-compliant');
    expect(verdict).not.toHaveProperty('notCompared');
    const swept = sweepSheet(doc, 'g', table, 3, byChannel);
    expect(swept.verdicts).toEqual(Array(3).fill('non-compliant'));
    expect(swept.stops).toEqual(Array(3).fill(null));
  });

  it('stops a sweep where typed values alone show it and no value was found', () => {
    // Twice the gm of M1 gives its current, 20 µA, and a line that reads both sides sets nothing.
    const { params, transistors } = PAIR;
    const doc = linesOf({
      ...PAIR,
      params: params!.map((q) => (q.name === 'I_tail' ? { ...q, range: { max: 1e-5 } } : q)),
      transistors: transistors!.map((t) => (t.name === 'M1' ? { ...t, id: undefined } : t)),
      required: { '2*M1.gm': 4.8e-4 },
    });
    const [run] = alike(doc);
    const { verdict } = run.points[0];
    expect(verdict?.verdict).toBe('non-compliant');
    expect(verdict).not.toHaveProperty('notCompared');
    expect(reasonOf(run)).toMatch(/needs I_tail of at least 20 µA, but its range ends at 10 µA\.$/);
    const swept = sweepSheet(doc, 'g', table, 3, byChannel);
    expect(swept.verdicts).toEqual(Array(3).fill('non-compliant'));
    expect(swept.stops.map((stop) => stop?.failed.map((f) => f.name))).toEqual(
      Array(3).fill(['I_tail']),
    );
  });
});

describe('a statement in `required`', () => {
  const reached = ({ result }: ConditionRun) => result!.required!.map((r) => [r.name, r.isReached]);

  it('is reached at the design point, and one that sized a transistor can miss at a corner', () => {
    // The voltage at x gives the width of M1, which is a diode. The input of M2 is found at each point.
    const doc = linesOf({
      imposed: { vdd: 1.8, c: 0.9, h: 'find' },
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 5e4 }],
      transistors: [
        { ...wired('M1', 'n', 'x x gnd gnd'), L: 5e-7 },
        sized('M2', 'n', 'c h gnd gnd', 1e-5),
      ],
      required: { 'V(x)': 0.65, 'M2.id - 2e-5': 0 },
    });
    const [design, corner] = slower(doc);
    expect(reached(design)).toEqual([
      ['V(x)', true],
      ['M2__id - 2e-5', true],
    ]);
    expect(reached(corner)).toEqual([
      ['V(x)', false],
      ['M2__id - 2e-5', true],
    ]);
    // The threshold voltage is 0.1 V higher there.
    const [x] = corner.result!.required!;
    expect(x.value).toBe(corner.result!.values['V(x)']);
    expect(x.difference).toBeCloseTo(0.0884, 4);
  });
});

describe('a sheet without a circuit', () => {
  const typed = (states: object, over: Partial<FileSheet> = {}) =>
    linesOfFile(oneTransistor({ L: 5e-7, vds: 0.9, ...states }, over));

  it.each<[string, LinedSheet]>([
    ['a requirement that fails', typed({ id: 1e-5, gm_id: 12 }, least('M1.gm', 1))],
    ['a negative current', typed({ id: -1e-5, gm_id: 12 })],
    ['a transistor outside its table', typed({ id: 1e-5, gm_id: 60 })],
    ['a search without a solution', linesOfFile(searching([sought('x', 0, 9)], { 'x*x': -1 }))],
    ['a value outside its range', linesOfFile(searching([sought('x', 0, 2)], { x: 3 }))],
    ['a name that no line gives', typed({ id: 'I_none', gm_id: 12 })],
  ])('never has "no operating point": %s', (_, doc) => {
    const { verdict } = aggregateConditionRuns(alike(doc));
    expect(verdict?.verdict).not.toBe('no-operating-point');
    expect(verdict?.verdict).not.toBe('compliant');
  });
});
