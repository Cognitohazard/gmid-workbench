import { describe, expect, it } from 'vitest';
import { ranksOf, type Tie } from './place';

/** A pair with a resistor load on each side and a source at its tail, by the names of its parts. */
const pair = ([left, right, tail]: readonly string[], load: string): Tie[] => [
  { says: 'supply', of: ['vdd'] },
  { says: 'source', of: ['I1', tail] },
  { says: 'transistor', of: [`${left}1`, left, tail] },
  { says: 'transistor', of: [`${right}1`, right, tail] },
  { says: 'resistor', of: [`${left}2`, 'vdd', left] },
  { says: load, of: [`${right}2`, 'vdd', right] },
];
const inOrder = (ties: readonly Tie[]): string[] =>
  [...ranksOf(ties)].sort(([, x], [, y]) => x - y).map(([id]) => id);

describe('the place of each part in a circuit', () => {
  it('has the same rank for every name and every order', () => {
    const first = inOrder(pair(['a', 'b', 't'], 'inductor'));
    const other = inOrder(pair(['z', 'c', 'e'], 'inductor').reverse());
    const back: Record<string, string> = { z: 'a', c: 'b', e: 't' };
    expect(other.map((id) => id.replace(/^[zce]/, (x) => back[x]))).toEqual(first);
  });

  it('gives the parts of two equal halves the ranks of one half after the other', () => {
    const ranks = ranksOf(pair(['a', 'b', 't'], 'resistor'));
    expect(new Set(ranks.values()).size).toBe(ranks.size);
    const isFirst = ['', '1', '2'].map((q) => ranks.get(`a${q}`)! < ranks.get(`b${q}`)!);
    expect(new Set(isFirst).size).toBe(1);
  });
});
