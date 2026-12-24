// How far two numbers are apart, as the comparison of two designs says it.

import { describe, expect, it } from 'vitest';
import { differenceText } from './eng';

const between = (from: number, to: number, unit?: string, displayUnit?: string): string =>
  differenceText(from, to, { unit, displayUnit }).replaceAll('\u00a0', ' ');

describe('the difference of two values', () => {
  it('is in percent of the first', () => {
    expect(between(10, 8, 'S/A')).toBe('−20 %');
    expect(between(60.84e-6, 63.31e-6, 'A')).toBe('+4 %');
    expect(between(-2, -1, 'V')).toBe('+50 %');
    expect(between(5, 5)).toBe('0 %');
  });

  it('is in decibels or degrees for a value that is shown in them', () => {
    expect(between(10, 20, 'V/V', 'dB')).toBe('+6 dB');
    expect(between(51.83, 72.71, 'deg')).toBe('+21 °');
    expect(between(60, 60, 'deg')).toBe('0 °');
  });

  it('is in millivolts for a headroom', () => {
    const headroom = differenceText(0.00386, 0.04267, { unit: 'V' }, true);
    expect(headroom.replaceAll('\u00a0', ' ')).toBe('+39 mV');
  });

  it('is that of the numbers on the screen', () => {
    expect(between(1.00001, 1.00002)).toBe('0 %');
  });

  it('is empty where no percentage says it', () => {
    expect(between(0, 5, 'V')).toBe('');
    expect(between(1, NaN)).toBe('');
    expect(between(0, 0)).toBe('0 %');
  });
});
