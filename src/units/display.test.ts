import { describe, expect, it } from 'vitest';
import { displayConversion, formatDisplay, parseDisplay, spellUnit } from './display';

describe('display units', () => {
  it('shows a voltage gain in dB and reads it back', () => {
    expect(formatDisplay(15, 'V/V', 'dB')).toBe('23.52\u00a0dB');
    expect(parseDisplay('23.5 dB', 'V/V', 'dB')).toBeCloseTo(14.96, 2);
    expect(parseDisplay('20', 'V/V', 'dB')).toBeCloseTo(10, 12);
  });

  it('offers dB only for a ratio', () => {
    expect(displayConversion('V', 'dB')).toBeUndefined();
    expect(formatDisplay(0.5, 'V', 'dB')).toBe('500\u00a0mV');
  });

  it('fixes a prefix on the unit or on its denominator', () => {
    expect(formatDisplay(5e6, 'V/s', 'V/µs')).toBe('5\u00a0V/µs');
    expect(parseDisplay('5 V/µs', 'V/s', 'V/µs')).toBeCloseTo(5e6, 6);
    expect(formatDisplay(0.0159, 'V', 'mV')).toBe('15.9\u00a0mV');
    expect(parseDisplay('15.9', 'V', 'mV')).toBeCloseTo(0.0159, 12);
  });

  it('falls back to engineering notation in the unit itself', () => {
    expect(formatDisplay(2e-12, 'F', undefined)).toBe('2\u00a0pF');
    expect(formatDisplay(12, '1/V', undefined, true)).toBe('12');
    // A pure number is a plain number, never a prefix with no unit after it.
    expect(formatDisplay(0.5179, '1', undefined, true)).toBe('0.5179');
    expect(formatDisplay(0.5179, 'V/V', undefined, true)).toBe('0.5179');
    expect(formatDisplay(0.5179, '1', undefined)).toBe('0.5179');
    expect(formatDisplay(12, '1/V', undefined)).toBe('12\u00a01/V');
    expect(parseDisplay('2 pF', 'F', undefined)).toBeCloseTo(2e-12, 24);
    expect(formatDisplay(5e6, 'V/s', 'V/h')).toBe('5\u00a0MV/s');
  });

  it('keeps the hyphen of a positive exponent in a display unit', () => {
    expect(formatDisplay(1.234e-13, 'V/s', 'V/µs')).toBe('1.234e-19\u00a0V/µs');
    expect(formatDisplay(17.5, '1/V', undefined, true, false, true)).toBe('17.50');
  });

  it('writes a gain that has no dB in its own unit', () => {
    expect(formatDisplay(0, 'V/V', 'dB')).toBe('0\u00a0V/V');
    expect(formatDisplay(-2, 'V/V', 'dB', true)).toBe('−2\u00a0V/V');
  });

  it('reads an ASCII u for µ, and a value typed in its own unit', () => {
    expect(parseDisplay('5 V/us', 'V/s', 'V/µs')).toBeCloseTo(5e6, 6);
    expect(parseDisplay('5e6 V/s', 'V/s', 'V/µs')).toBeCloseTo(5e6, 6);
    expect(parseDisplay('15 V/V', 'V/V', 'dB')).toBe(15);
  });

  it('refuses text that is not a number in the display unit', () => {
    expect(() => parseDisplay('loud', 'V/V', 'dB')).toThrow(TypeError);
    expect(() => parseDisplay('', 'V/s', 'V/µs')).toThrow(TypeError);
  });

  it('reads a unit typed as the field shows it', () => {
    expect(parseDisplay('5 nV/√Hz', 'V/sqrt(Hz)', 'nV/sqrt(Hz)')).toBeCloseTo(5e-9, 20);
    expect(parseDisplay('60°', 'deg', undefined)).toBe(60);
  });

  it('spells a unit as a reader writes it', () => {
    expect(spellUnit('V/sqrt(Hz)')).toBe('V/√Hz');
    expect(spellUnit('ohm')).toBe('Ω');
    expect(spellUnit('deg')).toBe('°');
    expect(spellUnit('1')).toBe('');
  });

  it('refuses a prefix alone in a field with a display unit, which could be read either way', () => {
    expect(() => parseDisplay('5n', 'V/sqrt(Hz)', 'nV/sqrt(Hz)')).toThrow(/without a prefix/);
    expect(() => parseDisplay('5M', 'V/s', 'V/µs')).toThrow(/without a prefix/);
    expect(parseDisplay('5 MV/s', 'V/s', 'V/µs')).toBeCloseTo(5e6, 6);
  });

  it('reads a noise density in nV/√Hz, a prefix written into the unit', () => {
    expect(formatDisplay(30e-9, 'V/sqrt(Hz)', 'nV/sqrt(Hz)')).toBe('30\u00a0nV/sqrt(Hz)');
    expect(parseDisplay('30', 'V/sqrt(Hz)', 'nV/sqrt(Hz)')).toBeCloseTo(30e-9, 20);
  });
});
