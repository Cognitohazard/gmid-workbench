// The limits of a requirement, and several places of one design as one problem.

import { describe, expect, it } from 'vitest';
import { sheet } from '../library.fixtures';
import { linesOf } from '../cut';
import { opened, SLOW } from './mix.fixtures';
import { limitsOf, regionsIn } from './places';

const side = (expr: string) => ({ expr, at: '', binds: {} });

describe('the limits of a requirement', () => {
  it('are one limit where it has one side', () => {
    expect(limitsOf({ left: side('a'), op: '>=', right: side('b') })).toEqual([
      { left: side('a'), op: '>=', right: side('b'), share: 1 },
    ]);
  });

  it('are two where a value has to be equal to another one', () => {
    const limits = limitsOf({ left: side('a'), op: '==', right: side('b') }, 5);
    expect(limits.map(({ op, share }) => [op, share])).toEqual([
      ['>=', 0.5],
      ['<=', 0.5],
    ]);
    expect(limits.map(({ right }) => right.expr)).toEqual([
      '(b) - 0.05 * abs(b)',
      '(b) + 0.05 * abs(b)',
    ]);
  });
});

describe('a design at two places', () => {
  const { places, at } = opened(sheet('mirrors-bias/wide-swing-cascode-mirror.json'), 3, [SLOW]);

  it('keeps the equations of both, and its sizes at the second one', () => {
    const { misses, slopes } = linesOf(places.problem)(at)!;
    expect(misses).toHaveLength(places.problem.values.length - chosenCount());
    misses.forEach((miss) => expect(Math.abs(miss)).toBeLessThan(1e-4));
    const [, second] = places.starts;
    const joins = slopes.filter(
      (of) => [...of].some((x, i) => x && i < second) && [...of].some((x, i) => x && i >= second),
    );
    expect(joins).toHaveLength(places.all[1].given.size);
  });

  it('states the same regions at both', () => {
    const [a, b] = places.all.map((place) => [...regionsIn(place)].sort());
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('asks nothing of an advisory requirement', () => {
    const doc = sheet('stages/common-gate.json');
    const own = { name: 'own', expr: 'GBW / 2' };
    const targetsWith = (kind: 'advisory' | 'spec'): readonly string[] => {
      const check = { id: 'more', kind, lhs: 'own', op: '>=' as const, rhs: '0' };
      const more = { equations: [...doc.equations, own], checks: [...doc.checks, check] };
      return opened({ ...doc, ...more }, 3).places.all[0].targets.map(({ left }) => left.expr);
    };
    expect(targetsWith('spec')).toContain('own');
    expect(targetsWith('advisory')).not.toContain('own');
  });

  /** How many values the equations leave open. */
  function chosenCount(): number {
    return places.problem.setBy.filter((sum) => sum < 0).length;
  }
});
