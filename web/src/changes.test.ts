// The two groups of choices in the Sensitivity tab, and the text of a change in each.

import { describe, expect, it } from 'vitest';
import { changeIn, inGroups, nextText } from './changes';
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

describe('the next length', () => {
  it('is a length, or the reason that none follows', () => {
    expect(withSpaces(nextText(1.4e-6))).toBe('1.4 µm');
    expect((['table', 'range', 'apart'] as const).map(nextText)).toEqual([
      ...['longest in the table', 'end of your range', 'longest shared length'],
    ]);
  });
});
