import { describe, it, expect } from 'vitest';
import { resultText, rowLabels, signedRatio } from './labels';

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

  it('has one decimal for the change at the next length', () => {
    expect(signedRatio(17.24, 1)).toBe('+17.2');
    expect(signedRatio(-0.051, 1)).toBe('\u22120.1');
    expect(signedRatio(-0.049, 1)).toBe('0.0');
  });
});

describe('resultText', () => {
  it('names the part of a quantity, and leaves a result of the sheet as it is written', () => {
    expect(['M3__gds', 'b1__M1__vgs', 'cgg_in', 'V(tail)'].map(resultText)).toEqual([
      'gds of M3',
      'VGS of b1.M1',
      'cgg_in',
      'V(tail)',
    ]);
  });
});

describe('rowLabels', () => {
  it('reads a block value apart from a sheet result of the same symbol', () => {
    const l = rowLabels(['cgg_in', 'in__cgg', 'I_q', 'tail__id', 'gm_pair']);
    expect(l.get('cgg_in')?.plain).toBe('Cgg,in');
    expect(l.get('in__cgg')?.plain).toBe('Cgg of in');
    expect(l.get('tail__id')?.plain).toBe('ID of tail');
    expect(l.get('I_q')?.plain).toBe('Iq');
  });

  it('gives no two rows the same name, and never a scripting name', () => {
    const names = ['gm_in', 'gm__in', 'in__gm', 'a__b__vgs', 'vgs_b', 'x', 'X', 'y_1', 'y__1'];
    const l = rowLabels(names);
    const plain = names.map((n) => l.get(n)?.plain ?? '');
    expect(new Set(plain).size).toBe(names.length);
    expect(l.get('a__b__vgs')?.plain).toBe('VGS of a.b');
    for (const p of plain) expect(p).not.toMatch(/__/);
  });

  it('reads a requirement by its words, and keeps names apart from the words', () => {
    const words = (n: string) =>
      n === 'gain-spec' || n === 'g2' || n === 'in.gain' ? 'gain' : undefined;
    const l = rowLabels(['gain-spec', 'g2', 'Av', 'x<y'], words);
    expect(l.get('Av')?.plain).toBe('Av');
    // Both read 'gain': the role in words, then a number, never the scripting name.
    expect(l.get('gain-spec')?.plain).toBe('gain (result) 1');
    expect(l.get('g2')?.plain).toBe('gain (result) 2');
    const r = rowLabels(['gain-spec', 'in.gain'], words, (n) =>
      n.includes('.') ? 'check of a block' : 'requirement',
    );
    expect(r.get('gain-spec')?.plain).toBe('gain (requirement)');
    expect(r.get('in.gain')?.plain).toBe('gain (check of a block)');
    expect(l.get('x<y')?.html).toBe('x&lt;y');
  });
});
