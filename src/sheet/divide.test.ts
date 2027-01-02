import { describe, expect, it } from 'vitest';
import { divide, halvesAt, type Ranges } from './divide';

const rangesOf = (...of: readonly (readonly [number, number])[]): Ranges => ({
  low: Float64Array.from(of, ([low]) => low),
  high: Float64Array.from(of, ([, high]) => high),
});

describe('the halves of some ranges', () => {
  it('meet at the place, and the other values keep their ranges', () => {
    const whole = rangesOf([0, 1], [2, 4]);
    const [below, above] = halvesAt(whole, 1, 2.5);
    expect(below).toEqual(rangesOf([0, 1], [2, 2.5]));
    expect(above).toEqual(rangesOf([0, 1], [2.5, 4]));
    expect(whole).toEqual(rangesOf([0, 1], [2, 4]));
  });
});

describe('a search that divides ranges', () => {
  /** Looks for the places where x² = 2, down to ranges of a given width. */
  const searched = (width: number, most: number) => {
    const open = [rangesOf([-4, 4])];
    const found: Ranges[] = [];
    let count = 0;
    const goOn = (until: number): void =>
      divide(open, {
        take: (all) => all.pop()!,
        partsOf: (one) => {
          count++;
          const [low, high] = [one.low[0], one.high[0]];
          const isIn =
            Math.max(low ** 2, high ** 2) >= 2 &&
            (low * high < 0 || Math.min(low ** 2, high ** 2) <= 2);
          if (!isIn) return [];
          if (high - low > width) return halvesAt(one, 0, (low + high) / 2);
          found.push(one);
          return [];
        },
        isEnough: () => count >= until,
      });
    goOn(most);
    return { open, found, goOn, count: () => count };
  };

  it('finds every place, and its list is empty then', () => {
    const { open, found } = searched(1e-6, Infinity);
    expect(open).toEqual([]);
    expect(found.map(({ low }) => low[0]).sort()).toEqual([
      expect.closeTo(-Math.SQRT2, 5),
      expect.closeTo(Math.SQRT2, 5),
    ]);
  });

  it('stops by a count and goes on from there to the same answer', () => {
    const whole = searched(1e-6, Infinity);
    const inParts = searched(1e-6, 7);
    expect(inParts.count()).toBe(7);
    expect(inParts.open.length).toBeGreaterThan(0);
    inParts.goOn(Infinity);
    expect(inParts.found).toEqual(whole.found);
    expect(inParts.count()).toBe(whole.count());
  });
});
