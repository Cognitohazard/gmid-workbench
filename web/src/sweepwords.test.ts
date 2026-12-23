import { describe, expect, it } from 'vitest';
import {
  groupDevices,
  lineText,
  sweepAtCondition,
  sweepSheet2,
  type ConditionKey,
  type ConditionSweep,
  type DeviceTable,
  type SheetDoc,
  VERDICT_WORDS,
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import {
  gapSentences,
  hatchedSentences,
  mapSentences,
  sentenceText,
  whyLines,
  windowSentences,
  type Hatch,
  type MapNames,
  type Sentence,
  type SweepNames,
  keptSentence,
  keptWhileMoved,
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
const sheet = (over: Partial<SheetDoc> = {}): SheetDoc => ({
  title: 'edge',
  nodes: 'none',
  description: '',
  polarity: 'n',
  formatVersion: 2,
  params: [
    { name: 'VD', value: 0.6, unit: 'V', min: 0.4, max: 1.6, class: 'independent' },
    { name: 'g', value: 12, unit: '1/V', min: 8, max: 16 },
  ],
  givens: { L: '0.5u', gm_id: 'g', id: '20u', vds: 'VD', vsb: '0' },
  equations: [{ name: 'gain', expr: 'gm/gds' }],
  checks: [{ id: 'gain-spec', kind: 'spec', lhs: 'gain', op: '>=', rhs: '10' }],
  ...over,
});
const names: SweepNames = {
  param: 'VD',
  value: (v) => `${Number(v.toPrecision(3))} V`,
  check: (id) => id,
  hardware: 'the design sized at tt',
  sizedAt: 'tt',
};
const axes: MapNames = {
  x: 'VD',
  y: 'g',
  valueX: names.value,
  valueY: (v) => `${v} /V`,
};
/** What "why" opens, with the no-break spaces of a name and its value as ordinary ones. */
const whyText = (s: Sentence): string[] =>
  whyLines(s).map((l) => lineText(l).replaceAll('\u00a0', ' '));
/** 13 samples, 0.1 V apart. */
const sweep = (doc: SheetDoc, key = tt, base = tt): ConditionSweep =>
  sweepAtCondition(doc, 'VD', device, key, () => undefined, undefined, {
    base,
    points: 13,
    windows: true,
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
      'Above 1.2 V, the device of this sheet is outside its table.',
    ]);
    // An edge is one point, which the sentence names, so the text behind it does not.
    expect(whyText(said[1])[0]).toMatch(/^The device of this sheet asks for/);
    expect(hatchedSentences(s, s.windows!, hatch, names)).toEqual([]);
  });

  it('name the check that fails at the most values where none passes, and the reason of the hatch', () => {
    const s = sweep(
      sheet({ checks: [{ id: 'gain-spec', kind: 'spec', lhs: 'gain', op: '>=', rhs: '1e6' }] }),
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
      'The chart is hatched from 1.2 V to 1.6 V, because the device of this sheet is outside its table.',
    );
    // The hatch covers several values, so the text says which of them it describes.
    expect(whyText(why).slice(0, 2)).toEqual([
      'This is the reason at VD = 1.3 V.',
      'The device of this sheet asks for a drain-source voltage of 1.3 V.',
    ]);
    // Where the chart has no hatch, the reason joins the count.
    const counted = windowSentences(s, [], [], names)[2];
    expect(sentenceText(counted)).toBe(
      'At 4 of the 13 swept values, the device of this sheet is outside its table.',
    );
    expect(whyText(counted)[0]).toBe('This is the reason at VD = 1.3 V.');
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
    expect(text(keptWhileMoved(two))).toBe(
      'When another choice changes, L of ld stays at 345 nm and L of in at 500 nm. After an edit, they are found again.',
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
      'Above 1.2 V, there is no design to check, because at tt the device of this sheet is outside its table.',
    );
  });

  it('say where the curve of one result has a gap, and why', () => {
    const s = sweep(
      sheet({
        equations: [
          { name: 'gain', expr: 'gm/gds' },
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
      'The curve has a gap from 1.3 V to 1.6 V, because the device of this sheet is outside its table.',
    ]);
  });
});

describe('the sentences under a map', () => {
  it('count the cells of each reason', () => {
    const map = sweepSheet2(sheet(), 'VD', 'g', demo, 5);
    const none = map.verdicts.flat().filter((v) => v === 'undetermined').length;
    expect(none).toBeGreaterThan(0);
    const [reason, ...more] = mapSentences(map, axes);
    expect(more).toEqual([]);
    expect(sentenceText(reason)).toBe(
      `In ${none} of the 25 cells, the device of this sheet is outside its table.`,
    );
    // The text behind "why" describes the first of those cells, and ends with the fix.
    const why = whyText(reason);
    expect(why[0]).toBe('This is the reason at VD = 1.3 V and g = 8 /V.');
    expect(why.at(-1)).toMatch(/^Change VD, or load a table/);
    const value = sweepSheet2(sheet(), 'VD', 'g', demo, 5, undefined, undefined, { value: 'gain' });
    expect(mapSentences(value, axes).map(sentenceText)).toEqual([sentenceText(reason)]);
    expect(whyText(mapSentences(value, axes)[0])).toEqual(why);
    const inside = sweepSheet2(
      sheet({ params: sheet().params.map((p) => (p.name === 'VD' ? { ...p, max: 1.1 } : p)) }),
      'VD',
      'g',
      demo,
      3,
    );
    expect(mapSentences(inside, axes)).toEqual([]);
  });

  it('name three reasons, and list the others behind "why"', () => {
    const map = sweepSheet2(sheet(), 'VD', 'g', demo, 3);
    const stop = (name: string) => ({
      failed: [
        {
          kind: 'search' as const,
          path: [],
          name,
          cause: map.stops.flat().find((s) => s)!.failed[0].cause,
        },
      ],
    });
    const said = mapSentences(
      {
        ...map,
        stops: [
          [stop('a'), stop('a'), stop('b')],
          [stop('c'), stop('d'), stop('e')],
          [null, null, null],
        ],
      },
      axes,
    );
    expect(said).toHaveLength(4);
    expect(sentenceText(said[0])).toMatch(/^In 2 of the 9 cells, .*a/);
    expect(sentenceText(said[3])).toBe('In 2 other cells, the reason is different.');
    expect(whyText(said[3])).toEqual([
      'In 1 of the 9 cells, d is outside its table.',
      'In 1 of the 9 cells, e is outside its table.',
    ]);
  });
});
