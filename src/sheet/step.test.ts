import { describe, expect, it } from 'vitest';
import { slopesAt, stepped, type Misses } from './step';

/** A tolerance of 1e-6 of the size of a value. */
const tolerance = (x: number): number => 1e-6 * Math.abs(x);

/** Two values with one relation each, whose solution is `at`. The first moves the relation of the second by
 *  `ab` times what the second does, and the second that of the first by `ba` times. */
const pair =
  (at: readonly [number, number], ab: number, ba: number): Misses =>
  ([x, y]) => {
    const [dx, dy] = [x - at[0], y - at[1]];
    return [dx + ba * dy + dx * dx, 3 * (dy + ab * dx)];
  };

/** The solution beside `known` with the slopes there, and how often the relations are read for it. */
function follow(known: readonly number[], misses: Misses): [readonly number[] | undefined, number] {
  let reads = 0;
  const slopes = slopesAt(known, misses, tolerance)!;
  const found = stepped(known, (v) => (reads++, misses(v)), slopes, tolerance);
  return [found, reads];
}

describe('the solution of relations that changed by very little', () => {
  it('is found beside the known one in a few reads', () => {
    const [found, reads] = follow([1, 2], pair([1.002, 1.997], 0.05, 0.05));
    expect(found![0]).toBeCloseTo(1.002, 5);
    expect(found![1]).toBeCloseTo(1.997, 5);
    expect(reads).toBeLessThanOrEqual(6);
  });

  it('is read where it is found, so that the last read belongs to it', () => {
    const misses = pair([1.002, 1.997], 0.05, 0.05);
    let last: readonly number[] = [];
    const slopes = slopesAt([1, 2], misses, tolerance)!;
    const found = stepped([1, 2], (v) => misses((last = v)), slopes, tolerance);
    expect(found).toBe(last);
  });

  it('is found where each value moves the relation of the other as much as its own', () => {
    // The tail and the mirror node of an OTA carry the same current.
    const [found, reads] = follow([1, 2], pair([1.002, 1.997], 0.7, -1.4));
    expect(found![0]).toBeCloseTo(1.002, 5);
    expect(found![1]).toBeCloseTo(1.997, 5);
    expect(reads).toBeLessThanOrEqual(6);
  });

  it('is left to a search where the slopes do not tell the values apart', () => {
    // Both relations read the first value alone.
    expect(slopesAt([1, 2], ([x]) => [x - 1, 3 * (x - 1)], tolerance)).toBeUndefined();
  });

  it('leaves each relation within what its values can be off', () => {
    const misses = pair([1.002, 1.997], 0.7, -1.4);
    const slopes = slopesAt([1, 2], misses, tolerance)!;
    // By the slopes 1 and -1.4 of the first relation, with tolerances of 1e-6 and 2e-6.
    expect(slopes.within[0]).toBeCloseTo(1 + 1.4 * 2, 2);
    const at = stepped([1, 2], misses, slopes, tolerance)!;
    misses(at)!.forEach((miss, i) =>
      expect(Math.abs(miss)).toBeLessThanOrEqual(slopes.within[i] * tolerance(at[i])),
    );
  });

  it('is left to a search where a value moves by more than 2 %', () => {
    expect(follow([1, 2], pair([1.019, 2], 0, 0))[0]![0]).toBeCloseTo(1.019, 5);
    expect(follow([1, 2], pair([1.03, 2], 0, 0))[0]).toBeUndefined();
  });

  it('is left to a search where a relation has no number or no slope', () => {
    const none: Misses = ([x]) => (x > 1.001 ? undefined : [x - 1.002]);
    expect(slopesAt([1.0005], none, tolerance)).toBeUndefined();
    expect(stepped([1], none, slopesAt([0.9], none, tolerance)!, tolerance)).toBeUndefined();
    expect(slopesAt([1], () => [1], tolerance)).toBeUndefined();
  });
});
