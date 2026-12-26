// Products and sums of named values, as the ratios of currents are written. The expected forms are
// worked by hand.

import { describe, expect, it } from 'vitest';
import { ONE, Sums, productOf, times } from './products';

const name = (term: string) => term;

describe('a product of named values', () => {
  it('drops a factor that stands above and below the line', () => {
    const ratio = times(productOf(['a', 'b'], 6), productOf(['b', 'c'], 2), -1);
    expect(new Sums().write(ratio, name)).toBe('3*a/c');
    expect(times(ratio, ratio, -1)).toEqual(ONE);
  });

  it('is zero without a factor where one of its parts is zero', () => {
    const zero = times(productOf(['a'], 0), productOf(['b']));
    expect(zero).toEqual({ k: 0, of: new Map() });
  });
});

describe('a sum of products', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((t) => productOf([t]));

  it('is one factor, the same one in whatever order it is added up', () => {
    const sums = new Sums();
    expect(sums.of([a, b])).toEqual(sums.of([b, a]));
    expect(times(sums.of([a, b]), sums.of([b, a]), -1)).toEqual(ONE);
    // A common scale and a common factor stand in front of it.
    const scaled = sums.of([times(a, productOf(['c'], 2)), times(b, productOf(['c'], 2))]);
    expect(sums.write(times(scaled, sums.of([a, b]), -1), name)).toBe('2*c');
  });

  it('adds up a sum that it holds as a factor', () => {
    const sums = new Sums();
    // (a + b)*c - b*c is a*c.
    const product = times(sums.of([a, b]), c);
    expect(sums.of([product, times(b, productOf(['c'], -1))])).toEqual(productOf(['a', 'c']));
  });

  it('is zero where only rounding is left of it', () => {
    const third = times(a, productOf([], 1 / 3));
    expect(new Sums().of([third, third, third, productOf(['a'], -1)]).k).toBe(0);
  });

  it('of plain numbers is a number, and zero where only rounding is left of it', () => {
    const sum = (...of: number[]) => new Sums().of(of.map((k) => productOf([], k)));
    expect(sum(0.5, 2, -1)).toEqual(productOf([], 1.5));
    expect(sum(0.1, 0.2, -0.3)).toEqual({ k: 0, of: new Map() });
  });

  it('reads each term of its parts, and is written with them', () => {
    const sums = new Sums();
    const share = times(a, sums.of([a, productOf(['b'], -1)]), -1);
    expect([...sums.termsOf(share)].sort()).toEqual(['a', 'b']);
    expect(sums.write(share, name)).toBe('a/(a - b)');
    expect(sums.write(times(ONE, sums.of([a, b]), -1), name)).toBe('1/(a + b)');
  });
});
