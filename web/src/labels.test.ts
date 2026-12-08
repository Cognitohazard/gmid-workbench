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

  it('does not round a value that is not zero at two decimals', () => {
    expect(signedRatio(0.005)).toBe('+0.005');
    expect(signedRatio(-0.0412)).toBe('-0.0412');
    expect(signedRatio(1.2)).toBe('+1.2');
    expect(signedRatio(-1.234567)).toBe('-1.23');
    expect(signedRatio(0.94)).toBe('+0.94');
  });
});
