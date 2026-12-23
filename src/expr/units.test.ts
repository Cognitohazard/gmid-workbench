// The unit of an expression, from the units of what it reads.

import { describe, expect, it } from 'vitest';
import { CONSTANTS, CONSTANT_UNITS } from '../constants';
import { DERIVED_QUANTITIES, namespaceUnit } from '../namespace';
import '../device';
import { parse } from './index';
import { compareUnits, quantityUnit, readUnit, statedUnit, unitSpelling } from './units';

const UNITS: Record<string, string> = {
  gm: 'S',
  gds: 'S',
  Rout: 'ohm',
  CL: 'F',
  I: 'A',
  V: 'V',
  dV: 'mV',
  W: 'm',
  cpw: 'F/um',
  f: 'Hz',
  vn2: 'V^2/Hz',
};
/** What an expression reads, where `x` and `y` are names that state no unit. */
const read = (expr: string) =>
  readUnit(parse(expr), (n) =>
    n in UNITS ? statedUnit(n, UNITS[n]) : /^[xy]$/.test(n) ? statedUnit(n, undefined) : undefined,
  );
const unit = (expr: string): string | undefined => {
  const u = read(expr).unit;
  return u && unitSpelling(u);
};
/** How the unit of `expr` compares with `as`. */
const against = (expr: string, as: string) => {
  const r = read(expr);
  return r.unit ? compareUnits(r.unit, statedUnit('it', as)) : 'unknown';
};

describe('the unit of an expression', () => {
  it.each([
    ['gm*Rout', '1'],
    ['1/(gds+gm)', 'ohm'],
    ['gm/(2*pi*CL)', 'Hz'],
    ['I/CL', 'V/s'],
    ['sqrt(vn2)', 'V/sqrt(Hz)'],
    ['sqrt(4*k*T*2/3/gm)', 'V/sqrt(Hz)'],
    ['k*T/q', 'V'],
    ['par(Rout, 1/gm)', 'ohm'],
    ['Rout || (1/gm)', 'ohm'],
    ['dB(gm*Rout)', '1'],
    ['deg(atan(gm/gds))', '1'],
    ['max(V, 0.05)', 'V'],
    ['noise_rms(vn2, f, f, f, gm*Rout)', 'V'],
    ['20*log10(gm*Rout)', '1'],
    ['atan(gm/gds)*180/pi', '1'],
    ['V > 0 ? I : 2*I', 'A'],
  ])('%s is in %s', (expr, expected) => {
    expect(read(expr).clash).toBeUndefined();
    expect(unit(expr)).toBe(expected);
  });

  it.each([
    ['V + I', 'add', 'V', 'A'],
    ['gm - Rout', 'subtract', 'S', 'ohm'],
    ['par(Rout, gm)', 'parallel', 'ohm', 'S'],
    ['min(V, dV)', 'compare', 'V', 'mV'],
    ['exp(V)', 'pass', 'V', '1'],
    ['dB(V)', 'pass', 'V', '1'],
    ['V > 0 ? I : V', 'choose', 'A', 'V'],
  ])('%s joins two units that differ', (expr, how, left, right) => {
    const { clash } = read(expr);
    expect(clash?.how).toBe(how);
    expect(unitSpelling(clash!.left)).toBe(left);
    expect(unitSpelling(clash!.right)).toBe(right);
  });

  it.each([
    ['CL || CL', 'The sign `||` is for resistances only, so write `CL + CL`.'],
    ['2*(gm || gds)', 'The sign `||` is for resistances only, so write `gm + gds`.'],
    ['CL || 2p', 'The sign `||` is for resistances only, so write `CL + 2p`.'],
    ['(cpw*W) || CL || CL', 'The sign `||` is for resistances only, so write `cpw * W + CL + CL`.'],
    ['Rout || gds', 'The sign `||` is for resistances only, and `gds` is not a resistance.'],
    ['Rout || I', 'The sign `||` is for resistances only, and `I` is not a resistance.'],
  ])('refuses %s, which puts no resistances in parallel', (expr, why) => {
    expect(read(expr).refused?.problem).toBe(why);
  });

  it.each(['Rout || (1/gm)', 'Rout || x', 'x || y', '10k || Rout', 'par(CL, CL)', 'n || Rout'])(
    'does not refuse %s',
    (expr) => {
      expect(read(expr).refused).toBeUndefined();
    },
  );

  it('takes two spellings of one unit as the same, and a prefix as a difference', () => {
    expect(against('gm', '1/ohm')).toBe('same');
    expect(against('gm', 'A/V')).toBe('same');
    expect(against('gm*Rout', 'V/V')).toBe('same');
    expect(against('gm*Rout', 'dB')).toBe('same');
    expect(against('V', 'mV')).toBe('differ');
  });

  it('gives a typed number the unit of what it is added to or compared with', () => {
    expect(read('V - 0.05').clash).toBeUndefined();
    expect(unit('V - 0.05')).toBe('V');
    expect(against('0.05', 'V')).toBe('same');
  });

  it('reads a typed power of ten as the conversion of a prefix', () => {
    expect(against('V*1e3', 'mV')).toBe('same');
    expect(against('I/1e-6', 'uA')).toBe('same');
    expect(against('CL + cpw*W/1e-6', 'F')).toBe('same');
    expect(read('CL + cpw*W/1e-6').open).toEqual([]);
    expect(against('V*1e3', 'uV')).toEqual(['1e3']);
  });

  it('reads a noise density at 1 Hz also as its product with that 1 Hz', () => {
    const noise = (expr: string, as: string) => {
      const r = readUnit(parse(expr), (n) =>
        n === 'f' ? statedUnit(n, 'Hz') : quantityUnit(n, n),
      );
      return r.clash ? 'clash' : compareUnits(r.unit!, statedUnit('it', as));
    };
    expect(noise('svfl/svth', 'Hz')).toBe('same');
    expect(noise('svfl/f + svth', 'V^2/Hz')).toBe('same');
    expect(noise('vnfl/sqrt(f)', 'V/sqrt(Hz)')).toBe('same');
    expect(noise('vnfl', 'V/sqrt(Hz)')).toBe('same');
    // The corner of a noise that falls as 1/f^ef is 1 Hz times a power of the ratio.
    expect(noise('(svfl/svth)^(1/gm)', 'Hz')).toBe('same');
    expect(noise('(svfl/svth)^(1/0.84)', 'Hz')).toBe('same');
    expect(noise('(vnfl/vnth)^(2/gm)', 'Hz')).toBe('same');
    expect(noise('sqrt(svfl/svth)^2', 'Hz')).toBe('same');
    expect(noise('(svfl/svth)^(1/gm)', 'V')).toBe('differ');
    expect(noise('(svth/svfl*svfl/svth)^(1/gm)', 'Hz')).toBe('differ');
    expect(noise('svfl/svth', 'V')).toBe('differ');
    expect(noise('svth/f + svth', 'V^2/Hz')).toBe('clash');
  });

  it('leaves a difference open beside a value with no unit, and names the value', () => {
    expect(against('gm*x', 'Hz')).toEqual(['x']);
    expect(against('4*k*300/gm', 'V^2/Hz')).toEqual(['300']);
    expect(read('gm + x*Rout').open).toEqual(['x']);
    // Where the units agree without it, nothing is left open.
    expect(against('gm*x', 'S')).toBe('same');
    expect(against('x', 'widgets')).toBe('same');
  });

  it('says nothing of a name that is not known', () => {
    expect(unit('gm*nothing')).toBeUndefined();
    expect(read('V + nothing').clash).toBeUndefined();
  });
});

describe('the units that the library states', () => {
  it('has a unit for each constant that is not a plain number', () => {
    expect(Object.keys(CONSTANTS).filter((c) => !(c in CONSTANT_UNITS))).toEqual(['pi']);
  });

  // The definition and each lesser form of it that a table without a column falls back to.
  const forms = DERIVED_QUANTITIES.flatMap((d) =>
    [d.expr, ...(d.fallbacks ?? []).map((f) => f.expr)].map((expr) => [d.key, expr, d.unit]),
  );
  it.each(forms)('%s = %s is in %s', (_key, expr, stated) => {
    const r = readUnit(parse(expr), (n) => {
      return namespaceUnit(n) === undefined ? undefined : quantityUnit(n, n);
    });
    expect(r.clash).toBeUndefined();
    expect(r.open).toEqual([]);
    expect(r.unit && compareUnits(r.unit, statedUnit('it', stated))).toBe('same');
  });
});
