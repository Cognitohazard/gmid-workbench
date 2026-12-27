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
  hatchedSentences,
  sentenceText,
  whyLines,
  type Hatch,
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
  sizedAt: 'tt',
};
/** What "why" opens, with the no-break spaces of a name and its value as ordinary ones. */
const whyText = (s: Sentence): string[] =>
  whyLines(s).map((l) => lineText(l).replaceAll('\u00a0', ' '));
/** 13 samples, 0.1 V apart. */
const sweep = (doc: LinedSheet, key = tt, base = tt): ConditionSweep =>
  sweepAtCondition(doc, 'VD', device, key, () => undefined, {
    base,
    points: 13,
  });
/** The stretch that the chart hatches: the samples past the end of the table, from the edge before
 *  them. */
const pastTable = (s: ConditionSweep, lo: number): Hatch => {
  const from = s.x.findIndex((v) => v > 1.2001);
  return { lo, hi: s.x[s.x.length - 1], from, to: s.x.length - 1 };
};

describe('the sentences under a sweep', () => {
  it('give the reason of the hatch, and the text behind it says which value it describes', () => {
    const s = sweep(sheet());
    const [why, ...more] = hatchedSentences(s, [pastTable(s, 1.2)], names);
    expect(more).toEqual([]);
    expect(sentenceText(why)).toBe(
      'The chart is hatched from 1.2 V to 1.6 V, because transistor M1 is outside its table.',
    );
    expect(whyText(why).slice(0, 2)).toEqual([
      'This is the reason at VD = 1.3 V.',
      'Transistor M1 asks for a drain-source voltage of 1.3 V.',
    ]);
  });

  it('say where the design has no size when a corner check has nothing to check', () => {
    const s = sweep(sheet(), ss, tt);
    expect(s.design).toBe('checked');
    expect(hatchedSentences(s, [pastTable(s, 1.2)], names).map(sentenceText)).toEqual([
      'The chart is hatched from 1.2 V to 1.6 V, because at tt transistor M1 is outside its table.',
    ]);
  });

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
    const hatch = [pastTable(s, 1.2)];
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
