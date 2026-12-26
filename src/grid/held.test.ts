import { afterEach, describe, expect, it } from 'vitest';
import { bytesKept, Held, keepAtMost } from './held';

const LIMIT = 2 ** 29;
afterEach(() => keepAtMost(LIMIT));

/** `n` things of 100 bytes each, and the names of those that were dropped. */
function things(n: number): { held: Held[]; dropped: number[] } {
  const dropped: number[] = [];
  const held = Array.from({ length: n }, (_, i) => new Held(() => dropped.push(i)));
  for (const h of held) h.grow(100);
  return { held, dropped };
}

describe('what the calculations keep', () => {
  it('goes from the one used longest ago on, until the rest fits', () => {
    keepAtMost(0);
    keepAtMost(400);
    const { held, dropped } = things(4);
    expect(dropped).toEqual([]);
    held[0].use();
    // The next bytes pass the limit, and a quarter of it becomes free.
    held[3].grow(1);
    expect(dropped).toEqual([1, 2]);
    expect(bytesKept()).toBe(201);
  });

  it('counts again what grows after it was dropped', () => {
    keepAtMost(0);
    keepAtMost(1000);
    const { held, dropped } = things(1);
    keepAtMost(0);
    expect([dropped, bytesKept()]).toEqual([[0], 0]);
    keepAtMost(1000);
    held[0].grow(50);
    expect(bytesKept()).toBe(50);
  });
});
