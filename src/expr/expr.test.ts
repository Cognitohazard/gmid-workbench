import { describe, it, expect } from 'vitest';
import {
  createEngine,
  namesOf,
  nodeOfCapacitance,
  nodeOfName,
  parse,
  scalarScope,
  syntaxAt,
} from './index';
import { printExpr } from './print';
import { ExprError } from '../types';
import type { Scope, Value } from '../types';

/** Build a Scope from a plain record. */
function scopeOf(vars: Record<string, Value>): Scope {
  return {
    resolve(name: string): Value | undefined {
      return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : undefined;
    },
  };
}

function arr(v: Value): Float64Array {
  if (!(v instanceof Float64Array)) {
    throw new Error('expected a Float64Array result');
  }
  return v;
}

const eng = createEngine();

describe('createEngine — elementwise arithmetic', () => {
  it('evaluates "gm/id" elementwise over arrays', () => {
    const gm = new Float64Array([1e-3, 2e-3, 4e-3]);
    const id = new Float64Array([1e-4, 1e-3, 1e-3]);
    const r = arr(eng.evaluate('gm/id', scopeOf({ gm, id })));
    expect([...r]).toEqual([10, 2, 4]);
  });

  it('broadcasts a scalar (2*pi) over an array column (cgg)', () => {
    const cgg = new Float64Array([1e-15, 2e-15]);
    const r = arr(eng.evaluate('2*pi*cgg', scopeOf({ cgg })));
    expect(r[0]).toBeCloseTo(2 * Math.PI * 1e-15, 30);
    expect(r[1]).toBeCloseTo(2 * Math.PI * 2e-15, 30);
  });

  it('handles unary minus elementwise', () => {
    const x = new Float64Array([1, -2, 3]);
    const r = arr(eng.evaluate('-x', scopeOf({ x })));
    expect([...r]).toEqual([-1, 2, -3]);
  });
});

describe('createEngine — functions', () => {
  it('sqrt(x) is elementwise', () => {
    const x = new Float64Array([4, 9, 16]);
    const r = arr(eng.evaluate('sqrt(x)', scopeOf({ x })));
    expect([...r]).toEqual([2, 3, 4]);
  });

  it('a^2 powers elementwise (^ via Math.pow)', () => {
    const a = new Float64Array([2, 3, 4]);
    const r = arr(eng.evaluate('a^2', scopeOf({ a })));
    expect([...r]).toEqual([4, 9, 16]);
  });

  it.each([
    ['-a^2', -9],
    ['(-a)^2', 9],
    ['+a^2', 9],
    ['--a^2', 9],
    ['not a^2', 0],
    ['2^3^2', 512],
    ['(2^3)^2', 64],
    ['a^-2', 1 / 9],
    ['a^-1*6', 2],
    ['2^-1^2', 0.5],
    ['-2^-2', -0.25],
    ['5 - a^2', -4],
    ['2*-a^2', -18],
    ['-a^2*2', -18],
    ['-2k^2', -4e6],
    ['-sqrt(a + 1)^3', -8],
    ['- a ^ 2 ^ 1 + 10', 1],
  ])('reads the power in %s as it is written by hand', (expr, want) => {
    expect(eng.evaluate(expr, scopeOf({ a: 3 }))).toBeCloseTo(want, 12);
  });

  it.each(['-', 'a^', '-a^', 'a^-', '2*-'])(
    'refuses %s, which has no value after its sign',
    (e) => {
      expect(() => eng.evaluate(e, scopeOf({ a: 3 }))).toThrow(ExprError);
    },
  );

  it('par(a,b) = 1/(1/a + 1/b) elementwise', () => {
    const a = new Float64Array([2, 4]);
    const b = new Float64Array([2, 4]);
    const r = arr(eng.evaluate('par(a,b)', scopeOf({ a, b })));
    expect(r[0]).toBeCloseTo(1, 12); // 1/(1/2+1/2)
    expect(r[1]).toBeCloseTo(2, 12); // 1/(1/4+1/4)
  });

  it('min(a,b) is elementwise', () => {
    const a = new Float64Array([1, 5, 3]);
    const b = new Float64Array([4, 2, 3]);
    const r = arr(eng.evaluate('min(a,b)', scopeOf({ a, b })));
    expect([...r]).toEqual([1, 2, 3]);
  });

  it('max(a,b) broadcasts a scalar', () => {
    const a = new Float64Array([1, 5, 3]);
    const r = arr(eng.evaluate('max(a,2)', scopeOf({ a })));
    expect([...r]).toEqual([2, 5, 3]);
  });

  it('supports the remaining unary functions on scalars', () => {
    const s = scopeOf({ x: 100 });
    expect(eng.evaluate('log10(x)', s)).toBeCloseTo(2, 12);
    expect(eng.evaluate('exp(0)', s)).toBe(1);
    expect(eng.evaluate('abs(-5)', scopeOf({}))).toBe(5);
    expect(eng.evaluate('sign(-3)', scopeOf({}))).toBe(-1);
    expect(eng.evaluate('atan(0)', scopeOf({}))).toBe(0);
    expect(eng.evaluate('ln(exp(1))', scopeOf({}))).toBeCloseTo(1, 12);
    expect(eng.evaluate('dB(x)', s)).toBeCloseTo(40, 12);
    expect(eng.evaluate('dB(-x)', s)).toBeCloseTo(40, 12);
    expect(eng.evaluate('deg(atan(1))', scopeOf({}))).toBeCloseTo(45, 12);
  });
});

describe('createEngine — ternary and conditions', () => {
  it('evaluates "x>0 ? a : b" on scalar condition, selecting the array branch', () => {
    const a = new Float64Array([1, 2]);
    const b = new Float64Array([9, 9]);
    const r = arr(eng.evaluate('x>0 ? a : b', scopeOf({ x: 1, a, b })));
    expect([...r]).toEqual([1, 2]);
    const r2 = arr(eng.evaluate('x>0 ? a : b', scopeOf({ x: -1, a, b })));
    expect([...r2]).toEqual([9, 9]);
  });

  it.each([
    ['x>0 and y==0', 1],
    ['x<0 or y==0', 1],
    ['x<0 and y==0', 0],
    ['not x>0', 0],
    ['not x>0 or y==0', 1],
    ['not (x>0 and y>0)', 1],
    ['x<0 and y>0 or x>0', 1],
    ['x>0 or x>0 and y>0', 1],
    ['(x>0)and(y==0)', 1],
  ])('reads the logic of %s', (expr, want) => {
    expect(eng.evaluate(`${expr} ? 1 : 0`, scopeOf({ x: 1, y: 0 }))).toBe(want);
  });

  it('reads a name that starts with the word of an operator as a name', () => {
    const s = scopeOf({ order: 1, android: 2, notch: 3 });
    expect(eng.evaluate('order + android*notch', s)).toBe(7);
  });
});

describe('createEngine — constants and eng-notation literals', () => {
  it.each([
    ['100n', 1e-7],
    ['2.5p', 2.5e-12],
    ['5u', 5e-6],
    ['5µ', 5e-6],
    ['5μ', 5e-6],
    ['10m', 1e-2],
    ['10M', 1e7],
    ['10meg', 1e7],
    ['10MEG', 1e7],
    ['4k', 4e3],
    ['3g', 3e9],
    ['3G', 3e9],
    ['1e3k', 1e6],
    ['2*pi*10M', 2 * Math.PI * 1e7],
  ])('reads the prefix in %s as a value field does', (expr, want) => {
    expect((eng.evaluate(expr, scopeOf({})) as number) / want).toBeCloseTo(1, 12);
  });

  it.each(['2T', '2t', '1.5THz'])('reads no tera in %s, because T is the temperature', (expr) => {
    expect(() => eng.evaluate(expr, scopeOf({}))).toThrow(ExprError);
  });

  it('reads k after a number as 1000 where the Boltzmann constant is written, or T is not', () => {
    const s = scopeOf({ T: 300, k: 2, UT: 5 });
    expect(eng.evaluate('4*k*T*10k', s)).toBe(4 * 2 * 300 * 1e4);
    expect(eng.evaluate('UT*10k', s)).toBe(5e4);
  });

  it('resolves named constants (pi, UT) from the constant map', () => {
    expect(eng.evaluate('pi', scopeOf({}))).toBeCloseTo(Math.PI, 12);
    expect(eng.evaluate('UT', scopeOf({}))).toBeGreaterThan(0.025);
  });

  it('eng-notation does not corrupt identifiers like cgg or x2', () => {
    const cgg = new Float64Array([5]);
    const r = arr(eng.evaluate('cgg*1', scopeOf({ cgg })));
    expect([...r]).toEqual([5]);
    expect(eng.evaluate('x2', scopeOf({ x2: 7 }))).toBe(7);
  });

  it('lets a custom constant map override defaults', () => {
    const e2 = createEngine({ k: 42 });
    expect(e2.evaluate('k', scopeOf({}))).toBe(42);
  });
});

describe('createEngine — compile metadata (names)', () => {
  it('reports free identifiers, excluding constants and function names', () => {
    const c = eng.compile('gm/id + sqrt(cgg) * pi');
    expect(c.src).toBe('gm/id + sqrt(cgg) * pi');
    expect([...c.names].sort()).toEqual(['cgg', 'gm', 'id']);
  });

  it('reads V(out) as one name, apart from a value and a function of the name V', () => {
    expect(namesOf('V( out ) - V*out + par(V(x), 2)')).toEqual(['V(out)', 'V', 'out', 'V(x)']);
    expect(createEngine().evaluate('V(out)/2', scalarScope({ 'V(out)': 1, out: 5 }))).toBe(0.5);
    expect(() => createEngine().evaluate('V(out + 1)', scalarScope({ out: 1 }))).toThrow('V');
    expect(nodeOfName('V(out)')).toBe('out');
    expect(nodeOfName('V')).toBeUndefined();
  });

  it('reads C(out) as the capacitance of a node, apart from a value of the name C', () => {
    expect(namesOf('C*C( out ) + V(out)*c')).toEqual(['C', 'C(out)', 'V(out)', 'c']);
    expect(createEngine().evaluate('C(out)/C', scalarScope({ 'C(out)': 6, C: 2 }))).toBe(3);
    expect([nodeOfCapacitance('C(out)'), nodeOfCapacitance('V(out)')]).toEqual(['out', undefined]);
    expect(nodeOfName('C(out)')).toBeUndefined();
  });

  it('a compiled expr re-evaluates against different scopes', () => {
    const c = eng.compile('gm/id');
    const r1 = arr(c.eval(scopeOf({ gm: new Float64Array([2]), id: new Float64Array([1]) })));
    const r2 = arr(c.eval(scopeOf({ gm: new Float64Array([6]), id: new Float64Array([2]) })));
    expect([...r1]).toEqual([2]);
    expect([...r2]).toEqual([3]);
  });
});

describe('createEngine — errors', () => {
  it('throws ExprError on an unknown identifier', () => {
    expect(() => eng.evaluate('nope', scopeOf({}))).toThrow(ExprError);
  });

  it('throws ExprError on mismatched array lengths', () => {
    const a = new Float64Array([1, 2, 3]);
    const b = new Float64Array([1, 2]);
    expect(() => eng.evaluate('a+b', scopeOf({ a, b }))).toThrow(ExprError);
  });

  it('throws ExprError on an unknown function', () => {
    expect(() => eng.evaluate('frobnicate(x)', scopeOf({ x: 1 }))).toThrow(ExprError);
  });

  it('throws ExprError on a syntax error', () => {
    expect(() => eng.compile('gm /')).toThrow(ExprError);
  });

  it('throws ExprError when an array is used as a ternary condition', () => {
    const a = new Float64Array([1, 2]);
    expect(() => eng.evaluate('a ? 1 : 2', scopeOf({ a }))).toThrow(ExprError);
  });
});

describe('values in parallel', () => {
  const s = scopeOf({ a: 3e3, b: 6e3, c: 2e3, gm: 2 });
  it.each([
    ['a || b', 'par(a, b)'],
    ['a||b||c', 'par(a, b, c)'],
    ['gm*(a || b)', 'gm*par(a, b)'],
    ['(a || b) + c', 'par(a, b) + c'],
    ['(a + b) || c', 'par(a + b, c)'],
    ['(1/gm) || b', 'par(1/gm, b)'],
    ['a^2 || b^2', 'par(a^2, b^2)'],
    ['max(a, b) || c', 'par(max(a, b), c)'],
    ['10k || 10k', 'par(10k, 10k)'],
    ['(a || b) > 1k ? a || b : c', 'par(a, b) > 1k ? par(a, b) : c'],
    ['max(a || b, c)', 'max(par(a, b), c)'],
  ])('calculates %s as %s', (sign, call) => {
    expect(eng.evaluate(sign, s)).toBe(eng.evaluate(call, s));
  });

  it('takes the columns of a table', () => {
    const [x, y] = [new Float64Array([2, 4]), new Float64Array([2, 12])];
    expect([...arr(eng.evaluate('x || y', scopeOf({ x, y })))]).toEqual([1, 3]);
  });
});

describe('a form that a designer can read in two ways', () => {
  const brackets = 'Beside another operator, `||` needs brackets, as in `gm*(ro1 || ro2)`.';
  const or = 'The sign `||` means in parallel, so write `or` for a logical or.';
  const twice = (number: string, plain: string, product: string): string =>
    `The number \`${number}\` can be read as \`${plain}\` or as \`${product}\`, so write one of the two.`;
  it.each([
    ['gm*a || b', 'mixed', 5, brackets],
    ['a || b*c', 'mixed', 2, brackets],
    ['a + b || c', 'mixed', 6, brackets],
    ['a || b - c', 'mixed', 2, brackets],
    ['-a || b', 'mixed', 3, brackets],
    ['a > 1 || b > 1 ? 1 : 0', 'or', 6, or],
    ['(a || b) or c ? 1 : 0', 'or', 3, or],
    ['(a > b) || (c > d) ? 1 : 0', 'or', 8, or],
    ['a || (not b) ? 1 : 0', 'or', 2, or],
    ['a > 1 && b > 1 ? 1 : 0', 'and', 6, 'Write `and` for a logical and.'],
    ['!a ? 1 : 0', 'not', 0, 'Write `not` for a logical not.'],
    ['2*log(a)', 'log', 2, 'The name `log` stands for two functions, so write `ln` or `log10`.'],
    ['a + 1.5V', 'unit', 4, 'A number in an equation has no unit, so write `1.5`.'],
    ['a*10MHz', 'unit', 2, 'A number in an equation has no unit, so write `10M`.'],
    ['a*10 kOhm', 'unit', 2, 'A number in an equation has no unit, so write `10k`.'],
    [
      '10K',
      'kelvin',
      0,
      'The number `10K` can be in thousands or in kelvins, so write `10k` or `10`.',
    ],
    ['4k*T*gm', 'prefix', 0, twice('4k', '4e3', '4*k')],
    ['sqrt(T*(2/3)*1.5e1k)', 'prefix', 13, twice('1.5e1k', '15000', '1.5e1*k')],
  ])('is refused in %s, with what to write', (expr, refused, at, problem) => {
    expect(syntaxAt(expr)).toMatchObject({ problem, refused, at });
    expect(() => eng.compile(expr)).toThrow(problem.replaceAll('`', '"'));
  });

  it('does not refuse a name that starts as a refused form does', () => {
    const s = scopeOf({ log: 2, log_gain: 3 });
    expect(eng.evaluate('log*log_gain', s)).toBe(6);
  });

  it('says of an operator with nothing after it that the value is missing', () => {
    for (const e of ['a ||', 'a and', 'a or', 'not'])
      expect(syntaxAt(e), e).toMatchObject({
        problem: expect.stringMatching(/^Expected expression/),
      });
  });
});

describe('the text of a tree', () => {
  it.each([
    ['gm*(a || b)', 'gm * (a || b)'],
    ['par(a, b)', 'par(a, b)'],
    ['(a + b) || c^2', '(a + b) || c ^ 2'],
    ['(a || b)^2', '(a || b) ^ 2'],
    ['-(a || b)', '-(a || b)'],
    ['(a or b) and not c ? 1 : 0', '(a or b) and not c ? 1 : 0'],
    ['a or b and c ? 1 : 0', '(a or b and c) ? 1 : 0'],
    ['not (a > b) ? 1 : 0', 'not a > b ? 1 : 0'],
    ['x*10M', 'x * 10M'],
  ])('of %s is %s, which reads back as the same tree', (src, text) => {
    expect(printExpr(parse(src))).toBe(text);
    expect(printExpr(parse(text))).toBe(text);
  });
});

describe('the minus sign as the display writes it', () => {
  // A negative value copied from the app's display carries U+2212, not the hyphen.
  it('reads U+2212 as the hyphen, in a literal, an operator and an exponent', () => {
    const empty = scopeOf({});
    for (const [typed, ascii] of [
      ['−38.96u', '-38.96u'],
      ['2*−1', '2*-1'],
      ['1e−6', '1e-6'],
      ['3 − 1', '3 - 1'],
    ])
      expect(eng.evaluate(typed, empty)).toBe(eng.evaluate(ascii, empty));
  });

  it('points at the same character where the parser refuses an expression with U+2212', () => {
    expect(syntaxAt('−1 +')).toEqual(syntaxAt('-1 +'));
  });
});
