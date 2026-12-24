// The products of the conditions of a cascode OTA, from its wiring and with no table.

import { describe, expect, it } from 'vitest';
import { productOf, times, type Product } from './products';
import { finest } from './ratios';

const ratio = (over: string, under: string, k = 1): Product =>
  times(productOf(over.split(' '), k), productOf(under.split(' ')), -1);

/** Each product by the values that it reads. */
const readsIn = (from: Readonly<Record<string, string>>) => {
  const readsOf = (f: string): Set<string> => new Set((from[f] ?? '').split(' ').filter(Boolean));
  const of = (p: Product): string =>
    [...new Set([...p.of.keys()].flatMap((f) => [...readsOf(f)]))].sort().join(' ');
  return { readsOf, of };
};

describe('ratios that are multiplied with one another', () => {
  // The left half of a telescopic OTA: the cascode devices read the nodes at their sources, and the pair
  // reads the tail.
  const { readsOf, of } = readsIn({
    casc_nr: 'ar',
    casc_pr: 'br',
    mirr: 'br',
    inr: 'ar tail',
    in: 'tail',
  });
  const three = [
    ratio('casc_n casc_pr', 'casc_nr casc_p'),
    ratio('casc_n inr', 'casc_nr in'),
    ratio('in mirr', 'inr mir'),
  ];

  it('give the voltages of a telescopic OTA one after the other', () => {
    const found = finest(three, readsOf, []);
    expect(found.map(of)).toEqual(['br', 'ar br', 'ar tail']);
    const [{ of: powers }] = found;
    const sign = powers.get('mirr')!;
    expect(Object.fromEntries([...powers].map(([f, n]) => [f, n * sign]))).toEqual({
      mirr: 1,
      casc_p: 1,
      mir: -1,
      casc_pr: -1,
    });
  });

  it('stay as they are where each value has a ratio of its own', () => {
    const [x, y] = [ratio('a', 'b'), ratio('a c', 'b')];
    const reads = readsIn({ a: 'x', c: 'y' }).readsOf;
    expect(finest([x, y], reads, [])).toEqual([x, y]);
    expect(finest([y, x], reads, [])[0]).toBe(x);
  });

  it('stay as they are where no product reads fewer values', () => {
    const both = [ratio('a', 'b'), ratio('a', 'c')];
    const reads = readsIn({ a: 'x y', b: 'x', c: 'y' }).readsOf;
    const found = finest(both, reads, []);
    expect(found[0]).toBe(both[0]);
    expect(found[1]).toBe(both[1]);
  });

  it('count a value as known that another condition gives', () => {
    const both = [ratio('a b', 'c'), ratio('a', 'd')];
    const { readsOf: reads, of: readBy } = readsIn({ a: 'x', b: 'y', d: 'z' });
    expect(finest(both, reads, [new Set(['x'])]).map(readBy)).toEqual(['x y', 'x z']);
  });

  it('keep the numbers and the powers of what they are made of', () => {
    const { readsOf: reads } = readsIn({ a: 'x y', b: 'x' });
    // a²·b = 1/8 and a·c = 2 give b/c² = 1/32.
    const [first] = finest([ratio('a a b', 'one', 8), ratio('a c', 'one', 0.5)], reads, []);
    const numberOf = (p: Product, at: Readonly<Record<string, number>>): number =>
      [...p.of].reduce((v, [f, n]) => v * at[f] ** n, p.k);
    expect([...first.of.keys()]).not.toContain('a');
    // It is one where both are one: a = 1/2, b = 1/2 and c = 4.
    expect(numberOf(first, { b: 0.5, c: 4, one: 1 })).toBeCloseTo(1, 12);
    expect(numberOf(first, { b: 0.6, c: 4, one: 1 })).not.toBeCloseTo(1, 3);
  });
});
