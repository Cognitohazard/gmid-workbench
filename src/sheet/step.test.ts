import { describe, expect, it } from 'vitest';
import { slopesAt, slopeTolerance, stepped, type Misses } from './step';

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
  const slopes = slopesAt(known, misses, tolerance);
  const found = slopes && stepped(known, (v) => (reads++, misses(v)), slopes, tolerance);
  return [found, reads];
}

describe('the solution of relations that changed by very little', () => {
  it('is found beside the known one in a few reads, far below the tolerance', () => {
    const [found, reads] = follow([1, 2], pair([1.002, 1.997], 0.05, 0.05));
    expect(found![0]).toBeCloseTo(1.002, 8);
    expect(found![1]).toBeCloseTo(1.997, 8);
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
    const [found, reads] = follow([1, 2], pair([1.002, 1.997], 0.7, 1.4));
    expect(found![0]).toBeCloseTo(1.002, 8);
    expect(found![1]).toBeCloseTo(1.997, 8);
    expect(reads).toBeLessThanOrEqual(10);
  });

  it('is found for a node that sits a few nV below its supply', () => {
    // The ratio of a leakage to the current of a transistor, which grows with its V_DS. The supply is 1 V.
    const off = 3e-9;
    const misses: Misses = ([x]) => (x < 1 ? [off / (1 - x) - 1] : undefined);
    const known = [1 - 1.0001 * off];
    const at = (forSlope: (x: number) => number) =>
      stepped(known, misses, slopesAt(known, misses, forSlope)!, tolerance);
    const [found] = at((x) => slopeTolerance(x, [0, 1], tolerance(x)))!;
    expect((1 - found) / off).toBeCloseTo(1, 6);
    // The slope over 1 mV is about 300,000 times smaller than the one at 3 nV.
    expect(at((x) => -tolerance(x))).toBeUndefined();
  });

  it('is left to a search where both relations have the same slopes', () => {
    const same: Misses = ([x, y]) => [x - 1.002 + (y - 1.997), 3 * (x - 1.002 + (y - 1.997))];
    expect(slopesAt([1, 2], same, tolerance)).toBeUndefined();
  });

  it('is left to a search where a value moves by more than 2 %', () => {
    expect(follow([1, 2], pair([1.019, 2], 0, 0))[0]![0]).toBeCloseTo(1.019, 5);
    expect(follow([1, 2], pair([1.03, 2], 0, 0))[0]).toBeUndefined();
  });

  it('is left to a search where a relation has no number or no slope', () => {
    const none: Misses = ([x]) => (x > 1.001 ? undefined : [x - 1.002]);
    expect(slopesAt([1.0005], none, tolerance)).toBeUndefined();
    const slopes = slopesAt([1], ([x]) => [x - 1.002], tolerance)!;
    expect(stepped([1], none, slopes, tolerance)).toBeUndefined();
    expect(slopesAt([1], () => [1], tolerance)).toBeUndefined();
  });
});
