import { describe, expect, it } from 'vitest';
import { CONSTANT, expressionDirection, shownWay, type NameMotion, type Way } from './direction';
import { createEngine, parse, scalarScope } from '../expr';
import { printExpr } from '../expr/print';

/** A name that moves `way` from `lo` to `hi` (constant names keep one value). */
const moves = (way: Way, lo: number, hi = lo, strict = true): NameMotion => ({
  dir: shownWay(way, strict),
  ends: [lo, hi],
});

const up = (lo: number, hi: number) => moves('rising', lo, hi);
const down = (lo: number, hi: number) => moves('falling', lo, hi);
const fixed = (v: number) => moves('constant', v);

const dir = (expr: string, names: Record<string, NameMotion>) => expressionDirection(expr, names);
const rising = { shown: true, way: 'rising', strict: true };
const falling = { shown: true, way: 'falling', strict: true };

describe('the direction of an expression', () => {
  it('a number or a constant name is constant', () => {
    expect(dir('3', {})).toEqual(CONSTANT);
    expect(dir('100n', {})).toEqual(CONSTANT);
    expect(dir('UT * 2', {})).toEqual(CONSTANT);
  });

  it('a sum or difference takes the common direction of its terms, b reversed for minus', () => {
    const names = { x: up(0, 1), y: up(2, 3), z: down(5, 4), c: fixed(7) };
    expect(dir('x + y', names)).toEqual(rising);
    expect(dir('x + c', names)).toEqual(rising);
    expect(dir('x - z', names)).toEqual(rising);
    expect(dir('c - x', names)).toEqual(falling);
    expect(dir('-x', names)).toEqual(falling);
  });

  it('a rising and a falling term give not shown, naming both', () => {
    const names = { x: up(0, 1), z: down(5, 4) };
    expect(dir('x + z', names)).toEqual({
      shown: false,
      reason: {
        kind: 'opposed',
        form: 'sum',
        expr: 'x + z',
        parts: [
          { expr: 'x', way: 'rising' },
          { expr: 'z', way: 'falling' },
        ],
      },
    });
    expect(dir('x - x', names)).toMatchObject({
      shown: false,
      reason: { kind: 'opposed', form: 'difference' },
    });
  });

  it('a product takes each factor direction, reversed where the other factor is negative', () => {
    const names = { x: up(1, 2), y: up(3, 4), n: fixed(-2), p: fixed(5), m: up(-3, -2) };
    expect(dir('x * p', names)).toEqual(rising);
    expect(dir('x * n', names)).toEqual(falling);
    expect(dir('x * y', names)).toEqual(rising);
    // m rises toward zero while negative: m·y has a rising and a falling contribution.
    expect(dir('m * y', names)).toMatchObject({
      shown: false,
      reason: { kind: 'opposed', form: 'product' },
    });
    // A negative factor that rises times a falling positive one: both contributions rise.
    expect(dir('m * (10 - y)', names)).toEqual(rising);
  });

  it('a product needs the other factor sign, and refuses one that crosses or touches zero', () => {
    const names = { x: up(1, 2), s: up(-1, 1), z: up(0, 1) };
    expect(dir('x * s', names)).toEqual({
      shown: false,
      reason: { kind: 'sign', form: 'product', expr: 's', values: [-1, 1] },
    });
    expect(dir('x * z', names)).toMatchObject({ shown: false, reason: { kind: 'sign' } });
    // A constant zero factor makes the product zero throughout.
    expect(dir('x * 0', names)).toEqual(CONSTANT);
  });

  it('a quotient is a product with the reciprocal, whose sign must not cross zero', () => {
    const names = { x: up(1, 2), d: up(2, 3), s: up(-1, 1), p: fixed(4) };
    expect(dir('p / d', names)).toEqual(falling);
    expect(dir('x / p', names)).toEqual(rising);
    expect(dir('x / (10 - d)', names)).toEqual(rising);
    expect(dir('x / d', names)).toMatchObject({
      shown: false,
      reason: { kind: 'opposed', form: 'quotient' },
    });
    expect(dir('p / s', names)).toEqual({
      shown: false,
      reason: { kind: 'sign', form: 'quotient', expr: 's', values: [-1, 1] },
    });
  });

  it('a power with a constant exponent follows its positive base, reversed for a negative one', () => {
    const names = { x: up(1, 2), s: up(-1, 1), k: fixed(3) };
    expect(dir('x ^ 2', names)).toEqual(rising);
    expect(dir('x ^ 0.5', names)).toEqual(rising);
    expect(dir('x ^ -1', names)).toEqual(falling);
    expect(dir('x ^ k', names)).toEqual(rising);
    expect(dir('x ^ 0', names)).toEqual(CONSTANT);
    expect(dir('s ^ 2', names)).toEqual({
      shown: false,
      reason: { kind: 'sign', form: 'power', expr: 's', values: [-1, 1] },
    });
    expect(dir('2 ^ x', names)).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', form: 'power with a moving exponent' },
    });
  });

  it('sqrt, ln, log10, exp, atan and deg follow their argument', () => {
    const names = { x: up(1, 2), z: down(3, 2) };
    for (const fn of ['sqrt', 'ln', 'log10', 'exp', 'atan', 'deg']) {
      expect(dir(`${fn}(x)`, names)).toEqual(rising);
      expect(dir(`${fn}(z)`, names)).toEqual(falling);
    }
  });

  it('abs and dB follow their argument, reversed where it is negative, and need its sign', () => {
    const names = { x: up(1, 2), m: up(-3, -2), s: up(-1, 1) };
    for (const fn of ['abs', 'dB']) {
      expect(dir(`${fn}(x)`, names)).toEqual(rising);
      expect(dir(`${fn}(m)`, names)).toEqual(falling);
      expect(dir(`${fn}(s)`, names)).toMatchObject({
        shown: false,
        reason: { kind: 'sign', expr: 's', values: [-1, 1] },
      });
    }
  });

  it('min, max and par take the common direction of their arguments', () => {
    const names = { x: up(1, 2), y: up(3, 5), z: down(4, 3), c: fixed(1.5), s: up(-1, 1) };
    expect(dir('min(x, y)', names)).toEqual(rising);
    expect(dir('max(x, y)', names)).toEqual(rising);
    expect(dir('par(x, y)', names)).toEqual(rising);
    // A level argument can make min or max level over part of the range; par still rises.
    expect(dir('min(x, c)', names)).toEqual({ shown: true, way: 'rising', strict: false });
    expect(dir('par(x, c)', names)).toEqual(rising);
    expect(dir('max(x, z)', names)).toMatchObject({
      shown: false,
      reason: { kind: 'opposed', form: 'max' },
    });
    expect(dir('par(x, s)', names)).toEqual({
      shown: false,
      reason: { kind: 'sign', form: 'par', expr: 's', values: [-1, 1] },
    });
  });

  it('anything else that reads a moving value is not shown, and constant where nothing moves', () => {
    const names = { x: up(1, 2), c: fixed(1) };
    expect(dir('sign(x)', names)).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', form: 'function sign' },
    });
    expect(dir('c > 0 ? x : 1', names)).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', form: 'conditional' },
    });
    expect(dir('x > c', names)).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', form: 'operator >' },
    });
    expect(dir('c > 0 ? c : 2', names)).toEqual(CONSTANT);
    expect(dir('sign(c) + x', names)).toEqual(rising);
  });

  it('carries the reason of a name that is not shown, and names a name with no direction', () => {
    const blocked: NameMotion<{ kind: 'hold' }> = {
      dir: { shown: false, reason: { kind: 'hold' } },
      ends: [0, 1],
    };
    expect(expressionDirection('2 * w + 1', { w: blocked })).toEqual({
      shown: false,
      reason: { kind: 'hold' },
    });
    expect(dir('x + qq', { x: up(0, 1) })).toEqual({
      shown: false,
      reason: { kind: 'unknown-name', name: 'qq' },
    });
  });

  it('refuses a sub-expression that is not finite at an end', () => {
    expect(dir('ln(x) + 1', { x: up(0, 1) })).toEqual({
      shown: false,
      reason: { kind: 'not-finite', expr: 'ln(x)', values: [-Infinity, 0] },
    });
  });

  it('is strict only where a moving part is strict', () => {
    const names = { x: moves('rising', 0, 1, false), y: up(0, 1) };
    expect(dir('x + 1', names)).toEqual({ shown: true, way: 'rising', strict: false });
    expect(dir('x + y', names)).toEqual(rising);
  });

  // Every direction shown agrees with the expression sampled along the range, the names moving
  // linearly between their ends.
  it.each([
    'x * y - 3',
    '(x + 1) / (5 - y)',
    'sqrt(x * y) + ln(y)',
    'dB(x * y) + deg(atan(y))',
    'x || y || 2',
    'par(x, y, 2) * exp(-z)',
    'abs(m) ^ -0.5',
    'min(x, y) - max(z, 0.5)',
    'x / m',
    '-(m * z)',
  ])('agrees with a scan of %s', (expr) => {
    const names = { x: up(0.5, 2), y: up(1, 4), z: down(3, 1), m: up(-4, -1) };
    const d = dir(expr, names);
    expect(d.shown).toBe(true);
    if (!d.shown) return;
    const engine = createEngine();
    const samples = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      const at = Object.fromEntries(
        Object.entries(names).map(([k, m]) => [k, m.ends[0] + t * (m.ends[1] - m.ends[0])]),
      );
      return engine.evaluate(expr, scalarScope(at)) as number;
    });
    for (let i = 1; i < samples.length; i++) {
      const step = samples[i] - samples[i - 1];
      if (d.way === 'rising') expect(step).toBeGreaterThan(0);
      else if (d.way === 'falling') expect(step).toBeLessThan(0);
      else expect(step).toBe(0);
    }
  });

  it('prints a sub-expression back with the parentheses it needs', () => {
    for (const src of [
      'a - (b - c)',
      '(a + b) * c',
      'a ^ b ^ c',
      '(a ^ b) ^ c',
      'a ^ -b ^ c',
      '-a ^ b',
      '(-a) ^ b',
      'a * -b',
      '-a * b',
      'f(a, b + 1)',
      '-(a * b)',
      '(a > b ? c : d) * a',
    ])
      expect(printExpr(parse(src))).toBe(src);
    expect(printExpr(parse('a ^ (b ^ c)'))).toBe('a ^ b ^ c');
  });
});

describe('strictness where the computed value does not move', () => {
  it('is not strict where the two end values are equal', () => {
    expect(expressionDirection('exp(a)', { a: up(-1000, -900) })).toEqual({
      shown: true,
      way: 'rising',
      strict: false,
    });
  });
});

describe('the parts an opposed form names', () => {
  it('carry their own direction, not the way they move the whole', () => {
    expect(expressionDirection('x - y', { x: up(0, 1), y: up(2, 3) })).toMatchObject({
      reason: {
        kind: 'opposed',
        form: 'difference',
        parts: [
          { expr: 'x', way: 'rising' },
          { expr: 'y', way: 'rising' },
        ],
      },
    });
    expect(expressionDirection('m * y', { m: up(-3, -2), y: up(3, 4) })).toMatchObject({
      reason: { kind: 'opposed', parts: [{ way: 'rising' }, { way: 'rising' }] },
    });
  });
});
