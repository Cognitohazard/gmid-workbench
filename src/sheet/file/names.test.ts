// The names in the expressions of a sheet file, from the file to the calculation and back.

import { describe, expect, it } from 'vitest';
import { nodeOfVoltage, readsNodeVoltage, withDots, withJoinedNames } from './names';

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
});
