// What a designer types: a number with its unit, an expression, a requirement and an equation.

import { describe, expect, it } from 'vitest';
import {
  componentField,
  freeName,
  limitField,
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

  it.each(['180 - deg(atan(2))', '10 - 3', '2 - V', '3 V + V', '2 dB(3)', '4 - s*4'])(
    'takes %s as an expression, and not as its first number with a unit',
    (expression) => {
      for (const unit of [undefined, 'V', 'deg', 's'])
        expect(readTyped(expression, { unit })).toEqual({ expression });
    },
  );

  it.each([
    ['0.1 1/V', 0.1, '1/V'],
    ['2 nV/√Hz', 2e-9, 'V/sqrt(Hz)'],
    ['3 m^-1', 3, 'm^-1'],
    ['10 fF/µm', 1e-8, 'F/m'],
  ])('reads the unit of %s', (text, value, unit) => {
    expect(readTyped(text)).toEqual({ value, units: { unit } });
  });

  it.each([
    ['45 dB', { unit: '1' }, { value: 177.827941003892, units: { unit: '1', displayUnit: 'dB' } }],
    ['100 V/V', { unit: 'dB' }, { value: 40 }],
    ['50 %', { unit: 'V/V' }, { value: 0.5 }],
    ['10 %', { unit: 'dB' }, { value: -20 }],
    ['1 rad', { unit: 'deg' }, { value: 57.2957795130823 }],
    ['180°', { unit: 'rad' }, { value: 3.14159265358979 }],
    ['6 rad/s', { unit: 'rad/s' }, { value: 6 }],
  ])('converts %s to the scale of the field', (text, field, typed) => {
    expect(readTyped(text, field)).toEqual(typed);
  });

  it.each([
    ['0 V/V', 'dB', '0 V/V is not a number in dB.'],
    ['3 dB', 'deg', '3 dB is not a number in °.'],
    ['60 deg', '1', '60 deg is not a number without a unit.'],
    ['5 V', '1', '5 V is not a number without a unit.'],
    ['6 rad/s', 'Hz', '6 rad/s is not a number in Hz.'],
    ['6 Hz', 'rad/s', '6 Hz is not a number in rad/s.'],
    ['10 KΩ', 'ohm', '10 KΩ is not a number in Ω.'],
    ['10K', 'ohm', '10K is not a number in Ω.'],
  ])('refuses %s in a field in %s', (text, unit, reason) => {
    expect(readTyped(text, { unit })).toEqual({ refused: reason });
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
    ['gain => 40', 'gain', '>=', '40'],
    ['40 =< gain', 'gain', '>=', '40'],
    ['gain', 'gain', '>=', undefined],
    ['gain >=', 'gain', '>=', undefined],
    ['min(a >= b, 2)*x <= y', 'min(a >= b, 2)*x', '<=', 'y'],
    ['PM == 60', 'PM', '==', '60'],
    ['Av = 40 dB', 'Av', '==', '40 dB'],
    ['40 dB = Av', 'Av', '==', '40 dB'],
  ])('reads the requirement %s', (line, lhs, op, limit) => {
    expect(readRequirement(line)).toEqual({ lhs, op, ...(limit ? { limit } : {}) });
  });

  it.each([
    ['V(cas) = 1.13 V ± 1 %', { limit: '1.13 V', tolPct: 1 }],
    ['V(cas) == 1.13 V +- 0.5%', { limit: '1.13 V', tolPct: 0.5 }],
    ['V(cas)=1.13 V+/-2', { limit: '1.13 V', tolPct: 2 }],
    ['VDD/2 ± .5 % = V(cas)', { lhs: 'VDD/2', limit: 'V(cas)', tolPct: 0.5 }],
    ['1.13 V ± 1 % = V(cas)', { limit: '1.13 V', tolPct: 1 }],
    ['V(cas) = ± 1 %', { tolPct: 1 }],
  ])('reads the tolerance of %s', (line, said) => {
    expect(readRequirement(line)).toEqual({ lhs: 'V(cas)', op: '==', ...said });
  });

  it.each([
    [
      'V(cas) = 1.13 V ± 10 mV',
      '± takes a percentage. Write one line with ≥ and one with ≤ for a range in V.',
    ],
    [
      'Av = 40 dB ± 0.5 dB',
      '± takes a percentage. Write one line with ≥ and one with ≤ for a range in dB.',
    ],
    ['Av = 40 ±', '± takes a percentage, such as 1 %.'],
    ['Av = 40 ± -1 %', '± takes a percentage, such as 1 %.'],
    ['Av = 40 ± x', '± takes a percentage, such as 1 %.'],
    ['Av >= 40 ± 1 %', 'Only = takes ±. Write one line with ≥ and one with ≤ for a range.'],
  ])('refuses the tolerance of %s', (line, refused) => {
    expect(readRequirement(line)).toEqual({ refused });
  });

  it('keeps a sum with a minus sign an expression', () => {
    expect(readRequirement('T0 == a +-b')).toEqual({ lhs: 'T0', op: '==', limit: 'a +-b' });
    expect(readRequirement('T0 >= a + -2')).toEqual({ lhs: 'T0', op: '>=', limit: 'a + -2' });
  });

  it.each(['', '>= 4', '3 >= 2', '3 = 2', 'a != 3', '1 < a < 2'])(
    'refuses the requirement "%s"',
    (line) => expect(readRequirement(line)).toHaveProperty('refused'),
  );

  it('reads an equation', () => {
    expect(readEquation(' T0 = beta*A_ea ')).toEqual({ name: 'T0', expr: 'beta*A_ea' });
    expect(readEquation('ok = a >= b')).toEqual({ name: 'ok', expr: 'a >= b' });
    for (const line of ['', 'T0', 'T0 =', '= 5', 'T0 >= 5', 'a => 5', 'a == b'])
      expect(readEquation(line)).toHaveProperty('refused');
  });
});
