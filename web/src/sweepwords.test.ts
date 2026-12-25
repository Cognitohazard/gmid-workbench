import { describe, expect, it } from 'vitest';
import {
  groupDevices,
  lineText,
  sweepAtCondition,
  type ConditionKey,
  type ConditionSweep,
  type DeviceTable,
  VERDICT_WORDS,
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
  windowSentences,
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
  check: (id) => id,
  hardware: 'the design sized at tt',
  sizedAt: 'tt',
};
/** What "why" opens, with the no-break spaces of a name and its value as ordinary ones. */
const whyText = (s: Sentence): string[] =>
  whyLines(s).map((l) => lineText(l).replaceAll('\u00a0', ' '));
/** 13 samples, 0.1 V apart. */
const sweep = (doc: LinedSheet, key = tt, base = tt, range?: 'checked'): ConditionSweep =>
  sweepAtCondition(doc, 'VD', device, key, () => undefined, undefined, {
    base,
    points: 13,
    windows: true,
    ...(range ? { range } : {}),
  });
/** The stretch that the chart hatches: the samples past the end of the table, from the edge before
 *  them. */
const pastTable = (s: ConditionSweep, lo: number): Hatch => {
  const from = s.x.findIndex((v) => v > 1.2001);
  return { lo, hi: s.x[s.x.length - 1], from, to: s.x.length - 1 };
};

describe('the sentences under a sweep', () => {
  it('say what stops the design past each edge, and leave the hatch beside that edge unsaid', () => {
    const s = sweep(sheet());
    const [w] = s.windows!;
    const hatch = [pastTable(s, w.hi)];
    const said = windowSentences(s, s.windows!, hatch, names);
    expect(said.map(sentenceText)).toEqual([
      `The sheet is ${VERDICT_WORDS.feasible} for VD from 0.4 V to 1.2 V.`,
      'Above 1.2 V, transistor M1 is outside its table.',
    ]);
    // An edge is one point, which the sentence names, so the text behind it does not.
    expect(whyText(said[1])[0]).toMatch(/^Transistor M1 asks for/);
    expect(hatchedSentences(s, s.windows!, hatch, names)).toEqual([]);
  });

  it('name the check that fails at the most values where none passes, and the reason of the hatch', () => {
    const s = sweep(
      sheet({ checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 1e6 }] }),
    );
    expect(s.windows).toEqual([]);
    const hatch = [pastTable(s, 1.2)];
    expect(windowSentences(s, [], hatch, names).map(sentenceText)).toEqual([
      `No value of VD from 0.4 V to 1.6 V gives a ${VERDICT_WORDS.feasible} design.`,
      'gain-spec fails at 9 of the 13 swept values.',
    ]);
    const [why, ...more] = hatchedSentences(s, [], hatch, names);
    expect(more).toEqual([]);
    expect(sentenceText(why)).toBe(
      'The chart is hatched from 1.2 V to 1.6 V, because transistor M1 is outside its table.',
    );
    // The hatch covers several values, so the text says which of them it describes.
    expect(whyText(why).slice(0, 2)).toEqual([
      'This is the reason at VD = 1.3 V.',
      'Transistor M1 asks for a drain-source voltage of 1.3 V.',
    ]);
    // Where the chart has no hatch, the reason joins the count.
    const counted = windowSentences(s, [], [], names)[2];
    expect(sentenceText(counted)).toBe(
      'At 4 of the 13 swept values, transistor M1 is outside its table.',
    );
    expect(whyText(counted)[0]).toBe('This is the reason at VD = 1.3 V.');
  });

  it('say which points were asked where they are not every point that the sheet checks', () => {
    const kept = [{ name: 'L of ld', value: 345e-9 }];
    const first = (s: ConditionSweep, n: Partial<SweepNames> = {}) =>
      sentenceText(windowSentences(s, s.windows!, [], { ...names, ...n })[0]).replaceAll(
        '\u00a0',
        ' ',
      );
    const ranged = sheet({ params: [VD, { ...G, operatingRange: { min: 10 } }] });
    const own = sweep(ranged);
    const values = 'for VD from 0.4 V to 1.2 V.';
    expect(first(own)).toBe(
      `At its design values, the sheet meets every critical requirement ${values}`,
    );
    expect(first(own, { kept })).toBe(
      `With L of ld at 345 nm, the sheet meets every critical requirement at its design values ${values}`,
    );
    // Asked at each corner of the range, a sample has the verdict of the sheet.
    const whole = sweep(ranged, tt, tt, 'checked');
    expect(first(whole)).toBe(`The sheet is ${VERDICT_WORDS.feasible} ${values}`);
    // The sweep is at one condition, and the sheet is checked at others too.
    expect(first(whole, { at: 'tt' })).toBe(
      `At tt, the sheet meets every critical requirement ${values}`,
    );
    expect(first(own, { at: 'tt' })).toBe(
      `At tt, at its design values, the sheet meets every critical requirement ${values}`,
    );
  });

  it('start with the found lengths that every sample keeps', () => {
    const kept = [{ name: 'L of ld', value: 345e-9 }];
    const text = (l: string) => l.replaceAll('\u00a0', ' ');
    const s = sweep(sheet());
    const first = (n: SweepNames, windows = s.windows!) =>
      text(sentenceText(windowSentences(s, windows, [], n)[0]));
    expect(first({ ...names, kept })).toBe(
      `With L of ld at 345 nm, the sheet is ${VERDICT_WORDS.feasible} for VD from 0.4 V to 1.2 V.`,
    );
    expect(first({ ...names, kept }, [])).toBe(
      `With L of ld at 345 nm, no value of VD from 0.4 V to 1.6 V gives a ${VERDICT_WORDS.feasible} design.`,
    );
    const held = sweep(sheet(), ss, tt);
    expect(
      text(sentenceText(windowSentences(held, held.windows!, [], { ...names, kept })[0])),
    ).toMatch(/^With L of ld at 345 nm and the design sized at tt, the design is /);
    expect(text(keptSentence(kept, true))).toBe(
      'L of ld stays at 345 nm here, the length found for the design as set. After an edit, it is found again.',
    );
    expect(text(keptSentence(kept, false))).toBe(
      'L of ld stays at 345 nm here. This length is out of date.',
    );
    const two = [...kept, { name: 'L of in', value: 500e-9 }];
    expect(text(keptSentence(two, true))).toBe(
      'L of ld stays at 345 nm and L of in at 500 nm here, the lengths found for the design as set. After an edit, they are found again.',
    );
  });

  it('say where the design has no size when a corner check has nothing to check', () => {
    const s = sweep(sheet(), ss, tt);
    expect(s.design).toBe('checked');
    const [first, above] = windowSentences(s, s.windows!, [], names).map(sentenceText);
    expect(first).toBe(
      `With the design sized at tt, the design is ${VERDICT_WORDS.compliant} for VD from 0.4 V to 1.2 V.`,
    );
    expect(above).toBe(
      'Above 1.2 V, there is no design to check, because at tt transistor M1 is outside its table.',
    );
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
    expect(gapSentences(s, curve('gain'), [], hatch, names)).toEqual([]);
    const [own, ...more] = gapSentences(s, curve('r'), [], hatch, names);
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
    // A window edge that gives the same reason has that text.
    expect(gapSentences(s, curve('r'), s.windows!, hatch, names)[0].stop).toBeUndefined();
    // Without the hatch, the device beyond its table is the reason of the other gap.
    expect(gapSentences(s, curve('gain'), [], [], names).map(sentenceText)).toEqual([
      'The curve has a gap from 1.3 V to 1.6 V, because transistor M1 is outside its table.',
    ]);
  });
});
