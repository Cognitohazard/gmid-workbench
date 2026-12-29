// The two groups of choices in the Sensitivity tab, and the text of a change in each.

import { describe, expect, it } from 'vitest';
import { changeIn, inGroups, nextText, percentsText, percentText, shareText } from './changes';
import { withSpaces } from './filevalues.fixtures';

describe('the groups of choices', () => {
  const isLength = (name: string) => name.startsWith('L_');

  it('have the lengths last, and an empty group is left out', () => {
    expect(inGroups(['L_in', 'I_tail', 'L_ld'], isLength)).toEqual([
      { kind: 'step', of: ['I_tail'] },
      { kind: 'length', of: ['L_in', 'L_ld'] },
    ]);
    expect(inGroups(['L_in'], isLength).map((g) => g.kind)).toEqual(['length']);
    expect(inGroups([], isLength)).toEqual([]);
  });
});

describe('the change of a result', () => {
  it('has two decimals for 1 %, and one at the next length', () => {
    expect(changeIn({ relPerPct: 0.158 }, 'step')).toEqual({ text: '+0.16', size: 0.158 });
    expect(changeIn({ changePct: -15.25 }, 'length')?.text).toBe('−15.3');
  });

  it('has the size 0 where its text reads zero, so it stands last', () => {
    expect(changeIn({ relPerPct: 0.004 }, 'step')).toEqual({ text: '0.00', size: 0 });
    expect(changeIn({ changePct: -0.04 }, 'length')).toEqual({ text: '0.0', size: 0 });
  });

  it('is absent where the row has none of its kind', () => {
    expect(changeIn(undefined, 'step')).toBeUndefined();
    expect(changeIn({ relPerPct: 1 }, 'length')).toBeUndefined();
  });
});

describe('the list of a change', () => {
  it('has two decimals below 10 %, and one above', () => {
    expect([0.0762, -0.386].map((x) => withSpaces(percentText(x)))).toEqual(['+7.62 %', '−38.6 %']);
  });

  it('leaves out the last digit where parts that match differ in it', () => {
    const texts = (...parts: number[]) => withSpaces(percentsText(parts));
    expect(texts(0.01061, 0.01064)).toBe('+1.06 %');
    expect(texts(0.01069, 0.01057)).toBe('+1.1 %');
    expect(texts(0.0132, 0.0104)).toBe('+1.04 to +1.32 %');
    expect(texts(-0.0002, -0.0001)).toBe('−0.02 to −0.01 %');
  });

  it('has the share of a sum in whole percents', () => {
    expect([0.184, 0.004].map((x) => withSpaces(shareText(x)))).toEqual(['18 %', '< 1 %']);
  });
});

describe('the next length', () => {
  it('is a length, or the reason that none follows', () => {
    expect(withSpaces(nextText(1.4e-6))).toBe('1.4 µm');
    expect((['table', 'range', 'apart'] as const).map(nextText)).toEqual([
      ...['longest in the table', 'end of your range', 'longest shared length'],
    ]);
  });
});
