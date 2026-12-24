import { describe, expect, it } from 'vitest';
import { replaceMissing, typeEquation, typeRequirement, typeValue, type Change } from './change';
import { example } from './file.fixtures';
import type { FileSheet } from './form';
import { ldoSheet } from './fromnetlist.fixtures';
import { lineReader, type LineKind } from './reads';

const fileOf = (change: Change): FileSheet => {
  if ('refused' in change) throw new Error(change.refused);
  return change.file;
};
/** The LDO after some lines, typed one after the other. */
const typed = (...lines: string[]): FileSheet =>
  lines.reduce(
    (file, line) => fileOf((/[<>]/.test(line) ? typeRequirement : typeEquation)(file, line)),
    ldoSheet(),
  );
/** The lines as they stand: a name alone is one that nothing defines. */
function shown(file: FileSheet): string[] {
  const { missing } = lineReader(file);
  const at = (i: number): string[] => missing.filter((m) => m.index === i).map((m) => m.name);
  const equations = file.equations ?? [];
  return [...equations.flatMap((e, i) => [...at(i), `${e.name}=`]), ...at(equations.length)];
}
const mistake = (line: string, of: LineKind = 'equation', file = typed('C2 = 10 pF', 'n = 3')) => {
  const found = lineReader(file).mistakeIn(line, of);
  return (
    found && {
      kind: found.kind,
      word: found.word,
      at: found.at.map((s) => line.slice(s.from, s.to)),
      use: found.fixes.map((f) => f.use),
      lines: found.fixes.map((f) => f.line),
    }
  );
};

describe('the names that nothing defines', () => {
  it('stand under the line that reads them, and stay there while the others are filled in', () => {
    const top = ['T0 >= 45 dB', 'PM >= 45 deg', 'err <= 15 mV'];
    expect(shown(typed(...top))).toEqual(['T0', 'PM', 'err']);
    const first = [...top, 'T0 = beta*A_ea*A_pass'];
    expect(shown(typed(...first))).toEqual(['T0=', 'beta', 'A_ea', 'A_pass', 'PM', 'err']);
    const second = [...first, 'A_ea = 2*M1.gm*R_ea'];
    expect(shown(typed(...second))).toEqual([
      ...['T0=', 'beta', 'A_ea=', 'R_ea', 'A_pass', 'PM', 'err'],
    ]);
    expect(shown(typed(...second, 'err = V(VOUT) - 1.5', 'beta = R2/(R1 + R2)'))).toEqual([
      ...['T0=', 'beta=', 'A_ea=', 'R_ea', 'A_pass', 'PM', 'err='],
    ]);
  });

  it('leave a line that nothing reads at the end', () => {
    expect(shown(typed('a = 2*x', 'b = 3*y', 'x = 4*z', 'c = a*b'))).toEqual([
      ...['a=', 'x=', 'z', 'b=', 'y', 'c='],
    ]);
  });

  it('are none that the sheet has, and none that is a mistake', () => {
    expect(shown(typed('x = R1*M1.gm + V(VOUT) + pi*sqrt(T) + M1_gm + 10 pF'))).toEqual(['x=']);
    for (const name of ['five-transistor-ota', 'two-stage-ota'] as const)
      expect(lineReader(example(name)).missing).toEqual([]);
  });

  it('can stand beside a constant or a node of another case', () => {
    expect(shown(typed('x = Q*K*vout'))).toEqual(['x=', 'Q', 'K', 'vout']);
  });

  it('name what was probably meant, unless the first letter or a digit differs', () => {
    const near = (line: string): (string | undefined)[] =>
      lineReader(typed('R_out = M1.ro || R1', 'ro8 = M8.ro', line)).missing.map((m) => m.near);
    expect(near('x = Rotu*2')).toEqual(['R_out']);
    expect(near('x = p_out*2')).toEqual([undefined]);
    expect(near('x = ro5*2')).toEqual([undefined]);
    expect(near('x = VOUTT')).toEqual(['V(VOUT)']);
  });

  it('take another name everywhere at once', () => {
    const file = typed('Rotu >= 1 k', 'Rout = M1.ro', 'x = 2*Rotu', 'y = Rotu^2');
    const next = fileOf(replaceMissing(file, 'Rotu', 'Rout'));
    expect(next.equations?.map((e) => e.expr)).toEqual(['M1.ro', '2*Rout', 'Rout^2']);
    expect(next.checks?.[0].lhs).toBe('Rout');
    expect(lineReader(next).missing).toEqual([]);
    expect(replaceMissing(file, 'x', 'y')).toEqual({ refused: 'x is defined already.' });
  });
});

describe('the first mistake of a line', () => {
  it.each([
    ['A = 2*M1_gm*R_ea', 'unknown-name', 'M1_gm', ['A = 2*M1.gm*R_ea']],
    ['A = 2*r1', 'unknown-name', 'r1', ['A = 2*R1']],
    ['A = 2*VOUT', 'unknown-name', 'VOUT', ['A = 2*V(VOUT)']],
    ['A = V(VOUTT)', 'unknown-name', 'V(VOUTT)', ['A = V(VOUT)']],
    ['A = M1.gmm*R1', 'unknown-quantity', 'M1.gmm', ['A = M1.gm*R1']],
    ['A = M1.xyz*R1', 'unknown-quantity', 'M1.xyz', []],
    ['A = M1*R1', 'part', 'M1.ro', []],
    ['A = 2 pi R1', 'missing-times', '*', ['A = 2*pi*R1']],
    ['A = 2 V( VOUT )', 'missing-times', '*', ['A = 2*V( VOUT )']],
    ['A = C2 || M2.cgg', 'capacitances', 'C2 || M2.cgg', ['A = C2 + M2.cgg']],
    ['A = M1.gm*M5.ro || M8.ro', 'mixed', '||', ['A = M1.gm*(M5.ro || M8.ro)']],
    ['A = log(R1/R2)', 'log', 'log', ['A = log10(R1/R2)', 'A = ln(R1/R2)']],
    ['A = 2*10 pF', 'unit', '10 pF', ['A = 2*10p']],
    ['A = V(VOUT) + M1.id', 'units', 'V plus A', []],
    ['A = V(VOUT) - n', undefined, undefined, undefined],
  ])('%s', (line, kind, word, lines) => {
    const found = mistake(line);
    expect([found?.kind, found?.word, found?.lines]).toEqual([kind, word, lines]);
  });

  it('is marked at its place in the line, on either side', () => {
    expect(mistake('  A = M1_gm + M1_gm')?.at).toEqual(['M1_gm', 'M1_gm']);
    expect(mistake('M1_gm >= 1m', 'requirement')?.at).toEqual(['M1_gm']);
    expect(mistake('1 mS <= M1_gm', 'requirement')?.lines).toEqual(['1 mS <= M1.gm']);
    expect(mistake('R1 >= 2*M1_ro', 'requirement')?.lines).toEqual(['R1 >= 2*M1.ro']);
  });

  it('is none in a line that is a value, a new name or no line yet', () => {
    for (const line of ['A = 10 pF', 'A = beta*A_ea', 'A', 'A =', ''])
      expect(mistake(line)).toBeUndefined();
    for (const line of ['gain', 'gain >= 40 dB', '40 dB <= gain', 'headroom >= 50 mV'])
      expect(mistake(line, 'requirement')).toBeUndefined();
  });

  it('is none for the headroom of a transistor in a requirement alone', () => {
    expect(mistake('M9.headroom >= 100 mV', 'requirement')).toBeUndefined();
    expect(mistake('A = M9.headroom')?.kind).toBe('unknown-quantity');
  });

  it('is none for what a block reads whose sheet is not there', () => {
    expect(mistake('A = 2*bias.ref.W', 'equation', example('five-transistor-ota'))).toBeUndefined();
  });
});

describe('the names that a line can read', () => {
  const names = (of: LineKind): string[] =>
    lineReader(typed('gain >= 40 dB', 'gain = M1.gm*R1'))
      .names(of)
      .map((n) => n.name);

  it('are those that the screen shows', () => {
    const all = names('equation');
    for (const name of ['gain', 'R1', 'M1.ro', 'MP.vdsat', 'V(VOUT)', 'pi'])
      expect(all).toContain(name);
    // These two are typed numbers in a field.
    for (const name of ['L_M0', 'gain_min', 'M1.w', 'M1.feasible']) expect(all).not.toContain(name);
    expect(all.filter((n) => n.startsWith('M8.')).slice(0, 3)).toEqual([
      'M8.ro',
      'M8.gds',
      'M8.gm',
    ]);
  });

  it('have the headroom in a requirement alone', () => {
    expect(names('requirement')).toEqual(expect.arrayContaining(['headroom', 'M9.headroom']));
    expect(names('equation')).not.toContain('headroom');
  });

  it('have a unit, also a result', () => {
    const { unitOf } = lineReader(typed('Rout = M1.ro || R1', 'A = M1.gm*Rout'));
    expect(['Rout', 'A', 'M1.cgg', 'V(VOUT)', 'foo'].map(unitOf)).toEqual([
      ...['ohm', '1', 'F', 'V', undefined],
    ]);
  });
});

it('tells what an expression waits for', () => {
  const file = typed(
    'T0 = beta*A_ea',
    'beta = R2/(R1 + R2)',
    'A_ea = 2*gm_in*R_ea',
    'R_ea = 2 M1.ro',
  );
  const { waitsFor } = lineReader(file);
  expect(waitsFor('T0')).toEqual(['R2', 'R1', 'gm_in', 'R_ea']);
  expect(waitsFor('Vin + M1.gm + pi')).toEqual([]);
  expect(lineReader(typed('a = 2*b', 'b = 2*a')).waitsFor('a')).toEqual([]);
});

describe('a line in place of an equation', () => {
  const file = typed('Rout = M1.ro || R1', 'A = M1.gm*Rout');
  const lines = (change: Change): string[] =>
    fileOf(change).equations!.map((e) => `${e.name} = ${e.expr}`);

  it('renames the equation everywhere where only its name is another one', () => {
    expect(lines(typeEquation(file, 'R_o = M1.ro || R1', ['equations', 0]))).toEqual([
      'R_o = M1.ro || R1',
      'A = M1.gm*R_o',
    ]);
    expect(typeEquation(file, 'A = M1.ro || R1', ['equations', 0])).toEqual({
      refused: 'A is defined already.',
    });
  });

  it('is another equation where its expression is another one too', () => {
    const change = typeEquation(file, 'R_o = M2.ro || R1', ['equations', 0]);
    expect(lines(change)).toEqual(['R_o = M2.ro || R1', 'A = M1.gm*Rout']);
    expect(shown(fileOf(change))).toEqual(['R_o=', 'A=', 'Rout']);
  });
});

it('makes an equation of a value that gets an expression', () => {
  const change = typeEquation(ldoSheet(), 'n = 3');
  const { file, path } = change as Exclude<Change, { refused: string }>;
  const next = typeValue(file, path, 'M9.W/M0.W');
  expect(next).toMatchObject({ path: ['equations', 0] });
  expect(fileOf(next).equations).toEqual([{ name: 'n', expr: 'M9.W/M0.W' }]);
});
