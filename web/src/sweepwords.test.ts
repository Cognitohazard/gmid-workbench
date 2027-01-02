import { describe, expect, it } from 'vitest';
import {
  groupDevices,
  lineText,
  sweepAtCondition,
  type ConditionKey,
  type ConditionSweep,
  type DeviceTable,
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import { linesOfFile, oneTransistor } from '../../src/sheet/file/file.fixtures';
import type { FileSheet } from '../../src/sheet/file';
import type { LinedSheet } from '../../src/sheet/lines';
import {
  gapSentences,
  markedParts,
  partRows,
  plottedGaps,
  sentenceText,
  type Sentence,
  type SweepNames,
  keptSentence,
} from './sweepwords';

/** The demo table, whose drain voltages end at 1.2 V. */
const demo = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.1 } });
const at = (corner: string): DeviceTable => ({
  ...demo,
  id: { device: demo.id.device, condition: { corner, temp: 27 } },
});
const device = groupDevices([at('tt'), at('ss')])[0];
const tt: ConditionKey = { corner: 'tt', temp: 27 };
const ss: ConditionKey = { corner: 'ss', temp: 27 };

/** One device whose drain voltage runs from 0.4 V past the end of the table. */
const VD = {
  name: 'VD',
  owner: 'choice',
  value: 0.6,
  unit: 'V',
  range: { min: 0.4, max: 1.6 },
} as const;
const G = { name: 'g', owner: 'spec', value: 12, unit: '1/V' } as const;
const sheet = (over: Partial<FileSheet> = {}): LinedSheet =>
  linesOfFile(
    oneTransistor(
      { L: 0.5e-6, gm_id: 'g', id: 20e-6, vds: 'VD', vsb: 0 },
      {
        params: [VD, G],
        equations: [{ name: 'gain', expr: 'M1.gm/M1.gds' }],
        checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 10 }],
        ...over,
      },
    ),
  );
const names: SweepNames = {
  param: 'VD',
  value: (v) => `${Number(v.toPrecision(3))} V`,
};
/** What "why" opens, with the no-break spaces of a name and its value as ordinary ones. */
const whyText = (s: Sentence): string[] =>
  (s.why ?? []).map((l) => lineText(l).replaceAll('\u00a0', ' '));
/** 13 samples, 0.1 V apart. */
const sweep = (doc: LinedSheet, key = tt, base = tt): ConditionSweep =>
  sweepAtCondition(doc, 'VD', device, key, () => undefined, {
    base,
    points: 13,
  });
/** The rows under the chart as text, with ordinary spaces. */
const rowsText = (s: ConditionSweep, showsMiss: (i: number) => boolean = () => false): string[] =>
  partRows(s, markedParts(s, showsMiss), 'tt').map((r) =>
    `${r.mark} ${names.value(r.lo)}–${names.value(r.hi)} ${lineText(r.reason)}`.replaceAll(
      '\u00a0',
      ' ',
    ),
  );

describe('the marked parts of a sweep', () => {
  /** A sweep over 1, 2, 3, … with one requirement, and a reason only where a stop is given. */
  const made = (
    verdicts: ConditionSweep['verdicts'][number][],
    margins: (number | null)[] = verdicts.map((v) => (v === 'compliant' ? 0.1 : null)),
  ): ConditionSweep => ({
    ...sweep(sheet()),
    x: verdicts.map((_, i) => i + 1),
    verdicts,
    outside: verdicts.map(() => []),
    stops: verdicts.map((v) => (v === 'compliant' ? null : { failed: [] })),
    designed: verdicts.map((v) => v === 'compliant' || v === 'borderline'),
    failed: verdicts.map(() => []),
    checks: [{ id: 'g', kind: 'spec', marginPct: margins }],
  });
  const marks = (s: ConditionSweep, showsMiss: (i: number) => boolean = () => false): string[] =>
    markedParts(s, showsMiss).map((p) => `${p.mark} ${p.lo}–${p.hi} ${p.label}`);

  it('end at the values that are proved, and a hatch goes on to the values beside it', () => {
    expect(
      marks(
        made([
          'no-operating-point',
          'no-operating-point',
          'compliant',
          'undetermined',
          'compliant',
        ]),
      ),
    ).toEqual(['cross 1–2 no operating point', 'hatch 3–5 not calculated']);
  });

  it('have no width where one value alone is proved', () => {
    expect(marks(made(['compliant', 'no-operating-point', 'compliant']))).toEqual([
      'cross 2–2 no operating point',
    ]);
  });

  it('have dots where no line shows the miss, up to a value that a line shows to fail', () => {
    const s = made(
      ['non-compliant', 'non-compliant', 'non-compliant', 'compliant'],
      [null, null, -0.2, 0.1],
    );
    const isBelow = (i: number): boolean => (s.checks[0].marginPct[i] ?? 0) < 0;
    expect(marks(s, isBelow)).toEqual(['dots 1–3 non-compliant']);
    // The row gives only the values without a line.
    expect(partRows(s, markedParts(s, isBelow), 'tt').map(({ lo, hi }) => [lo, hi])).toEqual([
      [1, 2],
    ]);
    expect(marks(made(['non-compliant', 'compliant'], [0.1, 0.1]))).toEqual([
      'dots 1–1 non-compliant',
    ]);
  });

  it('leave out a borderline value, and a design where only some requirement has no margin', () => {
    const s = made(['borderline', 'undetermined'], [0, 0.1]);
    expect(marks({ ...s, designed: [true, true] })).toEqual([]);
  });

  it('are hatched where the design is missing, also where some requirement has a margin', () => {
    expect(marks(made(['compliant', 'undetermined', 'undetermined'], [0.1, 0.1, 0.1]))).toEqual([
      'hatch 1–3 not calculated',
    ]);
  });

  it('cover the gaps of one plotted result where a line shows the miss: dots for a proof, else a hatch', () => {
    const s = made(
      ['non-compliant', 'non-compliant', 'non-compliant', 'compliant'],
      [-1, -1, -1, 1],
    );
    const gap = (text: string, isProved: boolean) => ({
      clause: [{ kind: 'text', text }] as const,
      lines: [],
      isProved,
    });
    const gaps = [gap('a proof', true), gap('a proof', true), gap('no value', false)];
    const isMiss = (i: number): boolean => i < 3;
    expect(markedParts(s, isMiss)).toEqual([]);
    const parts = markedParts(s, isMiss, gaps);
    // The dots stop where the hatch takes over.
    expect(parts.map((p) => `${p.mark} ${p.lo}–${p.hi}`)).toEqual(['dots 1–2', 'hatch 2–4']);
    expect(partRows(s, parts, 'tt', gaps).map((r) => lineText(r.reason))).toEqual([
      'A proof.',
      'No value.',
    ]);
  });

  it('give what a plotted result waits on, and not the requirement that fails beside it', () => {
    const most = { id: 'most', kind: 'critical', lhs: 'VD', op: '<=', rhs: 1 } as const;
    const s = sweep(sheet({ checks: [most] }));
    const isMiss = (i: number): boolean => s.x[i] > 1.0001;
    const gain = s.values.find((c) => c.name === 'gain')!;
    const gaps = plottedGaps(s, isMiss, gain);
    expect(markedParts(s, isMiss)).toEqual([]);
    const parts = markedParts(s, isMiss, gaps);
    expect(parts.map((p) => p.label)).toEqual(['beyond the table']);
    expect(partRows(s, parts, 'tt', gaps).map((r) => lineText(r.reason))).toEqual([
      'Transistor M1 is outside its table.',
    ]);
    expect(gapSentences(s, gain, parts, names)).toEqual([]);
  });

  it('are hatched past the end of a table, with the numbers behind "why"', () => {
    const s = sweep(sheet());
    expect(rowsText(s)).toEqual(['hatch 1.2 V–1.6 V Transistor M1 is outside its table.']);
    const [part] = markedParts(s, () => false);
    expect(part.label).toBe('beyond the table');
    // The value nearest to a design is the first one past the end of the table.
    const [row] = partRows(s, [part], 'tt');
    expect(row.at).toBeCloseTo(1.3, 9);
    expect(lineText(row.why[0]).replaceAll('\u00a0', ' ')).toBe(
      'V_DS of M1 1.3 V / 1.2 V, the end of its table.',
    );
  });

  it('name the condition where the design has no size, on a check at another one', () => {
    const s = sweep(sheet(), ss, tt);
    expect(s.design).toBe('checked');
    expect(rowsText(s)).toEqual(['hatch 1.2 V–1.6 V At tt, transistor M1 is outside its table.']);
  });

  it('have one row for each reason in one mark', () => {
    // The last value has no design for a reason that nothing names.
    const s = sweep(sheet());
    const last = s.x.length - 1;
    const two: ConditionSweep = {
      ...s,
      stops: s.stops.map((stop, i) => (i === last ? { failed: [] } : stop)),
    };
    expect(rowsText(two)).toEqual([
      'hatch 1.2 V–1.5 V Transistor M1 is outside its table.',
      'hatch 1.6 V–1.6 V There is no design.',
    ]);
    const rows = partRows(
      two,
      markedParts(two, () => false),
      'tt',
    );
    expect(rows[1].why).toEqual([]);
  });
});

describe('the sentences under a sweep', () => {
  it('say that every sample keeps a found length', () => {
    const kept = { name: 'L of ld', value: 345e-9 };
    const text = (isCurrent: boolean) => keptSentence(kept, isCurrent).replaceAll('\u00a0', ' ');
    expect(text(true)).toBe(
      'L of ld stays at 345 nm here, the length found for the design as set. After an edit, it is found again.',
    );
    expect(text(false)).toBe('L of ld stays at 345 nm here. This length is out of date.');
  });

  it('say where the curve of one result has a gap, and why', () => {
    const s = sweep(
      sheet({
        equations: [
          { name: 'gain', expr: 'M1.gm/M1.gds' },
          { name: 'r', expr: 'sqrt(VD - 0.65)' },
        ],
      }),
    );
    const hatch = markedParts(s, () => false);
    const curve = (name: string) => s.values.find((c) => c.name === name)!;
    expect(gapSentences(s, curve('gain'), hatch, names)).toEqual([]);
    const [own, ...more] = gapSentences(s, curve('r'), hatch, names);
    expect(more).toEqual([]);
    expect(sentenceText(own)).toBe(
      'The curve has a gap from 0.4 V to 0.6 V, where r gives no number.',
    );
    // The text behind "why" gives the operation that has no result there.
    expect(whyText(own)).toEqual([
      'This is the reason at VD = 0.4 V.',
      'r takes the square root of VD - 0.65, which is negative.',
      'Change r.',
    ]);
    // Without the hatch, the device beyond its table is the reason of the other gap.
    expect(gapSentences(s, curve('gain'), [], names).map(sentenceText)).toEqual([
      'The curve has a gap from 1.3 V to 1.6 V, because transistor M1 is outside its table.',
    ]);
  });
});
