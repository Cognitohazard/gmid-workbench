import { describe, expect, it } from 'vitest';
import { strongestPairs, type Pair } from './pairs';

const pairs = (rows: Record<string, Record<string, number>>): Pair[] =>
  Object.entries(rows).flatMap(([balance, row]) =>
    Object.entries(row).map(([value, moves]) => ({ balance, value, moves })),
  );

describe('which balance finds which value', () => {
  it('leaves no value with a balance that it hardly moves', () => {
    // A pair, its diode load and its output. The balance at the tail moves most with V(tail).
    const own = strongestPairs(
      pairs({
        mirror: { mir: 0.5, tail: 0.5 },
        output: { mir: 0.5, tail: 0.5, out: 0.03 },
        tail: { tail: 0.67, out: 0.01, mir: 0.01 },
      }),
    );
    expect(Object.fromEntries(own)).toEqual({ mirror: 'mir', output: 'out', tail: 'tail' });
  });

  it('gives as many balances a value as it can, before it looks at how much each value moves', () => {
    const own = strongestPairs(pairs({ a: { x: 1, y: 0.001 }, b: { x: 0.9 } }));
    expect(Object.fromEntries(own)).toEqual({ a: 'y', b: 'x' });
  });

  it('gives the best product for every order of the pairs', () => {
    // Each of the six ways to pair three with three, against the one that is found.
    const row = (i: number): Record<string, number> =>
      Object.fromEntries(['x', 'y', 'z'].map((v, k) => [v, (1.5 + Math.sin(7 * i + 3 * k)) / 3]));
    for (let i = 0; i < 40; i++) {
      const all = pairs({ a: row(i), b: row(i + 0.3), c: row(i + 0.7) });
      const of = (b: string, v: string): number =>
        all.find((p) => p.balance === b && p.value === v)!.moves;
      const ways = ['xyz', 'xzy', 'yxz', 'yzx', 'zxy', 'zyx'];
      const best = Math.max(...ways.map(([x, y, z]) => of('a', x) * of('b', y) * of('c', z)));
      for (const list of [all, [...all].reverse()]) {
        const own = strongestPairs(list);
        expect(own.size).toBe(3);
        expect([...own].reduce((p, [b, v]) => p * of(b, v), 1)).toBeCloseTo(best, 12);
      }
    }
  });
});
