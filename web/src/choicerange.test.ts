// The pieces of the bar of a feasible range, and the bar as a sentence.

import { describe, expect, it } from 'vitest';
import { spokenRange, strengthOf, withOpen, type BarSpan } from './choicerange';

describe('the pieces of a bar', () => {
  const bar: BarSpan[] = [
    { kind: 'removed', from: 0, to: 40 },
    { kind: 'open', from: 40, to: 50 },
    { kind: 'allowed', from: 50, to: 100 },
  ];

  it('are hatched on both sides of a length that has a mark', () => {
    expect(withOpen(bar, [[30, 50]])).toEqual([
      { kind: 'removed', from: 0, to: 30 },
      { kind: 'open', from: 30, to: 50 },
      { kind: 'allowed', from: 50, to: 100 },
    ]);
  });

  it('stay removed between two marks that are apart, and allowed beside one', () => {
    const none: BarSpan[] = [{ kind: 'removed', from: 0, to: 100 }];
    expect(
      withOpen(none, [
        [0, 20],
        [70, 90],
      ]),
    ).toEqual([
      { kind: 'open', from: 0, to: 20 },
      { kind: 'removed', from: 20, to: 70 },
      { kind: 'open', from: 70, to: 90 },
      { kind: 'removed', from: 90, to: 100 },
    ]);
    expect(withOpen(bar, [[45, 60]])).toEqual(bar);
    expect(withOpen(bar, [])).toEqual(bar);
  });

  it('are one where two marks share a side', () => {
    const none: BarSpan[] = [{ kind: 'removed', from: 0, to: 100 }];
    const marks = [
      [10, 30],
      [20, 40],
    ] as const;
    expect(withOpen(none, marks).map((s) => [s.kind, s.from, s.to])).toEqual([
      ['removed', 0, 10],
      ['open', 10, 40],
      ['removed', 40, 100],
    ]);
  });
});

describe('the strength of a mark', () => {
  it('is full at the limit, half at the table error, and gone at twice the error', () => {
    expect([-1, 0, 0.5, 1, 2, 3].map(strengthOf)).toEqual([1, 1, 0.75, 0.5, 0, 0]);
  });
});

describe('the bar in words', () => {
  it('names the values that are borderline after the range', () => {
    const range = { name: 'x', ends: [{ at: 10.5 }, { at: 18 }] } as const;
    const said = (near: string) =>
      spokenRange('gm/ID', { text: '10.5 to 18', near }, range, () => 'gain');
    expect(said('from 10.32')).toBe('gm/ID, 10.5 to 18, borderline from 10.32');
    expect(said('')).toBe('gm/ID, 10.5 to 18');
  });
});
