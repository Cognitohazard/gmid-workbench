import { describe, expect, it } from 'vitest';
import { namespaceUnit } from '../namespace';
import { completionsAt, meantName, mistakeIn } from './typing';

const NAMES = [
  'gm',
  'gmb',
  'gds',
  'ro',
  'id',
  'gm_id',
  'cgg',
  'cgs',
  'cgd',
  'w',
  'x',
  'pi',
  'T',
  'k',
  'M1.gm',
];

describe('the names that complete the word at the cursor', () => {
  const at = (line: string, cursor = line.length): readonly string[] | undefined =>
    completionsAt(line, cursor, NAMES)?.names;

  it('start as the word does, from its second letter', () => {
    expect(at('g')).toBeUndefined();
    expect(at('gm')).toEqual(['gm', 'gmb', 'gm_id']);
    expect(at('2*CG')).toEqual(['cgg', 'cgs', 'cgd']);
    expect(at('zz')).toBeUndefined();
  });

  it('come after a dot at once', () => {
    expect(completionsAt('2*M1.', 5, ['M1.gm', 'M1.ro', 'M2.gm'])).toEqual({
      span: { from: 2, to: 5 },
      names: ['M1.gm', 'M1.ro'],
    });
  });

  it('put first the name that is typed in full, and last the one that has a `_` more', () => {
    expect(completionsAt('gmb', 3, ['gmb_gm', 'gm_b', 'gmb'])?.names).toEqual([
      'gmb',
      'gmb_gm',
      'gm_b',
    ]);
  });

  it('replace the whole word, also from a cursor inside it', () => {
    expect(completionsAt('cgx/gm', 2, NAMES)).toEqual({
      span: { from: 0, to: 3 },
      names: ['cgg', 'cgs', 'cgd'],
    });
  });

  it('are nodes after V(, and a node is found by its own name', () => {
    const nodes = ['V(VOUT)', 'V(VFB)', 'V(net1)', 'VOS'];
    const line = '2*V(VO)-1';
    expect(completionsAt(line, 6, nodes)).toEqual({ span: { from: 2, to: 7 }, names: ['V(VOUT)'] });
    expect(completionsAt('V(', 2, nodes)?.names).toEqual(['V(VOUT)', 'V(VFB)', 'V(net1)']);
    expect(completionsAt('V(VFB)', 6, nodes)?.names).toEqual(['V(VFB)']);
    expect(completionsAt('vo', 2, nodes)?.names).toEqual(['V(VOUT)', 'VOS']);
  });

  it('are capacitances alone after C(, and both reads of a node after its own name', () => {
    const nodes = ['V(VOUT)', 'V(net1)', 'C(VOUT)', 'C(net1)', 'CL'];
    expect(completionsAt('gm/C(', 5, nodes)).toEqual({
      span: { from: 3, to: 5 },
      names: ['C(VOUT)', 'C(net1)'],
    });
    expect(completionsAt('V(n', 3, nodes)?.names).toEqual(['V(net1)']);
    expect(completionsAt('vo', 2, nodes)?.names).toEqual(['V(VOUT)', 'C(VOUT)']);
  });

  it('are not offered in a number or after a sign', () => {
    expect(at('10k')).toBeUndefined();
    expect(at('gm/')).toBeUndefined();
  });
});

describe('the name that a wrong one means', () => {
  it.each([
    ['gmid', 'gm_id'],
    ['M1_gm', 'M1.gm'],
    ['GDS', 'gds'],
    ['gmm', 'gm'],
    ['gdss', 'gds'],
    ['gsd', 'gds'],
  ])('is, for %s, %s', (wrong, meant) => {
    expect(meantName(wrong, NAMES)).toBe(meant);
  });

  it('is one of the same part after its dot', () => {
    const names = ['M1.gm', 'M1.gmb', 'M1.ro', 'M2.gm'];
    expect(meantName('M1.gmm', names)).toBe('M1.gm');
    expect(meantName('M1.gx', names)).toBeUndefined();
    expect(meantName('MM1.gm', names)).toBe('M1.gm');
  });

  it('is not guessed where several names are as near, or none is', () => {
    expect(meantName('cgx', NAMES)).toBeUndefined();
    expect(meantName('gx', NAMES)).toBeUndefined();
    expect(meantName('gain', NAMES)).toBeUndefined();
  });
});

describe('the first mistake of a line', () => {
  /** The mistake as its kind, the parts that it marks and the lines that correct it. */
  const read = (
    line: string,
    unitOf = namespaceUnit,
  ): [string, string[], ...string[]] | undefined => {
    const m = mistakeIn(line, NAMES, unitOf);
    return m && [m.kind, m.at.map((s) => line.slice(s.from, s.to)), ...m.fixes.map((f) => f.line)];
  };

  it.each([
    'gm/(2*pi*cgg)',
    'gm*(ro || 10k)',
    'gm*(ro || (1/gds))',
    'M1.gm*ro',
    'sqrt(2*id)',
    '1e-3*gm',
    '10M',
    'gm > 1 and not id > 2 ? 1 : 0',
    '−gm',
  ])('is none in %s', (line) => {
    expect(read(line)).toBeUndefined();
  });

  it.each([
    ['2gm', ['2g'], '2*gm'],
    ['2 gm', [' '], '2*gm'],
    ['2 pi cgg', [' ', ' '], '2*pi*cgg'],
    ['gm(ro)', ['m('], 'gm*(ro)'],
    ['(gm)(ro)', [')('], '(gm)*(ro)'],
    // W is a watt after a number only where no quantity has that name.
    ['2 w', [' '], '2*w'],
    ['2T', ['2T'], '2*T'],
  ])('is a missing * in %s', (line, marked, fixed) => {
    expect(read(line)).toEqual(['missing-times', marked, fixed]);
  });

  it.each([
    ['2,5', 'decimal-comma', ['2,5'], '2.5'],
    ['1,5*gm + 0,25 V', 'decimal-comma', ['1,5', '0,25 V'], '1.5*gm + 0.25 V'],
    // One value alone goes into the brackets, so the comma belongs to it.
    ['sqrt(2,5)*gm', 'decimal-comma', ['2,5'], 'sqrt(2.5)*gm'],
    // This can be a thousand too, so only the designer knows the number.
    ['1,000*gm', 'decimal-comma', ['1,000']],
    ['gm**2 + ro**2', 'power', ['**', '**'], 'gm^2 + ro^2'],
    ['3 % 2', 'sign', ['%']],
    ['gm*5 %', 'sign', ['%']],
    ['gm = ro', 'sign', ['=']],
    ['gm => ro', 'sign', ['=>']],
    ['gm === ro', 'sign', ['===']],
    ['gm << 2', 'sign', ['<<']],
    ['gm & ro', 'sign', ['&']],
    ['gm, ro', 'sign', [',']],
    ['abs(gm, ro)', 'sign', [',']],
    ['[gm]', 'sign', ['[']],
    ['"gm"', 'sign', ['"']],
    ['2; gm', 'sign', [';']],
  ])('is a sign that is not calculated in %s', (line, ...found) => {
    expect(read(line)).toEqual(found);
  });

  it('is none for a comma between the values of a function', () => {
    for (const line of ['max(2,5)', 'min(gm, 2)', 'par(ro, ro, 10k)', 'max((gm), ro)'])
      expect(read(line)).toBeUndefined();
  });

  it('is a missing * between the constants of 4kT too', () => {
    const at = (line: string): unknown =>
      mistakeIn(line, ['gm', 'k', 'T'])?.fixes.map((f) => f.line);
    expect(at('4kT*gm')).toEqual(['4*k*T*gm']);
    expect(at('4 kT/gm')).toEqual(['4*k*T/gm']);
    expect(mistakeIn('4kT', ['gm', 'k', 'T', 'kT'])?.fixes[0].line).toBe('4*kT');
  });

  it('is a missing * also where the corrected line has another mistake', () => {
    expect(read('2log(x)')).toEqual(['missing-times', ['2l'], '2*log(x)']);
    expect(read('2 gm/(')).toEqual(['missing-times', [' ']]);
  });

  it.each([
    ['20*log(x) - log(gm)', 'log', ['log'], '20*log10(x) - log10(gm)', '20*ln(x) - ln(gm)'],
    ['10K*gm', 'kelvin', ['10K'], '10k*gm', '10*gm'],
    ['id*1.5 V', 'unit', ['1.5 V'], 'id*1.5'],
    ['id/10mA', 'unit', ['10mA'], 'id/10m'],
    ['4k*T*gm', 'prefix', ['4k'], '4e3*T*gm', '4*k*T*gm'],
    // After a division, the product stays one factor.
    ['id/4k*T', 'prefix', ['4k'], 'id/4e3*T', 'id/(4*k)*T'],
    ['gm>1&&id>2', 'and', ['&&'], 'gm>1 and id>2'],
    ['gm > 1 || id > 2', 'or', ['||'], 'gm > 1 or id > 2'],
    ['!(gm>1)', 'not', ['!'], 'not (gm>1)'],
  ])('is, in %s, the form %s, which the engine refuses', (line, ...found) => {
    expect(read(line)).toEqual(found);
  });

  it.each([
    ['gm*ro || ro', 'gm*(ro || ro)'],
    ['1/gm || ro', '(1/gm) || ro'],
    ['ro/2 || ro', '(ro/2) || ro'],
    ['gm*ro || 1/gds', 'gm*(ro || (1/gds))'],
    ['max(gm*ro || ro || 10k, 2)', 'max(gm*(ro || ro || 10k), 2)'],
    ['(1/gm || (ro + 1k))/2', '((1/gm) || (ro + 1k))/2'],
    // Both are resistances, so the designer chooses.
    ['ro + ro || 10k', 'ro + (ro || 10k)', '(ro + ro) || 10k'],
    ['gm*ro || ro*2', 'gm*(ro || ro)*2', 'gm*(ro || (ro*2))'],
    // No brackets put resistances in parallel.
    ['ro*gm || gds'],
    // Too many do.
    ['ro + ro || ro + ro'],
  ])('is, in %s, missing brackets for ||', (line, ...fixed) => {
    expect(read(line)).toEqual(['mixed', ['||'], ...fixed]);
  });

  it.each([
    ['1/(cgs || cgd)', 'capacitances', ['cgs || cgd'], '1/(cgs + cgd)'],
    ['gm||gds', 'conductances', ['gm||gds'], 'gm + gds'],
    ['ro || gm', 'not-resistance', ['ro || gm']],
  ])('is, in %s, || on %s', (line, ...found) => {
    expect(read(line)).toEqual(found);
  });

  it('is a prefix or an operator that is also a name, and not a constant', () => {
    const at = (line: string): unknown => {
      const m = mistakeIn(line, ['gm', 'n', 'k', 'not']);
      return m && [m.kind, m.word, ...m.fixes.map((f) => f.line)];
    };
    expect(at('2n*gm')).toEqual(['prefix', '2n', '2e-9*gm', '2*n*gm']);
    expect(at('gm/2n^2')).toEqual(['prefix', '2n', 'gm/2e-9^2', 'gm/(2*n)^2']);
    expect(at('not gm > 1')).toEqual(['operator-name', 'not']);
    expect(at('10k*gm')).toBeUndefined();
  });

  it('says nothing of a unit that is not known', () => {
    expect(mistakeIn('gm || gds', NAMES)).toBeUndefined();
  });

  it('is a name that nothing defines, at each of its places', () => {
    expect(read('gmm/(gmm + gds)')).toEqual(['unknown-name', ['gmm', 'gmm'], 'gm/(gm + gds)']);
    expect(read('gain*gm')).toEqual(['unknown-name', ['gain']]);
    expect(read('sqr(gm)')).toEqual(['unknown-name', ['sqr'], 'sqrt(gm)']);
  });

  it('is a function without its brackets', () => {
    expect(read('sqrt gm')).toEqual(['function-input', ['sqrt']]);
    expect(read('sqrt()*gm')).toEqual(['function-input', ['sqrt']]);
  });

  it('is a function with too few values', () => {
    const word = 'par() requires at least 2 arguments';
    expect(mistakeIn('2*par(ro)', NAMES)).toMatchObject({ kind: 'syntax', word, fixes: [] });
    expect(read('2*par(ro)')).toEqual(['syntax', ['par']]);
  });

  it('is where the parser stops', () => {
    expect(mistakeIn('gm/(', NAMES)).toMatchObject({ kind: 'syntax', at: [{ from: 3, to: 4 }] });
    expect(mistakeIn(')||(', NAMES)?.kind).toBe('syntax');
  });
});
