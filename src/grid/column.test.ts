import { describe, expect, it } from 'vitest';
import { numbersOf, storedColumn, valueAt } from './column';

const inHalf = (...values: number[]): boolean => 'six' in storedColumn(Float64Array.from(values));

describe('a column in half the memory', () => {
  // A fixed sequence of numbers, so that a failure repeats.
  let seed = 1;
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;

  it('gives back every number of at most six digits, to the last bit', () => {
    for (let e = -43; e <= 21; e++) {
      const values = Float64Array.from({ length: 2000 }, () => {
        const digits = 1 + next(999_999);
        // The smallest number that 32 bits hold with all their digits is 1.18e-38.
        const text = `${next(2) ? '-' : ''}${e < -37 ? 100_000 + (digits % 900_000) : digits}e${e}`;
        return Number(text);
      });
      const column = storedColumn(values);
      expect(inHalf(...values), `e${e}`).toBe(true);
      expect(
        numbersOf(column).every((v, i) => Object.is(v, values[i])),
        `e${e}`,
      ).toBe(true);
    }
  });

  it('gives back the powers of ten and their neighbours, zeros, and what is no number', () => {
    const powers = Array.from({ length: 64 }, (_, i) => i - 37).flatMap((e) =>
      ['1', '1.00001', '9.99999', '-1'].map((n) => Number(`${n}e${e}`)),
    );
    const values = [...powers, 0, -0, NaN, Infinity, -Infinity];
    const column = storedColumn(Float64Array.from(values));
    expect('six' in column).toBe(true);
    values.forEach((v, i) => expect(valueAt(column, i)).toBe(v));
  });

  it('keeps 64 bits for a column with one number that would not come back', () => {
    expect(inHalf(0.123456, 1e-6)).toBe(true);
    expect(inHalf(0.123456, 1.234567e-6)).toBe(false); // seven digits
    expect(inHalf(0.123456, 0.1 + 0.2)).toBe(false);
    expect(inHalf(1e-24, 3e-72)).toBe(false); // below the smallest 32-bit number
    const values = Float64Array.of(0.123456, 1.234567e-6);
    expect(storedColumn(values)).toBe(values);
  });

  it('reads a part of a column in both forms', () => {
    for (const last of [4e-6, 4.000001e-6]) {
      const column = storedColumn(Float64Array.of(1e-6, 2e-6, 3e-6, last));
      expect([...numbersOf(column, 1, 3)]).toEqual([2e-6, 3e-6]);
      expect([...numbersOf(column, 2)]).toEqual([3e-6, last]);
    }
  });
});
