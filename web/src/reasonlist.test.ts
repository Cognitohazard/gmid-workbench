// What the list of a change in the Sensitivity tab says, on the numbers of a five-transistor OTA.

import type { ReasonPart, SheetReason } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { linesOf } from './filevalues.fixtures';
import { reasonList, type ReasonWords } from './reasonlist';

const part = (
  names: string[],
  value: number,
  parts: { changes: number[]; moves: number } & Partial<ReasonPart>,
): ReasonPart => {
  const { changes, ...more } = parts;
  return {
    of: names.map((name, i) => ({ name, unit: 'S', value, change: changes[i] * value })),
    causes: [],
    ...more,
  };
};
const Rout = {
  ...{ name: 'Rout', value: 4.6e5, unit: 'ohm', kind: 'expression' as const, parts: [] },
  equation: '1/(ld.gds + in.gds*(1 + Ai)/2)',
};
const Av = {
  ...{ name: 'Av', value: 80, kind: 'expression' as const, parts: [] },
  equation: 'gm_pair*Rout',
};

const byLength: SheetReason = {
  choice: { name: 'L_ld', unit: 'm', value: 7e-7, change: 3e-7 },
  result: { name: 'Av', value: 80, change: 0.07625 * 80 },
  equations: [Rout],
  parts: [
    part(['ld.gds'], 4e-7, {
      ...{ changes: [-0.386], moves: 0.07664 * 80 },
      share: { in: 'Rout', of: 0.184 },
    }),
    part(['in.gds'], 2e-6, {
      ...{ changes: [0.0005], moves: -0.0004 * 80 },
      share: { in: 'Rout', of: 0.816 },
    }),
  ],
  rest: 0.00001 * 80,
  inShort: undefined,
};
const small: SheetReason = { ...byLength, inShort: { kind: 'share', part: byLength.parts[0] } };
const gain: ReasonWords = {
  ...{ choice: 'L of ld', side: 'more', lengths: [7e-7, 1e-6], percent: 7.625 },
  ...{ resultHtml: 'gain', inTextHtml: 'the gain' },
};

const gm = part(['in.gm', 'inr.gm'], 1.6e-4, {
  ...{ changes: [0.01057, 0.01069], moves: 0.01063 * 80 },
});
const gds = part(['in.gds'], 2e-6, {
  ...{ changes: [0.01098], moves: -0.00896 * 80 },
  share: { in: 'Rout', of: 0.816 },
  causes: [
    {
      key: 'gm_id',
      of: [{ name: 'in.gm_id', unit: '1/V', value: 16, change: 0.16 }],
      ...{ changes: [0.00795 * 2e-6], moves: -0.00648 * 80 },
    },
    {
      key: 'vds',
      of: [{ name: 'in.vds', unit: 'V', value: 0.54027, change: -0.00222 }],
      ...{ changes: [0.00231 * 2e-6], moves: -0.00189 * 80 },
    },
  ],
});
const byGmId: SheetReason = {
  choice: { name: 'in.gm_id', unit: '1/V', value: 16, change: 0.16 },
  result: { name: 'Av', value: 80, change: 0.00156 * 80 },
  equations: [Av, Rout],
  parts: [gm, gds],
  rest: -0.00011 * 80,
  inShort: { kind: 'against', more: gm, less: gds },
};
const ofPair: ReasonWords = {
  ...{ choice: 'gm/ID of in', side: 'more', percent: 0.156 },
  ...{ resultHtml: 'gain', inTextHtml: 'the gain' },
};

describe('the list of a change', () => {
  it('says that a small part of a sum moves, with the larger one below it', () => {
    expect(linesOf(reasonList(small, gain))).toMatchInlineSnapshot(`
      [
        "gain | L of ld, 700 nm to 1 µm | +7.63 %",
        "L of ld moves only gds of ld, which is 18 % of the sum in Rout.",
        "Rout == 1/(ld__gds + in__gds*(1 + Ai)/2)",
        " | share of the sum | changes by | moves the gain by",
        "gds of ld | 18 % | −38.6 % | +7.66 %",
        "gds of in | 82 % | +0.05 % | −0.04 %",
      ]
    `);
  });

  it('says that two parts move against each other, and what moves each', () => {
    expect(linesOf(reasonList(byGmId, ofPair))).toMatchInlineSnapshot(`
      [
        "gain | gm/ID of in, 1 % higher | +0.16 %",
        "A higher gm of in, inr raises the gain, but a higher gds of in lowers it almost as much.",
        "Av == gm_pair*Rout",
        "Rout == 1/(ld__gds + in__gds*(1 + Ai)/2)",
        " | share of the sum | changes by | moves the gain by",
        "gm of in, inr |  | +1.1 % | +1.06 %",
        "gds of in | 82 % | +1.10 % | −0.90 %",
        "  from its own gm/ID |  | +0.80 % | −0.65 %",
        "  from its VDS, 540 to 538 mV |  | +0.23 % | −0.19 %",
        "  the rest |  | +0.07 % | −0.06 %",
        "the rest |  |  | −0.01 %",
      ]
    `);
  });

  it('says of two parts how each moves and what it does to the result', () => {
    const sentence = (more: ReasonPart, less: ReasonPart): string => {
      const inShort = { kind: 'against' as const, more, less };
      return linesOf(reasonList({ ...byGmId, parts: [more, less], inShort }, ofPair))[1];
    };
    const equations = 'Av == gm_pair*Rout';
    const by = (name: string, change: number, moves: number, of = {}): ReasonPart => ({
      of: [{ name, unit: 'S', value: 1e-6, change: change * 1e-6, ...of }],
      moves: moves * 80,
    });
    expect(sentence(by('in.gds', -0.055, -0.03), by('in.gmb', 0.012, 0.0299))).toBe(
      'A lower gds of in lowers the gain, but a higher gmb of in raises it as much.',
    );
    // A voltage changes in volts, also where it is negative.
    const node = { name: 'V(x)', unit: 'V', value: -0.3, change: 0.001 };
    expect(sentence(by('', 0, 0.02, node), by('in.gm', -0.01, -0.017))).toBe(
      'A higher V(x) raises the gain, but a lower gm of in lowers it almost as much.',
    );
    // Two quantities of one part that move in two directions have no such word.
    const apart = part(['in.gm', 'inr.gm'], 1e-4, { changes: [0.01, -0.02], moves: 0.8 });
    expect(sentence(apart, by('in.gds', 0.01, -0.009))).toBe(equations);
    // The second part has no row.
    expect(sentence(by('in.gm', 0.01, 0.00006), by('in.gds', 0.01, -0.000049))).toBe(equations);
  });

  it('has one cause in the row of its part, and says where it leaves a rest', () => {
    const cause = (moves: number, unit = 'A') => ({
      ...{ key: 'id' as const, of: [{ name: 'in.id', unit, value: 1e-5, change: 1e-7 }] },
      ...{ changes: [moves * 2e-6], moves: -moves * 80 },
    });
    const by = (...causes: NonNullable<ReasonPart['causes']>[number][]): string[] => {
      const gds = part(['in.gds'], 2e-6, { changes: [0.01], moves: -0.01 * 80, causes });
      const reason = { ...byGmId, parts: [gds], rest: 0, inShort: undefined };
      return linesOf(reasonList(reason, ofPair)).slice(4);
    };
    expect(by(cause(0.01))).toEqual([
      'gds of in from its ID | +1.00 % | −1.00 %',
      'the rest |  | +1.16 %',
    ]);
    expect(by(cause(0.008))[0]).toBe('gds of in mostly from its ID | +1.00 % | −1.00 %');
    // A cause that gives less than it leaves has a row, and so has the rest.
    expect(by(cause(0.004)).slice(0, 3)).toEqual([
      'gds of in | +1.00 % | −1.00 %',
      '  from its ID | +0.40 % | −0.40 %',
      '  the rest | +0.60 % | −0.60 %',
    ]);
  });

  it('has no row that reads zero, but adds what it leaves out to the rest', () => {
    const [ld, own] = byLength.parts;
    const [a, b] = ['x.gds', 'y.gds'].map((name) =>
      part([name], 1e-7, { changes: [0.001], moves: 0.00004 * 80 }),
    );
    const Rx = { ...Rout, name: 'Rx', equation: '1/x.gds', parts: [{ name: 'x.gds' }] };
    const only = { ...byLength, equations: [Av, Rout, Rx], parts: [ld, own, a, b], rest: 0 };
    const reason = {
      ...only,
      result: { ...only.result, change: (0.07664 - 0.0004 + 0.00008) * 80 },
    };
    expect(linesOf(reasonList(reason, gain)).slice(1)).toEqual([
      'Av == gm_pair*Rout',
      'Rout == 1/(ld__gds + in__gds*(1 + Ai)/2)',
      ' | share of the sum | changes by | moves the gain by',
      'gds of ld | 18 % | −38.6 % | +7.66 %',
      'gds of in | 82 % | +0.05 % | −0.04 %',
      'the rest |  |  | +0.01 %',
    ]);
    // The larger term of the sum says why the result moves so little.
    const still = { ...own, moves: 0 };
    const inShort = { kind: 'share' as const, part: ld };
    expect(linesOf(reasonList({ ...only, parts: [ld, still, a], inShort }, gain))).toContain(
      'gds of in | 82 % | +0.05 % | 0.00 %',
    );
  });

  it('gives the change of a voltage in volts', () => {
    const volts = (value: number, changes: number[]): string => {
      const of = changes.map((change, i) => ({ name: `M${i}.vgs`, unit: 'V', value, change }));
      const reason = { ...byLength, parts: [{ of, moves: 0.8, causes: [] }] };
      return linesOf(reasonList(reason, ofPair))[3].split(' | ')[1];
    };
    expect(volts(0.8, [-0.00222])).toBe('−2.22 mV');
    expect(volts(0.8, [-0.000031])).toBe('−31.0 µV');
    expect(volts(0.8, [-0.0000312, 0.000002])).toBe('−31.2 to +2.00 µV');
    expect(volts(0.8, [0.0123])).toBe('+12.3 mV');
  });

  it('says how far a large part of a sum goes', () => {
    const [ld, own] = byLength.parts;
    const [large, less] = [
      { ...ld, share: { in: 'Rout', of: 0.816 } },
      { ...own, share: { in: 'Rout', of: 0.184 } },
    ];
    const reason: SheetReason = {
      ...{ ...byLength, parts: [large, less] },
      inShort: { kind: 'share', part: large },
    };
    expect(linesOf(reasonList(reason, gain))[1]).toBe(
      'gds of ld falls 38.6 %, and it is 82 % of the sum in Rout.',
    );
  });

  it('says it of the choice itself without "moves only"', () => {
    const K = part(['K'], 4, { changes: [0.01], moves: -0.1, share: { of: 0.2 } });
    const reason: SheetReason = {
      ...{ ...byLength, choice: { name: 'K', value: 4, change: 0.04 }, parts: [K] },
      inShort: { kind: 'share', part: K },
    };
    expect(linesOf(reasonList(reason, { ...gain, choice: 'K' }))[1]).toBe(
      'K is 20 % of the sum in gain.',
    );
  });

  it('has the two values of a result without an equation', () => {
    const reason: SheetReason = {
      choice: byGmId.choice,
      result: { name: 'V(tail)', unit: 'V', value: 0.3, change: 0.0012 },
      equations: [],
      parts: [
        {
          of: [{ name: 'V(tail)', unit: 'V', value: 0.3, change: 0.0012 }],
          ...{ moves: 0.0012, causes: [] },
        },
      ],
      rest: 0,
    };
    const words = { ...ofPair, percent: 0.4, resultHtml: 'V(tail)', inTextHtml: 'V(tail)' };
    expect(linesOf(reasonList(reason, words))).toEqual([
      'V(tail) | gm/ID of in, 1 % higher | +0.40 %',
      'V(tail) | 300 to 301 mV',
    ]);
  });

  it('says so where nothing moves', () => {
    const still = byGmId.parts.map((p) => ({ ...p, moves: 0 }));
    const { result } = byGmId;
    const reason = { ...byGmId, parts: still, result: { ...result, change: 0 } };
    expect(linesOf(reasonList(reason, { ...ofPair, percent: 0 }))).toEqual([
      'gain | gm/ID of in, 1 % higher | 0.00 %',
      'Nothing in the gain moves with it.',
    ]);
    const small = { ...reason, result: { ...result, change: 0.0001 * result.value } };
    expect(linesOf(reasonList(small, { ...ofPair, percent: 0.01 }))[1]).toBe(
      'No part alone moves the gain by 0.01 %.',
    );
  });

  it('names the point where the change is not at the design point', () => {
    const list = reasonList(undefined, { ...ofPair, place: 'CM_dc = 1.35 V' });
    expect(linesOf(list)).toEqual(['gain | gm/ID of in, 1 % higher, at CM_dc = 1.35 V | +0.16 %']);
    expect(list.isWaiting).toBe(true);
  });

  it('has a sentence where no reason came', () => {
    expect(linesOf(reasonList(null, ofPair))[1]).toBe(
      'This change was not divided into its parts.',
    );
  });
});
