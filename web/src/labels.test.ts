import { describe, it, expect } from 'vitest';
import { signedRatio } from './labels';

describe('signedRatio', () => {
  it('reads float noise around zero as 0.00, with no sign', () => {
    // Two cells the decisions table showed where the change is nothing.
    expect(signedRatio(-6.5e-8)).toBe('0.00');
    expect(signedRatio(9.16e-15)).toBe('0.00');
    expect(signedRatio(0)).toBe('0.00');
    expect(signedRatio(-0)).toBe('0.00');
    expect(signedRatio(0.0049)).toBe('0.00');
    expect(signedRatio(-0.0049)).toBe('0.00');
  });

  it('reads two decimals with the sign, and the true minus for a negative value', () => {
    expect(signedRatio(1)).toBe('+1.00');
    expect(signedRatio(-1.2)).toBe('\u22121.20');
    expect(signedRatio(0.0412)).toBe('+0.04');
    expect(signedRatio(-0.006)).toBe('\u22120.01');
    expect(signedRatio(12.345)).toBe('+12.35');
    expect(signedRatio(-1.234567)).not.toContain('-'); // never the ASCII hyphen-minus
  });

  it('leaves a value that is not a number as it is', () => {
    expect(signedRatio(NaN)).toBe('NaN');
  });
});
