// The scale of a result: decibels, degrees, radians, or none of them.

import { describe, expect, it } from 'vitest';
import { rescaled, scaleOf, type Scale } from './scale';

const NAMES = new Map<string, Scale>([
  ['A', 'dB'],
  ['phi', 'deg'],
  ['x', 'plain'],
  ['M1__gm', 'plain'],
  ['constructor', 'plain'],
]);
const of = (expr: string): Scale | undefined => scaleOf(expr, (name) => NAMES.get(name));

describe('the scale of an expression', () => {
  it.each<[Scale | undefined, string[]]>([
    ['dB', ['dB(x)', '20*log10(M1.gm*x)', 'log10(x)*20', '-20*log10(x) + 3', '10*log10(x)']],
    ['dB', ['A', 'A - 3', '-A', 'A - dB(new)', '2*A', 'A/2', 'min(A, dB(x))', 'x > 1 ? A : 20']],
    ['deg', ['deg(atan(x))', '180 - deg(x)', '180 - (phi + deg(x))']],
    ['rad', ['atan(x)', 'pi/2 - atan(x) - atan(new)']],
    [
      'plain',
      ['2', 'x', 'M1.gm*x', '10^(A/20)', 'log10(x)', '3*log10(x)', 'A > 3', 'V(out)', 'C(out)'],
    ],
    ['plain', ['x + pi', 'sqrt(A)', 'not x', 'constructor(x)', 'constructor*2', 'x^2']],
    // Nothing defines `new` yet, or the scale is not known.
    [undefined, ['new', '2*new', 'x + new', 'new*x', 'max(new, x)', 'atan(x)*180/pi', 'A*x']],
    [undefined, ['A + phi', 'dB(x', '']],
  ])('is %s', (scale, expressions) => {
    expect(expressions.map((expr) => [expr, of(expr)])).toEqual(
      expressions.map((expr) => [expr, scale]),
    );
  });
});

it('gives a number on another scale, only for units that differ by it', () => {
  expect(rescaled(40, 'dB', 'V/V')).toBe(100);
  expect(rescaled(100, 'A/A', 'dB')).toBe(40);
  expect(rescaled(180, 'deg', 'rad')).toBeCloseTo(Math.PI, 12);
  expect(rescaled(1, 'rad', 'deg')).toBeCloseTo(57.29578, 5);
  for (const x of [45, 0.1, -3, 60, 177.8]) {
    expect(rescaled(rescaled(x, 'dB', '1')!, '1', 'dB')).toBeCloseTo(x, 12);
    expect(rescaled(rescaled(x, 'deg', 'rad')!, 'rad', 'deg')).toBeCloseTo(x, 12);
  }
  for (const [from, to] of [
    ['dB', 'V'],
    ['dB', 'deg'],
    ['rad', '1'],
    ['V', 'V'],
  ])
    expect(rescaled(1, from, to)).toBeUndefined();
  expect(rescaled(0, '1', 'dB')).toBe(-Infinity);
});
