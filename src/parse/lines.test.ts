import { expect, it } from 'vitest';
import { Line, linesOf } from './lines';

const enc = new TextEncoder();
const COMMA = ','.charCodeAt(0);

/** The numbers of a row, or undefined where it holds something else. */
function numbersOf(text: string, count: number): number[] | undefined {
  const bytes = enc.encode(text);
  const out = new Float64Array(count);
  return new Line(bytes, 0, bytes.length, 1).readNumbers(COMMA, out) ? [...out] : undefined;
}

/** Numbers from 0 up to 1, always the same ones. */
function* sequence(): Generator<number, never> {
  for (let x = 1; ;) {
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    yield (x >>> 0) / 2 ** 32;
  }
}

/** Cells in every plain form of a number, from none to 20 digits and up to the ends of the range. */
function cells(count: number): string[] {
  const next = sequence();
  const upTo = (n: number): number => Math.floor(next.next().value * n);
  const digits = (n: number): string => Array.from({ length: n }, () => upTo(10)).join('');
  return Array.from({ length: count }, () => {
    const whole = digits(1 + upTo(upTo(4) ? 2 : 14));
    const point = upTo(5) ? '.' + digits(upTo(upTo(4) ? 7 : 18)) : '';
    const power = upTo(3)
      ? 'eE'[upTo(2)] + ['-', '-', '+', ''][upTo(4)] + upTo(upTo(4) ? 25 : 290)
      : '';
    return (upTo(3) ? '' : '-') + whole + point + power;
  });
}

it('reads each number as the language reads its text, to the last bit', () => {
  const texts = cells(200_000);
  for (let i = 0; i < texts.length; i += 20) {
    const row = texts.slice(i, i + 20);
    expect(numbersOf(row.join(','), 20)).toEqual(row.map(Number));
  }
});

it('reads the plain forms, with spaces around a number', () => {
  const row = [
    '0',
    '-0',
    '7.',
    '.5',
    '-.5',
    '00012',
    '1e5',
    '1E+05',
    ' 2.5e-3 ',
    '1e-320',
    '0e999',
  ];
  expect(numbersOf(row.join(','), row.length)).toEqual(row.map(Number));
});

it.each([
  '',
  ' ',
  '-',
  '.',
  '1e',
  '1e+',
  '1 2',
  '1.2.3',
  '--1',
  '+1',
  '0x10',
  '1e400',
  '-1e400',
  'NaN',
  '27C',
  '\t1',
  '\u00a01',
])('leaves the cell "%s" to the reading of the text', (cell) => {
  expect(numbersOf(`1,${cell},3`, 3)).toBeUndefined();
  expect(numbersOf(`1,2,${cell}`, 3)).toBeUndefined();
});

it('refuses a row with fewer or more cells', () => {
  expect(numbersOf('1,2', 3)).toBeUndefined();
  expect(numbersOf('1,2,3,4', 3)).toBeUndefined();
  expect(numbersOf('1,2,3,', 3)).toBeUndefined();
});

it('gives each line with its number, for every kind of line break', () => {
  const lines = (text: string): string[] => [...linesOf(text)].map((l) => `${l.number}:${l.text}`);
  expect(lines('a\nb\r\nc\rd\r\n\n\r\re')).toEqual([
    '1:a',
    '2:b',
    '3:c',
    '4:d',
    '5:',
    '6:',
    '7:',
    '8:e',
  ]);
  expect(lines('')).toEqual(['1:']);
  expect(lines('\n')).toEqual(['1:', '2:']);
  expect(lines('\ufeffL = 1 \u00b5m\n\ufeff')).toEqual(['1:L = 1 \u00b5m', '2:\ufeff']);
});
