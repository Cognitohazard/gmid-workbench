// The two groups of choices in the Sensitivity tab, and the text of a change in each.

import { describe, expect, it } from 'vitest';
import type { SheetSensitivity } from '@gmid/mostab-core';
import {
  changeIn,
  checkIn,
  inGroups,
  percentsText,
  percentText,
  shareText,
  spokenChange,
  stepOf,
} from './changes';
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
    expect(changeIn({ changePct: 0.158 }, 'step')).toEqual({ text: '+0.16', size: 0.158 });
    expect(changeIn({ changePct: -15.25 }, 'length')?.text).toBe('−15.3');
  });

  it('has the size 0 where its text reads zero, so it stands last', () => {
    expect(changeIn({ changePct: 0.004 }, 'step')).toEqual({ text: '0.00', size: 0 });
    expect(changeIn({ changePct: -0.04 }, 'length')).toEqual({ text: '0.0', size: 0 });
  });

  it('is absent where the side has none', () => {
    expect(changeIn(undefined, 'step')).toBeUndefined();
    expect(changeIn({}, 'length')).toBeUndefined();
  });

  it('is read out with its side', () => {
    const change = { text: '−1.33', size: 1.33 };
    const spoken = (step: string, kind: 'step' | 'length') =>
      withSpaces(spokenChange('gain', change, 'L of ld', { side: 'less', kind, step }));
    expect(spoken('−1 %', 'step')).toBe('gain −1.33 % for 1 % less of L of ld');
    expect(spoken('560 nm', 'length')).toBe('gain −1.33 % for L of ld at 560 nm');
  });

  it('is the one at the worst point of a requirement, where it has one', () => {
    const [here, there] = [{ id: 'gain' }, { id: 'gain' }];
    const row = (pointChecks: unknown[]) =>
      ({ checks: [here], pointChecks }) as unknown as SheetSensitivity;
    expect(checkIn(row([there]), 'gain')).toBe(there);
    expect(checkIn(row([]), 'gain')).toBe(here);
    expect(checkIn(undefined, 'gain')).toBeUndefined();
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

describe('the step of a choice', () => {
  const row = (more: unknown, less: unknown) =>
    ({ more: { to: more }, less: { to: less } }) as SheetSensitivity;
  const textsOf = (of: SheetSensitivity | undefined, kind: 'step' | 'length') =>
    (['more', 'less'] as const).map((side) => withSpaces(stepOf(of, side, kind).text));

  it('is 1 % up and down, or the length on each side', () => {
    expect(textsOf(row(1.01, 0.99), 'step')).toEqual(['+1 %', '−1 %']);
    expect(textsOf(row(1.4e-6, 7e-7), 'length')).toEqual(['1.4 µm', '700 nm']);
    expect(textsOf(undefined, 'step')).toEqual(['+1 %', '−1 %']);
    expect(textsOf(undefined, 'length')).toEqual(['', '']);
  });

  it('is the reason on a side that has none', () => {
    const atEnds = row('table', 'range');
    expect(textsOf(atEnds, 'length')).toEqual(['longest in the table', 'end of your range']);
    expect(textsOf(row('range', 0.99), 'step')).toEqual(['end of your range', '−1 %']);
    expect(textsOf(row('apart', 'apart'), 'length')).toEqual([
      ...['longest shared length', 'shortest shared length'],
    ]);
    expect(stepOf(atEnds, 'more', 'length').isNone).toBe(true);
  });
});
