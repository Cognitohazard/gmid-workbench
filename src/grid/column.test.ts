import { describe, expect, it } from 'vitest';
import { lengthOf, numbersOf, Parts, storedPart, valueAt, type Part } from './column';

const POINTS = 101;
/** V_GS in steps of 16 mV. */
const along = Float64Array.from({ length: POINTS }, (_, k) => Number((k * 0.016).toFixed(3)));
const six = (v: number): number => Number(v.toPrecision(6));
/** Two rows of a current that rises by many decades, the second one ten times larger. */
const current = Float64Array.from({ length: 2 * POINTS }, (_, i) => {
  const x = (along[i % POINTS] - 0.5) / 0.035;
  return six((i < POINTS ? 1e-6 : 1e-5) * Math.log1p(Math.exp(x)) ** 2);
});

const isDrawn = ({ units }: Part): boolean => units.length > 0;
/** The bytes of the arrays of a part. */
const bytesOf = ({ units, full, from, sums }: Part): number =>
  [units, full, from, sums].reduce((n, a) => n + a.byteLength, 0);
/** A column with these parts, one after another. */
const columnOf = (...parts: Part[]): Parts => {
  const row = parts[0].along.length;
  const size = parts[0].sums.length * row;
  return new Parts(size, parts.length, row, (i) => ({ part: parts[i], bytes: 0 }));
};
/** Checks that every value of a part comes back to the last bit, and gives the part. */
function stored(values: Float64Array, x = along): Part {
  const part = storedPart(values, x);
  const column = columnOf(part);
  expect(lengthOf(column)).toBe(values.length);
  const back = numbersOf(column);
  const wrong = values.findIndex((v, i) => !Object.is(v, back[i]));
  expect(wrong < 0 ? 'none' : `${values[wrong]} came back as ${back[wrong]}`).toBe('none');
  return part;
}

describe('a column drawn along the last axis', () => {
  // A fixed sequence of numbers from 0 to 1, so that a failure repeats.
  let seed = 1;
  const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;

  it('gives back every number of a smooth curve, in fewer than 32 bits each', () => {
    const part = stored(current);
    expect(isDrawn(part)).toBe(true);
    expect(bytesOf(part) / current.length).toBeLessThan(2.5);
  });

  it('gives back numbers of any size', () => {
    for (let e = -290; e <= 290; e += 29)
      stored(current.map((v) => Number(`${v.toExponential().split('e')[0]}e${e}`)));
    // Noise falls by a hundred decades and more where there is almost no current.
    stored(Float64Array.from(along, (v) => six(1e-22 * 10 ** (-100 * (1.6 - v)))));
  });

  it('gives back curves that are not smooth', () => {
    const changes: Record<string, (v: number, i: number) => number> = {
      noise: (v) => v * (1 + 0.01 * (next() - 0.5)),
      'wrong points': (v) => (next() < 0.05 ? 2 * v : v),
      'a jump': (v, i) => (i % POINTS > 40 ? 1.02 * v : v),
      'zero at first': (v, i) => (i % POINTS < 30 ? 0 : v),
      'a change of sign': (v) => v - 1e-6,
      'missing points': (v) => (next() < 0.05 ? NaN : v),
      'random numbers': () => next() - 0.5,
      'a constant': () => 0.7,
      'nothing but zeros': () => 0,
      'zeros with a sign': () => -0,
      'numbers without an end': (v, i) => (i % 7 ? v : Infinity),
    };
    for (const change of Object.values(changes)) stored(current.map((v, i) => six(change(v, i))));
    stored(current.map((v) => -v));
  });

  it('gives back the powers of ten and their neighbours', () => {
    const near = [1, 1.00001, 9.99999, 0.999999];
    const values = Float64Array.from({ length: POINTS }, (_, k) =>
      Number(`${near[k % 4]}e${Math.floor(k / 4) - 12}`),
    );
    stored(values);
  });

  it('keeps every number in full where they have more digits, or a row has under three points', () => {
    const digits = current.map((v) => v * Math.SQRT2);
    expect(isDrawn(stored(digits))).toBe(false);
    expect(isDrawn(stored(Float64Array.of(1, 2, 3, 4), Float64Array.of(0, 1)))).toBe(false);
  });

  it('reads one point and any stretch of a column with several parts, in both forms', () => {
    const digits = current.map((v) => v * Math.SQRT2);
    const values = Float64Array.of(...current, ...digits);
    const column = columnOf(storedPart(current, along), storedPart(digits, along));
    for (const i of [0, 1, 50, 100, 101, 201, 7, 202, 403, 3])
      expect(valueAt(column, i)).toBe(values[i]);
    for (const [from, to] of [
      [0, POINTS],
      [POINTS, 2 * POINTS],
      [95, 110],
      [3, 4],
      [150, 350],
    ])
      expect(numbersOf(column, from, to)).toEqual(values.slice(from, to));
  });

  // Browsers and files hold tables in this form. Where this test fails, the form needs a new version, and
  // the arrays here stay as they are.
  it('reads the arrays that an earlier version stored', () => {
    const FULL = -128;
    const earlier: Part = {
      along: Float64Array.of(0.4, 0.41, 0.42, 0.43, 0.44, 0.45, 0.46, 0.47, 0.48, 0.49, 0.5, 0.51),
      units: Int8Array.of(
        ...[FULL, -62, FULL, FULL, -4, -11, -22, -35, -40, FULL, 101, FULL],
        ...[FULL, -57, -34, FULL, FULL, -22, FULL, FULL, FULL, -34, -57, FULL],
      ),
      full: Float32Array.of(
        ...[4.61519e-8, 7.66199e-8, 9.81329e-8, 3.8971e-7, 5.8848e-7],
        ...[-1.65e-16, -7.473e-17, -4.436e-17, 1.716e-17, 4.843e-17, 8.012e-17, 1.7831e-16],
      ),
      from: Uint32Array.of(0, 5, 12),
      sums: Uint32Array.of(2718165632, 3227319247),
    };
    const values = Float64Array.of(
      ...[4.61519e-8, 5.95776e-8, 7.66199e-8, 9.81329e-8, 1.25126e-7, 1.58777e-7],
      ...[2.0044e-7, 2.5165e-7, 3.14115e-7, 3.8971e-7, 4.80453e-7, 5.8848e-7],
      ...[-1.65e-16, -1.3499e-16, -1.0492e-16, -7.473e-17, -4.436e-17, -1.375e-17],
      ...[1.716e-17, 4.843e-17, 8.012e-17, 1.1229e-16, 1.45e-16, 1.7831e-16],
    );
    expect(numbersOf(columnOf(earlier))).toEqual(values);
  });

  it('refuses to read a row that does not give the stored values, and says so to its owner', () => {
    const part = storedPart(current, along);
    const units = part.units.map((u, i) => (i === POINTS + 3 ? u + 1 : u));
    const heard: unknown[] = [];
    const read = () => ({ part: { ...part, units }, bytes: 0 });
    const column = new Parts(2 * POINTS, 1, POINTS, read, (why) => heard.push(why));
    expect(valueAt(column, 3)).toBe(current[3]);
    expect(heard).toEqual([]);
    expect(() => valueAt(column, POINTS)).toThrow('Import the table again');
    expect(() => numbersOf(column)).toThrow('Import the table again');
    expect(heard).toHaveLength(2);
  });
});
