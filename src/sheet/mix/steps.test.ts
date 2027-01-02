// The straight lines around an expression of one value, against the expression itself at many places.

import { describe, expect, it } from 'vitest';
import { numbersFrom } from '../file/file.fixtures';
import type { Range } from '../span';
import type { Straight } from './curves';
import { ATAN, EXP, LN, powerBy, Steps, type Without } from './steps';

/** An expression in steps, the same expression at one number, and the parts where it can have no number. */
interface Both {
  readonly steps: Steps;
  readonly of: (x: number) => number;
  readonly without: readonly Without[];
}

const FUNCTIONS = [
  { f: EXP, of: Math.exp },
  { f: LN, of: Math.log },
  { f: ATAN, of: Math.atan },
  { f: powerBy(0.5), of: Math.sqrt },
  { f: powerBy(-1), of: (x: number) => 1 / x },
  { f: powerBy(2), of: (x: number) => x * x },
  { f: powerBy(3), of: (x: number) => x ** 3 },
] as const;

const byFunction = (a: Both, { f, of }: (typeof FUNCTIONS)[number]): Both | undefined => {
  const found = a.steps.by(f);
  return (
    found && {
      steps: found.steps,
      of: (x) => of(a.of(x)),
      without: [...a.without, found.without],
    }
  );
};

const heightAt = ({ from, at, slope }: Straight, x: number): number => at + slope * (x - from);

/** What is wrong with the lines around an expression. */
function wrongIn({ steps, of, without }: Both, [low, high]: Range): string[] {
  const { places, range } = steps;
  const { below, above } = steps.hull();
  const size = Math.max(...range.map(Math.abs)) * 1e-9;
  const out: string[] = [];
  for (let k = 0; k <= 200; k++) {
    const x = Math.min(low + ((high - low) * k) / 200, high);
    const y = of(x);
    const isAside = without.some(
      ([upTo, from]) => (upTo !== undefined && x <= upTo) || (from !== undefined && x >= from),
    );
    if (!Number.isFinite(y)) {
      if (!isAside) out.push(`no number at ${x}`);
      continue;
    }
    if (x < places[0] || x > places.at(-1)!) {
      if (!isAside) out.push(`${x} is left out`);
      continue;
    }
    if (y < range[0] - size || y > range[1] + size) out.push(`${y} at ${x} is outside ${range}`);
    for (const line of below) if (heightAt(line, x) > y + size) out.push(`a line is above ${x}`);
    for (const line of above) if (heightAt(line, x) < y - size) out.push(`a line is below ${x}`);
  }
  return out;
}

describe('the lines around an expression of one value', () => {
  it('hold it for any sum, product and function', () => {
    const next = numbersFrom(11);
    let count = 0;
    for (let trial = 0; trial < 400; trial++) {
      const low = 4 * next() - 2;
      const range: Range = [low, low + 3 * next() + 0.01];
      const own = Steps.of(range, 16);
      const all: Both[] = [{ steps: own, of: (x) => x, without: [] }];
      for (let k = 0; k < 5; k++) {
        const pick = (): Both => all[Math.floor(next() * all.length)];
        const [a, b, which, number] = [pick(), pick(), next(), 4 * next() - 2];
        const without = [...a.without, ...b.without];
        const made =
          which < 0.2
            ? { steps: a.steps.plus(b.steps), of: (x: number) => a.of(x) + b.of(x), without }
            : which < 0.4
              ? { steps: a.steps.times(b.steps), of: (x: number) => a.of(x) * b.of(x), without }
              : which < 0.5
                ? {
                    steps: a.steps.times(number).plus(1),
                    of: (x: number) => number * a.of(x) + 1,
                    without: a.without,
                  }
                : byFunction(a, FUNCTIONS[Math.floor(next() * FUNCTIONS.length)]);
        // Two parts with a number can have no place in common.
        if (!made || made.steps.places.length < 2) continue;
        if (made.steps.range.every((end) => Math.abs(end) < 1e12)) all.push(made);
      }
      for (const one of all) {
        expect(wrongIn(one, range), `trial ${trial}`).toEqual([]);
        count++;
      }
    }
    expect(count).toBeGreaterThan(1000);
  });

  it('hold a square root that begins at zero', () => {
    const range: Range = [0, 1];
    const root = byFunction(
      { steps: Steps.of(range, 16), of: (x) => x, without: [] },
      FUNCTIONS[3],
    )!;
    expect(wrongIn(root, range)).toEqual([]);
    // It bends most at zero, where the lines need the range of the first step too.
    expect(wrongIn(root, [0, 1e-3])).toEqual([]);
    expect(root.without.flat()).toEqual([undefined, undefined]);
  });

  it('leave nothing aside where numbers cancel up to their rounding', () => {
    // sqrt(x^2 + b^2) - x is above zero for each x. At a small b, the number that is left can be zero or below zero.
    const range: Range = [1, 1.0001];
    const x = Steps.of(range, 8);
    for (const b of [1e-3, 1e-7, 1e-9, 1e-12]) {
      const root = x
        .times(x)
        .plus(b * b)
        .by(powerBy(0.5))!.steps;
      const small = root.plus(x.times(-1)).times(0.5);
      const found = small.by(powerBy(0.5))!;
      expect(found.without, `b = ${b}`).toEqual([undefined, undefined]);
      expect(found.steps.places).toEqual(x.places);
      const exact = (at: number): number => b / Math.sqrt(2 * (Math.hypot(at, b) + at));
      for (const at of [1, 1.00003, 1.0001]) {
        expect(found.steps.range[0]).toBeLessThanOrEqual(exact(at));
        expect(found.steps.range[1]).toBeGreaterThanOrEqual(exact(at));
      }
    }
  });

  it('leave aside only the steps where there can be no number', () => {
    // 1 - x^2 is below zero from 1 on.
    const range: Range = [0, 2];
    const x: Both = { steps: Steps.of(range, 20), of: (at) => at, without: [] };
    const under: Both = {
      steps: x.steps.times(x.steps).times(-1).plus(1),
      of: (at) => 1 - at * at,
      without: [],
    };
    const root = byFunction(under, FUNCTIONS[3])!;
    expect(wrongIn(root, range)).toEqual([]);
    const [[upTo, from]] = root.without;
    expect(upTo).toBeUndefined();
    expect(from).toBeGreaterThan(0.85);
    expect(from).toBeLessThanOrEqual(1);
    expect(root.steps.places.at(-1)).toBeLessThan(1.25);
    expect(x.steps.times(x.steps).times(-1).plus(-1).by(LN)).toBeUndefined();
  });
});
