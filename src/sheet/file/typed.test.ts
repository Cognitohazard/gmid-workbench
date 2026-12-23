// What a designer types: a number with its unit, an expression, a requirement and an equation.

import { describe, expect, it } from 'vitest';
import {
  componentField,
  freeName,
  inDecibels,
  limitField,
  namedValue,
  nodeField,
  quantityField,
  readEquation,
  readRequirement,
  readTyped,
} from './typed';

describe('the name of a typed number', () => {
  it('follows from the field', () => {
    expect(quantityField('M1', 'gm_id')).toMatchObject({ name: 'gm_id_M1', owner: 'choice' });
    expect(nodeField('out')).toEqual({ name: 'V_out', owner: 'spec', unit: 'V' });
    expect(componentField({ name: 'C1', kind: 'C' })).toEqual({
      name: 'C1',
      owner: 'choice',
      unit: 'F',
    });
    expect(componentField({ name: 'I1', kind: 'I', testbench: true }).owner).toBe('spec');
    expect(
      [
        limitField('T0', '>='),
        limitField('V(out)', '<='),
        limitField('M1.vov', '=='),
        limitField('a*b', '>='),
      ].map((field) => field.name),
    ).toEqual(['T0_min', 'V_out_max', 'M1_vov_equal', 'limit_min']);
  });

  it('is another one where it is taken, or where it is a constant', () => {
    expect(freeName('L_M1', new Set())).toBe('L_M1');
    expect(freeName('L_M1', new Set(['L_M1', 'L_M1_2']))).toBe('L_M1_3');
    expect(freeName('pi', new Set())).toBe('pi_2');
  });

  it('is that of a value, which is open without a number', () => {
    const field = quantityField('M1', 'L');
    expect(namedValue(field, 1e-6, new Set(['L_M1']))).toEqual({
      name: 'L_M1_2',
      owner: 'choice',
      value: 1e-6,
      unit: 'm',
    });
    expect(namedValue(field, undefined, new Set())).toEqual({
      name: 'L_M1',
      owner: 'choice',
      unit: 'm',
    });
  });
});

describe('the text of a field', () => {
  const V = { unit: 'V' };
  const m = { unit: 'm' };

  it.each([
    ['0.5 µm', m, 5e-7],
    ['0.5u', m, 5e-7],
    ['150n', m, 1.5e-7],
    ['0.5', m, 0.5],
    ['−20 mV', V, -0.02],
    ['10 kΩ', { unit: 'ohm' }, 1e4],
    ['12 S/A', { unit: '1/V' }, 12],
    ['8M', { unit: 'Hz' }, 8e6],
    ['5', { unit: 'V/s', displayUnit: 'V/µs' }, 5e6],
    ['1 µm^2', { unit: 'm^2' }, 1e-12],
    ['4 µm²', { unit: 'm^2' }, 4e-12],
    ['60 deg', { unit: 'deg' }, 60],
  ])('reads %s', (text, field, value) => {
    expect(readTyped(text, field)).toEqual({ value });
  });

  it('takes the unit of the text where the field has none', () => {
    expect(readTyped('200 mV')).toEqual({ value: 0.2, units: { unit: 'V' } });
    expect(readTyped('10 pF')).toEqual({ value: 1e-11, units: { unit: 'F' } });
    expect(readTyped('45 dB')).toEqual({
      value: expect.closeTo(177.828, 3) as number,
      units: { unit: 'V/V', displayUnit: 'dB' },
    });
    expect(readTyped('45 dB', { unit: 'dB' })).toEqual({ value: 45 });
  });

  it.each(['L_M0', '2*M1.W', 'V(out)/2', '3*(', 'M1.gm*', 'sqrt(2)'])('keeps %s', (expression) => {
    expect(readTyped(`  ${expression} `, m)).toEqual({ expression });
  });

  it('refuses a number with another unit, and names those of the field', () => {
    expect(readTyped('5 V', m)).toEqual({ refused: '5 V is not a number in m.' });
    expect(readTyped('3 dB', V)).toEqual({ refused: '3 dB is not a number in V.' });
    expect(readTyped('3 A', { unit: 'V/s', displayUnit: 'V/µs' })).toEqual({
      refused: '3 A is not a number in V/µs or V/s.',
    });
    expect(readTyped('12 volts')).toEqual({ refused: '12 volts is not a number.' });
  });
});

describe('a line', () => {
  it.each([
    ['T0 >= 45 dB', 'T0', '>=', '45 dB'],
    ['45 dB <= T0', 'T0', '>=', '45 dB'],
    ['1 mA > M1.id', 'M1.id', '<=', '1 mA'],
    ['gain ≥ 40', 'gain', '>=', '40'],
    ['gain', 'gain', '>=', undefined],
    ['gain >=', 'gain', '>=', undefined],
    ['min(a >= b, 2)*x <= y', 'min(a >= b, 2)*x', '<=', 'y'],
    ['PM == 60', 'PM', '==', '60'],
  ])('reads the requirement %s', (line, lhs, op, limit) => {
    expect(readRequirement(line)).toEqual({ lhs, op, ...(limit ? { limit } : {}) });
  });

  it.each(['', '>= 4', '3 >= 2', 'a = 3', 'a != 3', '1 < a < 2'])(
    'refuses the requirement "%s"',
    (line) => expect(readRequirement(line)).toHaveProperty('refused'),
  );

  it('reads an equation', () => {
    expect(readEquation(' T0 = beta*A_ea ')).toEqual({ name: 'T0', expr: 'beta*A_ea' });
    expect(readEquation('ok = a >= b')).toEqual({ name: 'ok', expr: 'a >= b' });
    for (const line of ['', 'T0', 'T0 =', '= 5', 'T0 >= 5', 'a == b'])
      expect(readEquation(line)).toHaveProperty('refused');
  });

  it('finds an expression whose result is in decibels', () => {
    for (const expr of ['20*log10(M1.gm*R1)', 'log10(a)*20', '-20*log10(a) + 3', 'dB(a) - dB(b)'])
      expect(inDecibels(expr)).toBe(true);
    for (const expr of ['a', '10*log10(a)', '10^(20*log10(a)/20)', '20*log10(', 'a + b'])
      expect(inDecibels(expr)).toBe(false);
  });
});
