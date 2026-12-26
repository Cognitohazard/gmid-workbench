import { expect, it } from 'vitest';
import { decimal, isDecimal, sixDigits } from './decimal';

it('gives the number that the text of a decimal number gives, to the last bit', () => {
  const wrong: string[] = [];
  // 211 has no factor in common with a power of ten, so the last digits take every value.
  for (let places = -22; places < 300; places++)
    for (let n = 1 + (places & 127); n < 1e6; n += 211)
      if (decimal(n, places) !== Number(`${n}e${-places}`)) wrong.push(`${n}e${-places}`);
  expect(wrong).toEqual([]);
});

it('says where a number needs the reading of its text', () => {
  expect(isDecimal(999_999_999_999_999, 22)).toBe(true);
  expect(isDecimal(999_999, 299)).toBe(true);
  expect(isDecimal(1_000_000, 23)).toBe(false);
  expect(isDecimal(1, 300)).toBe(false);
  expect(isDecimal(1, -23)).toBe(false);
});

it('gives the number of six digits beside a number', () => {
  expect(sixDigits(1.2345678e-13)).toBe(1.23457e-13);
  expect(sixDigits(-9.999996e-30)).toBe(-1e-29);
  expect(sixDigits(1.23457e-13, 2)).toBe(1.23459e-13);
  expect(sixDigits(-1.23457e-13, 2)).toBe(-1.23459e-13);
  expect(sixDigits(0)).toBe(0);
});
