// The span of an expression holds its value and its slope at every point of the stretch. These tests
// calculate both at random points of random stretches. Where an expression can jump, or has no value
// somewhere in the stretch, it has no span, and the reason names the part.

import { describe, expect, it } from 'vitest';
import '../device';
import { createEngine, scalarScope } from '../expr';
import { NoSpan, reciprocal, spanOfText, type Range, type Span, type SpanReason } from './span';

/** A sequence of numbers from 0 to 1 that is the same in every run. */
function sequence(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** The span of `expr` where `x` goes over `at`, `y` is `2 - 3*x`, and `k` stays at 0.7. */
const over = (expr: string, [lo, hi]: Range): Span =>
  spanOfText(
    expr,
    (name) =>
      ({
        x: { value: [lo, hi], slope: [1, 1] } as Span,
        y: { value: [2 - 3 * hi, 2 - 3 * lo], slope: [-3, -3] } as Span,
        k: { value: [0.7, 0.7], slope: [0, 0] } as Span,
      })[name],
  );
const engine = createEngine();
const at = (expr: string, x: number): number =>
  engine.compile(expr).eval(scalarScope({ x, y: 2 - 3 * x, k: 0.7 })) as number;

function reasonOf(expr: string, range: Range): SpanReason {
  try {
    over(expr, range);
  } catch (e) {
    if (e instanceof NoSpan) return e.reason as SpanReason;
    throw e;
  }
  throw new Error(`${expr} has a span`);
}

describe('the span of an expression', () => {
  it.each([
    '3*x - 0.2*y + k',
    'x*y',
    'x*x - x',
    '(x + 1)/(y + 9)',
    '1/(x + 3) - x',
    'x^2',
    'x^3 - x',
    '(x + 3)^-1.5',
    '(x + 3)^x',
    'sqrt(x + 3)*ln(y + 12)',
    'exp(-2*x)/(1 + exp(-2*x))',
    'log10(x + 4) + atan(3*x)',
    'atan(x)*deg(y)',
    'abs(x - 0.3)',
    'abs(x)*y',
    'dB(x + 5)',
    'min(x, y, k)',
    'pelgrom_vos(k, y + 12, x + 3, y + 13, x + 4)',
    'pelgrom_irel(x + 3, k, x + 3, y + 13, y + 12)',
    'noise_rms(x + 3, y + 12, 1, 100, k)',
    'noise_rms(y + 12, x + 3, 1, 100, 1)',
    'max(x, y)*min(x, 0.2)',
    'par(x + 4, y + 9, 2)',
    'k > 0.5 ? x : -x',
    'k < 0.5 ? 1/0 : x + sign(k)',
  ])('holds the values and the slopes of %s', (expr) => {
    const random = sequence(expr.length);
    for (let i = 0; i < 200; i++) {
      const lo = -2 + 4 * random();
      const hi = lo + 4 ** -(1 + 4 * random());
      const { value, slope } = over(expr, [lo, hi]);
      const [a, b] = [random(), random()].map((r) => lo + r * (hi - lo));
      const [ya, yb] = [at(expr, a), at(expr, b)];
      expect(ya).toBeGreaterThanOrEqual(value[0]);
      expect(ya).toBeLessThanOrEqual(value[1]);
      // A difference between two points lies between the least and the greatest slope.
      const rounding = 1e-14 * (1 + Math.abs(ya) + Math.abs(yb));
      expect((yb - ya) * Math.sign(b - a)).toBeGreaterThanOrEqual(
        slope[0] * Math.abs(b - a) - rounding,
      );
      expect((yb - ya) * Math.sign(b - a)).toBeLessThanOrEqual(
        slope[1] * Math.abs(b - a) + rounding,
      );
    }
  });

  it('gives the value and the slope themselves over a stretch with no width', () => {
    const { value, slope } = over('x^2*exp(x)', [0.4, 0.4]);
    for (const v of value) expect(v).toBeCloseTo(0.16 * Math.exp(0.4), 12);
    for (const v of slope) expect(v).toBeCloseTo((0.8 + 0.16) * Math.exp(0.4), 12);
  });

  it('leaves room for the rounding of the largest value of a reciprocal', () => {
    const [lo, hi] = reciprocal([1e-9, 4]);
    expect(lo).toBeLessThan(0.25);
    expect(hi - 1e9).toBeGreaterThanOrEqual(1e9 * Number.EPSILON);
    expect(reciprocal([-4, -1e-9])).toEqual([-hi, -lo]);
  });

  it('has both slopes at a bend', () => {
    expect(over('abs(x)', [-1, 1]).slope).toEqual([-1, 1]);
    expect(over('min(x, 0)', [-1, 1]).slope).toEqual([0, 1]);
    // One side of the bend has one slope.
    expect(over('max(x, 0)', [0.1, 1]).slope).toEqual([1, 1]);
  });

  it('is refused where the expression can jump', () => {
    expect(reasonOf('x > 0.5 ? x : 0', [0, 1])).toEqual({
      kind: 'jump',
      form: '>',
      expr: 'x > 0.5',
    });
    expect(reasonOf('x ? 1 : 2', [0, 1])).toMatchObject({ kind: 'jump', form: 'condition' });
    expect(reasonOf('sign(x)', [0, 1])).toMatchObject({ kind: 'jump', form: 'sign' });
  });

  it('is refused where a part has no value, or no rule', () => {
    expect(reasonOf('1/(x - 0.5)', [0, 1])).toEqual({
      kind: 'sign',
      expr: 'x - 0.5',
      values: [expect.closeTo(-0.5, 12), expect.closeTo(0.5, 12)],
    });
    expect(reasonOf('sqrt(x - 0.5)', [0, 1])).toMatchObject({ kind: 'sign', expr: 'x - 0.5' });
    expect(reasonOf('par(x, 2)', [-1, 1])).toMatchObject({ kind: 'sign', expr: 'x' });
    expect(reasonOf('(x - 1)^x', [0, 1])).toMatchObject({ kind: 'sign', expr: 'x - 1' });
    expect(reasonOf('pelgrom_vos(1, 1, 1, 1, x)', [0, 1])).toMatchObject({
      kind: 'sign',
      expr: 'x',
    });
    expect(reasonOf('noise_rms(1, 2, 1, 9, x)', [0, 1])).toMatchObject({
      kind: 'no-rule',
      form: 'noise_rms',
    });
    expect(reasonOf('x + other', [0, 1])).toEqual({ kind: 'unknown-name', name: 'other' });
  });
});
