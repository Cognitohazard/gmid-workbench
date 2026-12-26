import { describe, expect, it } from 'vitest';
import { LIBRARY, wholeFile } from '../library.fixtures';
import {
  replaceMissing,
  typeEquation,
  typeFactor,
  typeRequirement,
  typeValue,
  type Change,
} from './change';
import { fieldsOf } from './fields';
import { example } from './file.fixtures';
import type { FileSheet } from './form';
import type { EntryPath } from './text';
import { ldoPair } from './fromnetlist.fixtures';
import { filled, type Pair } from './pair';
import { lineReader, type ColumnsOf, type LineKind } from './reads';
import { split } from './split';

const made = (change: Change): Pair => {
  if ('refused' in change) throw new Error(change.refused);
  return change.pair;
};
/** What a change makes, with each number in its field, as the screen reads its lines. */
const fileOf = (change: Change): FileSheet => filled(made(change));
/** The LDO after some lines, typed one after the other. */
const ldo = (...lines: string[]): Pair =>
  lines.reduce(
    (pair, line) => made((/[<>]/.test(line) ? typeRequirement : typeEquation)(pair, line)),
    ldoPair(),
  );
const typed = (...lines: string[]): FileSheet => filled(ldo(...lines));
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

  it('are no word after a number, because the line is wrong there', () => {
    expect(shown(typed('x = 4kT*y', 'z = 10 mega'))).toEqual(['x=', 'y', 'z=']);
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
    const pair = ldo('Rotu >= 1 k', 'Rout = M1.ro', 'x = 2*Rotu', 'y = Rotu^2');
    const next = fileOf(replaceMissing(pair, 'Rotu', 'Rout'));
    expect(next.equations?.map((e) => e.expr)).toEqual(['M1.ro', '2*Rout', 'Rout^2']);
    expect(next.checks?.[0].lhs).toBe('Rout');
    expect(lineReader(next).missing).toEqual([]);
    expect(replaceMissing(pair, 'x', 'y')).toEqual({ refused: 'x is defined already.' });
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
    ['A = 2*M1.l', 'unknown-quantity', 'M1.l', ['A = 2*M1.L']],
    ['A = 2*M1.w', 'unknown-quantity', 'M1.w', ['A = 2*M1.W']],
    ['A = M1*R1', 'part', 'M1.ro', []],
    ['A = 2 pi R1', 'missing-times', '*', ['A = 2*pi*R1']],
    ['A = 2 V( VOUT )', 'missing-times', '*', ['A = 2*V( VOUT )']],
    ['A = C2 || M2.cgg', 'capacitances', 'C2 || M2.cgg', ['A = C2 + M2.cgg']],
    ['A = M1.gm*M5.ro || M8.ro', 'mixed', '||', ['A = M1.gm*(M5.ro || M8.ro)']],
    ['A = log(R1/R2)', 'log', 'log', ['A = log10(R1/R2)', 'A = ln(R1/R2)']],
    ['A = 2*10 pF', 'unit', '10 pF', ['A = 2*10p']],
    // Units that don't fit change no value, so they are no mistake.
    ['A = V(VOUT) + M1.id', undefined, undefined, undefined],
    // The node has exactly this name, and the source Vin is only near it.
    ['A = VIN/2', 'unknown-name', 'VIN', ['A = V(VIN)/2']],
    ['A = bias.gm*R1', 'unknown-name', 'bias', []],
    ['A = 2 pi', 'missing-times', '*', ['A = 2*pi']],
    ['A = 4kT', 'missing-times', '*', ['A = 4*k*T']],
    ['A = 2 M1', 'missing-times', '*', ['A = 2*M1']],
    ['A = 10 mega', 'not-number', '10 mega', []],
    ['A = 2,5 V', 'decimal-comma', ',', ['A = 2.5 V']],
    ['A = 2**3', 'power', '**', ['A = 2^3']],
    ['A = 3 % 2', 'sign', '%', []],
    ['A = this', 'unknown-name', 'this', []],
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

  it('is an equation that reads itself, directly or through others', () => {
    const read = (file: FileSheet) =>
      file.equations!.map(({ name, expr }) => {
        const { kind, word } = lineReader(file).mistakeIn(`${name} = ${expr}`, 'equation') ?? {};
        return kind && [kind, word];
      });
    expect(read(typed('x = 2*x', 'y = 3*x'))).toEqual([['loop', 'x reads itself'], undefined]);
    // The first equation has the message, and the other ones of the loop only the mistake.
    expect(read(typed('a1 = b1 + 1', 'b1 = 2*a1'))).toEqual([
      ['loop', 'a1 and b1 read each other'],
      ['loop', ''],
    ]);
    expect(read(typed('a1 = b1 + 1', 'b1 = 2*c1', 'c1 = a1/3', 'd1 = a1'))).toEqual([
      ['loop', 'a1, b1 and c1 read each other'],
      ['loop', ''],
      ['loop', ''],
      undefined,
    ]);
    // Another text of the line is not in the sheet yet.
    expect(mistake('x = 3*x', 'equation', typed('x = 2*x'))).toBeUndefined();
  });

  it('is none in a loop through a transistor, because the calculation can search there', () => {
    const pair = ldo('Wx = 1e-6*M5.gm/M5.id');
    const M5 = pair.sheet.transistors!.findIndex((t) => t.name === 'M5');
    const next = fileOf(typeValue(pair, ['transistors', M5, 'W'], 'Wx'));
    expect(next.transistors![M5]).toMatchObject({ W: 'Wx' });
    expect(mistake('Wx = 1e-6*M5.gm/M5.id', 'equation', next)).toBeUndefined();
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

describe('the first mistake in a field', () => {
  const inField = (path: EntryPath, text: string, pair = ldoPair()): unknown => {
    const found = lineReader(fileOf(typeValue(pair, path, text))).mistakeAt(path);
    return found && [found.kind, found.word, ...found.fixes.map((f) => f.line)];
  };
  const M9 = ldoPair().sheet.transistors!.findIndex((t) => t.name === 'M9');
  const [L, gm_id, VIN] = [
    ['transistors', M9, 'L'],
    ['transistors', M9, 'gm_id'],
    ['imposed', 'VIN'],
  ];

  it.each([
    [L, 'bias.L', 'unknown-name', 'bias'],
    [L, '2*M9.L', 'loop', 'M9.L reads itself'],
    [gm_id, '2,5', 'decimal-comma', ',', '2.5'],
    [VIN, 'M9.gm*', 'syntax', 'Expected expression after *'],
    [VIN, 'VOUT', 'unknown-name', 'VOUT', 'V(VOUT)'],
    // V(VIN) would read itself, so it is no correction here.
    [VIN, 'V(VIN)', 'loop', 'V(VIN) reads itself'],
  ])('%s: %s', (path, text, ...found) => {
    expect(inField(path as EntryPath, text)).toEqual(found);
  });

  it('is that of the ratio, where the field of a width holds one', () => {
    const pair = ldo('Rout = 1/M9.gds', 'k = M9.gm/M0.gm');
    const at = pair.sheet.transistors!.findIndex((t) => t.name === 'M5');
    const inRatio = (text: string): unknown => {
      const found = lineReader(fileOf(typeFactor(pair, at, text))).mistakeAt([
        'transistors',
        at,
        'W',
      ]);
      return found && [found.word, ...found.fixes.map((f) => [f.use, f.line])];
    };
    expect(inRatio('rout')).toEqual(['rout', ['Rout', 'Rout*M3.W']]);
    expect(inRatio('rout/R1')).toEqual(['rout', ['Rout', '(Rout/R1)*M3.W']]);
    for (const text of ['4', 'find', 'k', '2*k', 'k9', 'Rout'])
      expect(inRatio(text)).toBeUndefined();
  });

  it('offers no field its own name', () => {
    const { sheet } = ldoPair();
    const pair = split({ ...sheet, imposed: { VIN: null } });
    expect(inField(VIN, 'VIN', pair)).toEqual(['unknown-name', 'VIN']);
  });

  it('is none for a number, a name that a line gives, and an expression that can be read', () => {
    for (const text of ['12', '6*sqrt(4)', 'x', '1.2*M8.gm_id', 'M9.gm/2', 'find'])
      expect(inField(gm_id, text, ldo('x = 2*M1_gm'))).toBeUndefined();
  });

  it('is that of an equation with the name of the field', () => {
    const pair = made(typeValue(ldoPair(), ['elements', 0, 'value'], '2*x'));
    const next = fileOf(typeEquation(pair, 'x = R1 + 1'));
    const { mistakeAt, mistakeIn } = lineReader(next);
    // The first line of the loop has the words, and the others only the mark.
    expect(mistakeIn('x = R1 + 1', 'equation')?.word).toBe('x and R1 read each other');
    expect(mistakeAt(['elements', 0, 'value'])).toMatchObject({ kind: 'loop', word: '' });
  });

  it('is a value that the tool calculates, where a simplification holds V_DS at typed values', () => {
    const pair = split({
      ...example('five-transistor-ota'),
      simplifications: ['no-channel-length-modulation'],
    });
    const found = (text: string) => inField(['simplifications', 0, 'vds'], text, pair);
    expect(found('V(tail)/2')).toEqual(['not-typed', 'V(tail)']);
    expect(found('2*in.vgs')).toEqual(['not-typed', 'in.vgs']);
    expect(found('GBW')).toEqual(['not-typed', 'GBW']);
    expect(found('2*(3')).toEqual(['syntax', 'Unclosed (']);
    expect(found('VDD/2')).toBeUndefined();
    // A name that nothing defines is still to set.
    expect(found('V_hold/2')).toBeUndefined();
  });
});

describe('units that do not fit', () => {
  const pair = ldo('a = V(VOUT) + M1.id', 'k = M9.gm/M0.gm', 'Rout = 1/M9.gds', 'b = 2*a');
  const file = filled(pair);
  const M9 = file.transistors!.findIndex((t) => t.name === 'M9');
  const inField = (path: EntryPath, text: string): string | undefined => {
    const change = typeValue(pair, path, text) as Exclude<Change, { refused: string }>;
    return lineReader(filled(change.pair)).unitClashAt(change.path ?? path);
  };

  it('are told at the line that has them, and not at one that reads it', () => {
    const { unitClashAt } = lineReader(file);
    expect(file.equations!.map((_, i) => unitClashAt(['equations', i]))).toEqual([
      ...['V plus A', undefined, undefined, undefined],
    ]);
  });

  it.each([
    ['M1.gm >= 10 mS', undefined],
    ['M1.gm >= M1.id', 'S compared with A'],
    ['V(VOUT) + M1.id >= 1 V', 'V plus A'],
    ['dB(k) >= Rout/R1', 'dB compared with a ratio'],
    ['k >= dB(Rout/R1)', 'A ratio compared with dB'],
    ['foo >= 1 V', undefined],
  ])('are told in the requirement %s', (line, words) => {
    const next = fileOf(typeRequirement(pair, line));
    const place = ['checks', next.checks!.length - 1];
    expect(lineReader(next).unitClashAt(place)).toBe(words);
  });

  it('are told in a field that needs another unit', () => {
    const [L, gm_id] = [
      ['transistors', M9, 'L'],
      ['transistors', M9, 'gm_id'],
    ];
    expect(inField(L, '2*R1')).toBe('This gives Ω, not m');
    expect(inField(L, 'Rout')).toBe('This gives Ω, not m');
    expect(inField(L, '2*M0.L')).toBeUndefined();
    expect(inField(L, '1u')).toBeUndefined();
    expect(inField(gm_id, 'M9.gm/2')).toBe('This gives S, not 1/V');
    expect(inField(['imposed', 'VIN'], '1 + M1.id')).toBe('This gives A, not V');
  });

  it('are told in the ratio, where the field of a width holds one', () => {
    const at = file.transistors!.findIndex((t) => t.name === 'M5');
    const inRatio = (text: string): string | undefined =>
      lineReader(fileOf(typeFactor(pair, at, text))).unitClashAt(['transistors', at, 'W']);
    expect(inRatio('Rout')).toBe('This gives Ω, not a pure number');
    for (const text of ['4', 'find', 'k', '2*k']) expect(inRatio(text)).toBeUndefined();
  });
});

describe('a column that only the table of a transistor has', () => {
  const file = typed('x = 2*M1.rg', 'y = 2*x', 'z = 2*M1.gmm');
  const kinds = (columnsOf?: ColumnsOf): unknown[] => {
    const { mistakeIn } = lineReader(file, undefined, columnsOf);
    return file.equations!.map((e) => mistakeIn(`${e.name} = ${e.expr}`, 'equation')?.kind);
  };

  it('can be read, and stands in the list of names', () => {
    const columnsOf: ColumnsOf = (t) => (t === 'M1' ? ['vgs', 'id', 'gm', 'rg'] : ['vgs']);
    expect(kinds(columnsOf)).toEqual([undefined, undefined, 'unknown-quantity']);
    const { names, waitsFor } = lineReader(file, undefined, columnsOf);
    const all = names('equation').map((n) => n.name);
    expect(all).toContain('M1.rg');
    expect(all).not.toContain('M2.rg');
    expect(all.filter((name) => name === 'M1.gm')).toHaveLength(1);
    expect(waitsFor('y')).toEqual([]);
  });

  it('is no mistake while the transistor has no table', () => {
    expect(kinds(() => undefined)).toEqual([undefined, undefined, undefined]);
    expect(kinds(() => ['vgs'])).toEqual(['unknown-quantity', undefined, 'unknown-quantity']);
    expect(kinds()).toEqual(['unknown-quantity', undefined, 'unknown-quantity']);
  });
});

it('finds no mistake in the sheets of the library', () => {
  const wrong = [...LIBRARY.keys()].flatMap((path) => {
    const file = wholeFile(path);
    const reader = lineReader(file);
    const lines = [
      ...(file.equations ?? []).map((e) => reader.mistakeIn(`${e.name} = ${e.expr}`, 'equation')),
      ...(file.checks ?? []).map((c) => reader.mistakeIn(`${c.lhs} ${c.op} 1`, 'requirement')),
      ...fieldsOf(file).map((f) => reader.mistakeAt(f.path)),
    ];
    return lines.flatMap((m) => (m ? [`${path}: ${m.kind} ${m.word}`] : []));
  });
  expect(wrong).toEqual([]);
});

describe('the names that a line can read', () => {
  const names = (of: LineKind): string[] =>
    lineReader(typed('gain >= 40 dB', 'gain = M1.gm*R1'))
      .names(of)
      .map((n) => n.name);

  it('are those that the screen shows', () => {
    const all = names('equation');
    for (const name of ['gain', 'R1', 'M1.ro', 'MP.vdsat', 'V(VOUT)', 'C(VOUT)', 'pi'])
      expect(all).toContain(name);
    // These two are typed numbers in a field.
    for (const name of ['L_M0', 'gain_min', 'M1.w', 'M1.feasible', 'C(gnd)'])
      expect(all).not.toContain(name);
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
    expect(['Rout', 'A', 'M1.cgg', 'V(VOUT)', 'C(VOUT)', 'foo'].map(unitOf)).toEqual([
      ...['ohm', '1', 'F', 'V', 'F', undefined],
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
  expect(waitsFor('T0')).toEqual(['gm_in', 'R_ea']);
  expect(waitsFor('Vin + M1.gm + pi')).toEqual([]);
  // An equation of a loop waits for a change of itself, and what reads it waits for that equation.
  expect(lineReader(typed('a = 2*b', 'b = 2*a', 'c = 3*b')).waitsFor('c')).toEqual(['b']);
});

it('finds the capacitances of nodes that an expression reads itself', () => {
  const { capacitancesIn } = lineReader(typed('f = M1.gm/(2*pi*C(out))'));
  expect(capacitancesIn('M1.gm/(2*pi*C(out)) + V(out) + C(out)')).toEqual(['C(out)']);
  expect(capacitancesIn('2*f')).toEqual([]);
});

describe('a line in place of an equation', () => {
  const pair = ldo('Rout = M1.ro || R1', 'A = M1.gm*Rout');
  const lines = (change: Change): string[] =>
    fileOf(change).equations!.map((e) => `${e.name} = ${e.expr}`);

  it('renames the equation everywhere where only its name is another one', () => {
    expect(lines(typeEquation(pair, 'R_o = M1.ro || R1', ['equations', 0]))).toEqual([
      'R_o = M1.ro || R1',
      'A = M1.gm*R_o',
    ]);
    expect(typeEquation(pair, 'A = M1.ro || R1', ['equations', 0])).toEqual({
      refused: 'A is defined already.',
    });
  });

  it('is another equation where its expression is another one too', () => {
    const change = typeEquation(pair, 'R_o = M2.ro || R1', ['equations', 0]);
    expect(lines(change)).toEqual(['R_o = M2.ro || R1', 'A = M1.gm*Rout']);
    expect(shown(fileOf(change))).toEqual(['R_o=', 'A=', 'Rout']);
  });
});

it('makes an equation of a value that gets an expression', () => {
  const change = typeEquation(ldoPair(), 'n = 3');
  const { pair, path } = change as Exclude<Change, { refused: string }>;
  const next = typeValue(pair, path, 'M9.W/M0.W');
  expect(next).toMatchObject({ path: ['equations', 0] });
  expect(fileOf(next).equations).toEqual([{ name: 'n', expr: 'M9.W/M0.W' }]);
});
