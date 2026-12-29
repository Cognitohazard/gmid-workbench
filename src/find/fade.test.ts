// How far the mark of a feasible range goes beyond its end, for shares that are known by hand.

import { describe, expect, it } from 'vitest';
import { DRAWN, fadeFrom, partWay, WITH_NUMBER, type Share } from './fade';
import type { Scale } from './places';

/** Places that are thousandths of a value. */
const even: Scale = { at: (v) => v * 1000, value: (n) => n / 1000, ratios: false };
/** Places that are steps of 0.1 % in ratio. */
const ratios: Scale = {
  at: (v) => Math.log(v) / Math.log(1.001),
  value: (n) => 1.001 ** n,
  ratios: true,
};

/** The mark beyond the place 1000 over the 10000 places of a range, with the places that were compared. */
function fade(
  shareAt: (n: number) => number | undefined,
  {
    from = 1000,
    to = 10000,
    scale = even,
    known = [] as Share[],
    whole = 10000,
    goals = WITH_NUMBER,
  } = {},
) {
  const asked: number[] = [];
  const got = fadeFrom(
    { n: from, share: shareAt(from)! },
    to,
    scale,
    (n) => {
      asked.push(n);
      return shareAt(n);
    },
    known,
    goals,
    { apart: (a, b) => Math.abs(a - b), whole },
  );
  return { got, asked, end: got[got.length - 1] };
}
/** The place where the borderline part ends. */
const borderlineTo = ({ got }: ReturnType<typeof fade>) => got.filter((s) => s.share < 1).pop()!.n;

describe('the mark beyond the end of a feasible range', () => {
  it('ends at twice the table error, after three comparisons where the miss is a straight line', () => {
    // The share grows by 1 in each 500 places, and is 0 at the place 1000.
    const line = fade((n) => (n - 1000) / 500);
    expect(line.asked).toHaveLength(3);
    expect(borderlineTo(line)).toBeGreaterThan(1489);
    expect(borderlineTo(line)).toBeLessThan(1500);
    expect(line.end.n).toBeGreaterThan(1900);
    expect(line.end.n).toBeLessThanOrEqual(2000);
    expect(line.got[0]).toEqual({ n: 1000, share: 0 });
  });

  it('goes to the lower side in the same way', () => {
    const line = fade((n) => (5000 - n) / 500, { from: 5000, to: 0 });
    expect(line.asked).toHaveLength(3);
    expect(borderlineTo(line)).toBeLessThan(4511);
    expect(borderlineTo(line)).toBeGreaterThan(4500);
    expect(line.got.map((s) => s.n)).toEqual(line.got.map((s) => s.n).sort((a, b) => b - a));
  });

  it('reads the margin of the last value that passes as a share below 0, and starts at 0', () => {
    const line = fade((n) => (n - 1000.5) / 500);
    expect(line.got[0].share).toBe(0);
    expect(borderlineTo(line)).toBeGreaterThan(1489);
    expect(borderlineTo(line)).toBeLessThanOrEqual(1500);
  });

  it('compares again where the error grows on the way', () => {
    // The miss is a straight line, and its error is three times as large 1000 places further.
    const grows = fade((n) => (n - 1000) / 500 / (1 + (2 * (n - 1000)) / 1000));
    // The share is 1 where (n - 1000)/500 = 1 + (n - 1000)/500, so it never gets there.
    expect(grows.end).toMatchObject({ n: 10000 });
    expect(grows.end.share).toBeLessThan(1);
    // With an error that grows a little, the borderline part still ends within 2 % of the share.
    const some = (n: number) => (n - 1000) / 500 / (1 + (0.4 * (n - 1000)) / 1000);
    const little = fade(some);
    expect(some(borderlineTo(little))).toBeGreaterThan(0.98);
    expect(little.asked.length).toBeLessThanOrEqual(6);
  });

  it('follows another requirement that fails on the way', () => {
    const two = (n: number) => Math.max((n - 1000) / 500, (n - 1300) / 20);
    const got = fade(two);
    // The second one fails from 1300 on, and the share is 1 at 1320 and 2 at 1340.
    expect(borderlineTo(got)).toBeGreaterThan(1280);
    expect(borderlineTo(got)).toBeLessThanOrEqual(1320);
    const [before, end] = got.got.slice(-2);
    const gone = before.n + ((2 - before.share) / (end.share - before.share)) * (end.n - before.n);
    expect(gone).toBeGreaterThan(1310);
    expect(gone).toBeLessThan(1360);
    expect(got.asked.length).toBeLessThanOrEqual(9);
  });

  it('ends with its last share where the design has no answer beyond, and never reads that as a miss', () => {
    const got = fade((n) => (n > 1300 ? undefined : (n - 1000) / 500));
    expect(got.end.n).toBeLessThanOrEqual(1300);
    expect(got.end.n).toBeGreaterThan(1200);
    expect(got.end.share).toBeCloseTo((got.end.n - 1000) / 500, 12);
  });

  it('ends at the end of the range', () => {
    const got = fade((n) => (n - 1000) / 500, { to: 1400 });
    expect(got.end).toEqual({ n: 1400, share: 0.8 });
  });

  it('is empty where it is thinner than a pixel, where one step misses clearly, and without an answer', () => {
    const thin = fade((n) => (n - 1000) / 5);
    expect(thin.got).toEqual([]);
    expect(thin.asked).toEqual([1001]);
    expect(fade((n) => (n - 1000) * 3).got).toEqual([]);
    expect(fade((n) => (n > 1000 ? undefined : 0)).got).toEqual([]);
    expect(fade(() => 0, { to: 1000 }).got).toEqual([]);
  });

  it('uses the comparisons that are known, and starts beside a value that has no whole place', () => {
    const line = (n: number) => (n - 1000) / 500;
    const known = [1001, 1495, 1950].map((n) => ({ n, share: line(n) }));
    expect(fade(line, { known }).asked).toEqual([]);
    expect(fade(line, { from: 1000.4 }).asked[0]).toBe(1001);
  });

  it('is as wide as the range where the miss is the same everywhere', () => {
    const share = (n: number): number => (n === 5000 ? 0.5 : 0.5 + 1e-14);
    const known = [0, 2500, 4999, 5001, 7500, 10000].map((n) => ({ n, share: share(n) }));
    const [down, up] = [0, 10000].map((to) => {
      const beyond = known.filter(({ n }) => n < 5000 === to < 5000);
      return fade(share, { from: 5000, to, known: beyond });
    });
    expect(down.got.map(({ n }) => n)).toEqual([5000, 4999, 2500, 0]);
    expect(up.got.map(({ n }) => n)).toEqual([5000, 5001, 7500, 10000]);
    expect([...down.asked, ...up.asked]).toEqual([]);
  });

  it('starts at a value that misses by more than the error, where no value passes', () => {
    // The share is 1.5 at the place 1000, and 2 at the place 1250.
    const line = fade((n) => 1.5 + (n - 1000) / 500);
    expect(line.got[0]).toEqual({ n: 1000, share: 1.5 });
    expect(line.end.share).toBeGreaterThan(1.8);
    expect(line.end.share).toBeLessThanOrEqual(2);
    expect(line.asked).toHaveLength(2);
  });

  it('takes fewer comparisons where it is only drawn', () => {
    const line = fade((n) => (n - 1000) / 500, { goals: DRAWN });
    expect(line.asked).toHaveLength(2);
    expect(line.end.share).toBeGreaterThan(1.6);
    expect(line.end.share).toBeLessThanOrEqual(2);
  });

  it('follows a straight line on a scale of ratios', () => {
    // The share grows by 1 for each 20 % of the value 2.
    const at2 = Math.ceil(ratios.at(2));
    const share = (n: number) => (ratios.value(n) - 2) / 0.4;
    const got = fade(share, { from: at2, to: 4000, scale: ratios, whole: 4000 });
    expect(share(borderlineTo(got))).toBeGreaterThan(0.98);
    expect(got.end.share).toBeGreaterThan(1.8);
    expect(got.asked.length).toBeLessThanOrEqual(5);
    expect(ratios.value(partWay(ratios, ratios.at(1), ratios.at(4), 0.5))).toBeCloseTo(2, 9);
  });
});
