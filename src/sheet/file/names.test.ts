// The names in the expressions of a sheet file, from the file to the calculation and back.

import { describe, expect, it } from 'vitest';
import { nodeOfVoltage, readsNodeVoltage, withDots, withJoinedNames, withReads } from './names';

describe('the names in an expression', () => {
  it.each([
    ['M1.gm/(M1.gds + ld.gds)', 'M1__gm/(M1__gds + ld__gds)'],
    ['2*bias.ref.W', '2*bias__ref__W'],
    ['1.5*a + .5*b_1 + 2.e-3*x', '1.5*a + .5*b_1 + 2.e-3*x'],
    ['sqrt( M1.id )', 'sqrt( M1__id )'],
  ])('writes %s as %s and back', (file, calculation) => {
    expect(withJoinedNames(file)).toBe(calculation);
    expect(withDots(calculation)).toBe(file);
  });

  it('finds the voltage of a node, with or without spaces', () => {
    for (const text of ['V(out)', ' V( out ) ', 'V (out)']) expect(nodeOfVoltage(text)).toBe('out');
    for (const text of ['V(a) - V(b)', 'V(out)/2', '2*V(out)', 'V()', 'out', 'xV(out)'])
      expect(nodeOfVoltage(text)).toBeUndefined();
    expect(readsNodeVoltage('1 + V( a )')).toBe(true);
    expect(readsNodeVoltage('M1.V(a) + xV(a) + V')).toBe(false);
  });

  it.each([
    ['M1.gm*(M1.ro || R1)', '<part M1.gm>.gm*(<part M1.ro>.ro || <value R1>)'],
    ['2*bias.ref.W', '2*<part bias.ref.W>.ref.W'],
    ['V( in ) - V(out)/V', 'V( <node in> ) - V(<node out>)/<value V>'],
    ['sqrt(x)+dB (y) + max(a,b)', 'sqrt(<value x>)+dB (<value y>) + max(<value a>,<value b>)'],
    ['1e3*e3 + 2.5meg*k + 5µ', '1e3*<value e3> + 2.5meg*<value k> + 5µ'],
    ['a >= b and not c', '<value a> >= <value b> <value and> <value not> <value c>'],
    ['(in + ', '(<value in> + '],
  ])('finds what each name in %s stands for', (expr, marked) => {
    expect(withReads(expr, (name, of, quantity) => `<${of} ${name}${quantity}>`)).toBe(marked);
    expect(withReads(expr, (name) => name)).toBe(expr);
  });
});
