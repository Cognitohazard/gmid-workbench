import { describe, it, expect } from 'vitest';
import {
  parseEng,
  parseSI,
  formatEng,
  formatSI,
  formatQuantity,
  plainNumber,
  formatPlainTicks,
  formatTick,
  formatAxisTicks,
} from './index';

describe('parseEng', () => {
  it('parses the spec examples', () => {
    expect(parseEng('100n')).toBeCloseTo(1e-7, 18);
    expect(parseEng('0.1u')).toBeCloseTo(1e-7, 18);
    expect(parseEng('10MEG')).toBe(1e7);
    expect(parseEng('1.8')).toBe(1.8);
    expect(parseEng('1e-7')).toBe(1e-7);
    expect(parseEng('2.5m')).toBeCloseTo(2.5e-3, 18);
  });

  it('honors the SPICE m=milli / meg=mega convention case-insensitively', () => {
    expect(parseEng('1m')).toBe(1e-3);
    expect(parseEng('1M')).toBe(1e-3); // single char, either case, is MILLI
    expect(parseEng('1meg')).toBe(1e6);
    expect(parseEng('1Meg')).toBe(1e6);
    expect(parseEng('1MEG')).toBe(1e6);
    expect(parseEng('1mEg')).toBe(1e6);
  });

  it('parses every SI/SPICE suffix', () => {
    expect(parseEng('1f')).toBe(1e-15);
    expect(parseEng('1p')).toBe(1e-12);
    expect(parseEng('1n')).toBe(1e-9);
    expect(parseEng('1u')).toBe(1e-6);
    expect(parseEng('1k')).toBe(1e3);
    expect(parseEng('1g')).toBe(1e9);
    expect(parseEng('1G')).toBe(1e9);
    expect(parseEng('1t')).toBe(1e12);
    expect(parseEng('1T')).toBe(1e12);
  });

  it('parses plain and scientific notation without suffix', () => {
    expect(parseEng('2.5E3')).toBe(2500);
    expect(parseEng('-3')).toBe(-3);
    expect(parseEng('.5')).toBe(0.5);
    expect(parseEng('+1.25e2')).toBe(125);
    expect(parseEng('  42  ')).toBe(42);
  });

  it('handles signed values with suffixes', () => {
    expect(parseEng('-100n')).toBeCloseTo(-1e-7, 18);
    expect(parseEng('-2.5meg')).toBe(-2.5e6);
  });

  it('throws TypeError on invalid input', () => {
    expect(() => parseEng('')).toThrow(TypeError);
    expect(() => parseEng('   ')).toThrow(TypeError);
    expect(() => parseEng('abc')).toThrow(TypeError);
    expect(() => parseEng('1x')).toThrow(TypeError); // unknown suffix
    expect(() => parseEng('1.2.3')).toThrow(TypeError); // trailing junk is not a suffix
    expect(() => parseEng('nn')).toThrow(TypeError);
    // @ts-expect-error non-string input
    expect(() => parseEng(5)).toThrow(TypeError);
  });

  it('throws when the suffix overflows a finite mantissa to Infinity', () => {
    // The mantissa alone is finite, so only a post-multiply check catches this.
    expect(() => parseEng('1e307k')).toThrow(TypeError);
    expect(() => parseEng('-1e308t')).toThrow(TypeError);
  });
});

describe('formatEng', () => {
  it('renders 0 as "0"', () => {
    expect(formatEng(0)).toBe('0');
  });

  it('uses engineering suffixes (round-trippable, SPICE meg for mega)', () => {
    expect(formatEng(1e-7)).toBe('100n');
    expect(formatEng(1e-6)).toBe('1u');
    expect(formatEng(1e-3)).toBe('1m');
    expect(formatEng(1)).toBe('1');
    expect(formatEng(1e3)).toBe('1k');
    expect(formatEng(1e6)).toBe('1meg');
    expect(formatEng(1e9)).toBe('1g');
    expect(formatEng(2500)).toBe('2.5k');
    expect(formatEng(-1e-7)).toBe('-100n');
  });

  it('drops trailing zeros and honors sig figs', () => {
    expect(formatEng(1.23456e-6, 3)).toBe('1.23u');
    expect(formatEng(1.5e-6, 4)).toBe('1.5u');
    expect(formatEng(1000)).toBe('1k');
  });

  it('handles boundary rounding spill', () => {
    // 999.95 µ at 4 sig-figs rounds to 1000µ -> should promote to 1m
    expect(formatEng(999.95e-6, 4)).toBe('1m');
  });

  it('round-trips formatEng -> parseEng', () => {
    for (const x of [1e-7, 1e-6, 2.5e-3, 1.8, 100, 4700, 3.3e6, 1.602e-19]) {
      const back = parseEng(formatEng(x));
      const relErr = Math.abs(back - x) / Math.abs(x);
      expect(relErr).toBeLessThan(1e-6);
    }
  });

  it('round-trips the spec 1e-7 case to ~1e-7', () => {
    const s = formatEng(1e-7);
    expect(parseEng(s)).toBeCloseTo(1e-7, 18);
  });

  it('falls back to scientific notation outside the suffix ladder', () => {
    const huge = formatEng(1e40);
    // Beyond Q (1e30) there is no suffix, so a scientific tail must appear.
    expect(huge).toMatch(/e/);
    const back = Number(huge); // plain JS scientific notation parses directly
    expect(Math.abs(back - 1e40) / 1e40).toBeLessThan(1e-6);
  });
});

describe('formatSI', () => {
  it('uses standard SI prefixes (capital ≥1e3, µ for micro)', () => {
    expect(formatSI(1e9)).toBe('1G');
    expect(formatSI(1e6)).toBe('1M');
    expect(formatSI(1e3)).toBe('1k');
    expect(formatSI(200e9, 3)).toBe('200G');
    expect(formatSI(1.5e-6)).toBe('1.5µ');
    expect(formatSI(1e-3)).toBe('1m');
    expect(formatSI(0)).toBe('0');
    expect(formatSI(-2.5e9)).toBe('−2.5G');
  });
});

describe('formatTick', () => {
  it('sets the SI prefix off from the number by a space, and writes a bare number alone', () => {
    expect(formatTick(0.01)).toBe('10\u00a0m');
    expect(formatTick(1e8)).toBe('100\u00a0M');
    expect(formatTick(1)).toBe('1');
    expect(formatTick(0)).toBe('0');
    expect(formatTick(-2.5e-6)).toBe('−2.5\u00a0µ');
    expect(formatTick(1.23456e9)).toBe('1.23\u00a0G');
  });
});

describe('formatAxisTicks', () => {
  it('writes every tick of one axis with the prefix of the largest', () => {
    expect(formatAxisTicks([0.85, 0.9, 0.95, 1, 1.05])).toEqual([
      '0.85',
      '0.9',
      '0.95',
      '1',
      '1.05',
    ]);
    expect(formatAxisTicks([0, 2e-6, 4e-6, 6e-6])).toEqual([
      '0',
      '2\u00a0µ',
      '4\u00a0µ',
      '6\u00a0µ',
    ]);
    expect(formatAxisTicks([500e-6, 750e-6, 1e-3])).toEqual([
      '0.5\u00a0m',
      '0.75\u00a0m',
      '1\u00a0m',
    ]);
    expect(formatAxisTicks([-20e-3, 0, 20e-3])).toEqual(['−20\u00a0m', '0', '20\u00a0m']);
    expect(formatAxisTicks([1, NaN])).toEqual(['1', null]);
    expect(formatAxisTicks([2.7e-17, 0.2, 0.4])).toEqual(['0', '200\u00a0m', '400\u00a0m']);
    // A column of measured values keeps its figures: 66.0, not 66.
    expect(formatAxisTicks([194e-6, 66e-6, 0.661e-6], 3, true)).toEqual([
      '194\u00a0µ',
      '66.0\u00a0µ',
      '0.661\u00a0µ',
    ]);
  });
});

describe('parseSI', () => {
  const close = (got: number, want: number) => expect(got / want).toBeCloseTo(1, 12);

  it('reads a value as the display writes it, pasted back: the no-break space and the minus sign', () => {
    close(parseSI('20\u00a0mV', 'V'), 0.02);
    close(parseSI('\u221220\u00a0mV', 'V'), -0.02);
    close(parseSI('20 mV', 'V'), 0.02);
    close(parseSI('\u221220 mV', 'V'), -0.02);
    close(parseSI(formatQuantity(-0.02, 'V'), 'V'), -0.02);
  });

  it('reads plain numbers and exponents', () => {
    expect(parseSI('1.8')).toBe(1.8);
    expect(parseSI('-3')).toBe(-3);
    expect(parseSI('.5')).toBe(0.5);
    close(parseSI('2.5e3'), 2500);
    expect(parseSI('  0  ')).toBe(0);
  });

  it('reads prefixes case-sensitively: m is milli, M is mega', () => {
    close(parseSI('8m'), 8e-3);
    close(parseSI('8M'), 8e6);
    close(parseSI('8 m', 'Hz'), 8e-3);
    close(parseSI('8 M', 'Hz'), 8e6);
    close(parseSI('8 mHz', 'Hz'), 8e-3);
    close(parseSI('8 MHz', 'Hz'), 8e6);
    close(parseSI('1k'), 1e3);
    close(parseSI('1G'), 1e9);
    close(parseSI('1T'), 1e12);
    close(parseSI('1n'), 1e-9);
    close(parseSI('1p'), 1e-12);
    close(parseSI('1f'), 1e-15);
  });

  it('reads all three micro spellings', () => {
    close(parseSI('0.5u'), 0.5e-6);
    close(parseSI('150 \u00b5S', 'S'), 150e-6);
    close(parseSI('150 \u03bcS', 'S'), 150e-6);
  });

  it('reads meg in any case as mega', () => {
    close(parseSI('1meg'), 1e6);
    close(parseSI('1MEG'), 1e6);
    close(parseSI('1Meg', 'Hz'), 1e6);
    close(parseSI('1 megHz', 'Hz'), 1e6);
  });

  it("allows the field's unit, alone or after a prefix, with or without a space", () => {
    expect(parseSI('5 V', 'V')).toBe(5);
    expect(parseSI('5V', 'V')).toBe(5);
    close(parseSI('750 mV', 'V'), 0.75);
    close(parseSI('750mV', 'V'), 0.75);
    expect(parseSI('5 mV·µm', 'mV·µm')).toBe(5); // a unit that starts with a prefix letter
    expect(parseSI('15', '1/V')).toBe(15);
    expect(parseSI('15 1/V', '1/V')).toBe(15);
    expect(parseSI('2 F', 'F')).toBe(2); // capital F is farad, never femto
    close(parseSI('2f', 'F'), 2e-15);
  });

  it('reads a unit that is itself a prefix letter only after a space', () => {
    close(parseSI('5m', 'm'), 5e-3); // the SPICE habit: milli
    expect(parseSI('5 m', 'm')).toBe(5); // the displayed form: metres
    close(parseSI('5 mm', 'm'), 5e-3);
    close(parseSI('5mm', 'm'), 5e-3);
    close(parseSI('180 nm', 'm'), 180e-9);
  });

  it('refuses what it cannot read, and guesses nothing', () => {
    expect(() => parseSI('')).toThrow(/empty/);
    expect(() => parseSI('   ')).toThrow(/empty/);
    expect(() => parseSI('abc')).toThrow(/not a number/);
    expect(() => parseSI('5O0n')).toThrow(TypeError);
    expect(() => parseSI('1g')).toThrow(/not an SI prefix/); // SPICE g: not SI
    expect(() => parseSI('1x', 'Hz')).toThrow(/not an SI prefix or the unit Hz/);
    expect(() => parseSI('8 Mhz', 'Hz')).toThrow(/"hz" .* is not the unit Hz/);
    expect(() => parseSI('8 MHZ', 'Hz')).toThrow(/not the unit Hz/);
    expect(() => parseSI('5 A', 'V')).toThrow(/not an SI prefix or the unit V/);
    expect(() => parseSI('5 mA', 'V')).toThrow(/"A" .* is not the unit V/);
    expect(() => parseSI('5 V')).toThrow(/not an SI prefix/); // no unit on this field
    expect(() => parseSI('5 mV')).toThrow(/takes no unit/);
    expect(() => parseSI('5 Hz', '1')).toThrow(/not an SI prefix/); // dimensionless
    expect(() => parseSI('1 k Hz', 'Hz')).toThrow(
      /space between the prefix and the unit: write 1\u00a0kHz/,
    );
    expect(() => parseSI('1.2.3')).toThrow(/not an SI prefix/);
    expect(() => parseSI('1e307T')).toThrow(/too large/);
    expect(() => parseSI('--1')).toThrow(/not a number/);
  });

  it('writes a dimensionless value as a plain number, with an exponent only when tiny or huge', () => {
    expect(formatQuantity(0.517936)).toBe('0.5179');
    expect(formatQuantity(0.517936, '1')).toBe('0.5179');
    expect(formatQuantity(12)).toBe('12');
    expect(formatQuantity(1500)).toBe('1500');
    expect(formatQuantity(-0.04)).toBe('−0.04');
    expect(formatQuantity(2.5e-6)).toBe('2.5e-6');
    expect(formatQuantity(3.2e7)).toBe('3.2e7');
    expect(formatQuantity(0)).toBe('0');
    expect(formatQuantity(0.5179, 'V/V')).toBe('0.5179');
    expect(formatQuantity(0.5179, 'A/A')).toBe('0.5179');
    // The form is chosen on the rounded number.
    expect(formatQuantity(999999.7)).toBe('1e6');
    expect(formatQuantity(-999999.7)).toBe('−1e6');
    expect(formatQuantity(0.00099996)).toBe('0.001');
    expect(plainNumber(0.5179, 0)).toBe('0.5');
    // A negative reads with the true minus, and reads back through parseSI.
    expect(formatQuantity(-38.96e-6, 'A')).toBe('−38.96\u00a0µA');
    expect(parseSI('−38.96 µA', 'A')).toBeCloseTo(-38.96e-6, 12);
    expect(parseSI(formatQuantity(-0.04), undefined)).toBe(-0.04);
    // With trailing, every significant figure is written, so siblings read alike.
    expect(formatQuantity(0.517, undefined, 4, true)).toBe('0.5170');
    expect(formatQuantity(0.37, 'V', 4, true)).toBe('370.0\u00a0mV');
    expect(formatQuantity(-2e-9, undefined, 3, true)).toBe('−2.00e-9');
    expect(plainNumber(12345.6, 4, true)).toBe('12350');
    expect(formatQuantity(370, 'A', 2, true)).toBe('370\u00a0A');
    expect(formatTick(17.5, 4, true)).toBe('17.50');
  });

  it('reads back every formatQuantity output in its unit', () => {
    const units = ['V', 'A', 'Hz', 'S', 'm', 'F', 'ohm', 'V/sqrt(Hz)', 'mV·µm', '1', '1/V'];
    const xs = [0, 1, -1, 0.75, 3.168e6, 150e-6, 180e-9, 5, 2.5e-15, 1.234e12, -42e-3, 7e15, 3e-18];
    for (const unit of units)
      for (const x of xs) {
        const shown = formatQuantity(x, unit);
        const back = parseSI(shown, unit);
        // formatQuantity rounds to four significant figures
        if (x === 0) expect(back).toBe(0);
        else expect(Math.abs(back / x - 1)).toBeLessThan(1e-3);
      }
  });

  it('leaves parseEng with its SPICE meaning', () => {
    close(parseEng('8M'), 8e-3); // parseEng: M is milli
    close(parseSI('8M'), 8e6); // parseSI: M is mega
  });
});

describe('formatPlainTicks', () => {
  it('writes a pure-number axis as plain numbers, never with a prefix', () => {
    expect(formatPlainTicks([0.05, 0.1, 0.15])).toEqual(['0.05', '0.1', '0.15']);
    expect(formatPlainTicks([0, 250, 500, 750])).toEqual(['0', '250', '500', '750']);
    expect(formatPlainTicks([-0.5, 0, 0.5])).toEqual(['\u22120.5', '0', '0.5']);
  });
  it('writes every tick with an exponent where the largest needs one', () => {
    expect(formatPlainTicks([5e5, 1e6, 1.5e6])).toEqual(['5e5', '1e6', '1.5e6']);
    expect(formatPlainTicks([2e-4, 4e-4, 6e-4])).toEqual(['2e-4', '4e-4', '6e-4']);
  });
  it('chooses the form on the largest tick as written', () => {
    expect(formatPlainTicks([0, 5e5, 999999.7])).toEqual(['0', '5e5', '1e6']);
    expect(formatPlainTicks([0, 0.0009999999])).toEqual(['0', '0.001']);
    expect(formatPlainTicks([-1e6, 0, 1e6])).toEqual(['\u22121e6', '0', '1e6']);
  });
  it('reads a tick that is zero but for rounding as 0, and leaves a gap for a non-finite one', () => {
    expect(formatPlainTicks([-1e-17, 0.1, NaN])).toEqual(['0', '0.1', null]);
  });
});
