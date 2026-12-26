import { describe, expect, it } from 'vitest';
import {
  bytesOf,
  isColumn,
  lengthOf,
  numbersOf,
  readsBack,
  storedColumn,
  valueAt,
  type Column,
  type Drawn,
} from './column';

const POINTS = 101;
/** V_GS in steps of 16 mV. */
const along = Float64Array.from({ length: POINTS }, (_, k) => Number((k * 0.016).toFixed(3)));
const six = (v: number): number => Number(v.toPrecision(6));
/** Two rows of a current that rises by many decades, the second one ten times larger. */
const current = Float64Array.from({ length: 2 * POINTS }, (_, i) => {
  const x = (along[i % POINTS] - 0.5) / 0.035;
  return six((i < POINTS ? 1e-6 : 1e-5) * Math.log1p(Math.exp(x)) ** 2);
});

const isDrawn = (column: Column): boolean => !(column instanceof Float64Array);
/** Checks that every value of a column comes back to the last bit, and gives the column. */
function stored(values: Float64Array, x = along): Column {
  const column = storedColumn(values, x);
  expect(lengthOf(column)).toBe(values.length);
  const back = numbersOf(column);
  const wrong = values.findIndex((v, i) => !Object.is(v, back[i]));
  expect(wrong < 0 ? 'none' : `${values[wrong]} came back as ${back[wrong]}`).toBe('none');
  return column;
}

describe('a column drawn along the last axis', () => {
  // A fixed sequence of numbers from 0 to 1, so that a failure repeats.
  let seed = 1;
  const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;

  it('gives back every number of a smooth curve, in fewer than 32 bits each', () => {
    const column = stored(current);
    expect(isDrawn(column)).toBe(true);
    expect(bytesOf(column) / current.length).toBeLessThan(2.5);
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

  it('stays as it is where numbers have more digits, or a row has under three points', () => {
    const digits = current.map((v) => v * Math.SQRT2);
    expect(storedColumn(digits, along)).toBe(digits);
    const short = Float64Array.of(1, 2, 3, 4);
    expect(storedColumn(short, Float64Array.of(0, 1))).toBe(short);
  });

  it('reads one point and a part of a column in both forms', () => {
    for (const values of [current, current.map((v) => v * Math.SQRT2)]) {
      const column = storedColumn(values, along);
      for (const i of [0, 1, 50, 100, 101, 201, 7]) expect(valueAt(column, i)).toBe(values[i]);
      for (const [from, to] of [
        [0, POINTS],
        [POINTS, 2 * POINTS],
        [95, 110],
        [3, 4],
      ])
        expect(numbersOf(column, from, to)).toEqual(values.slice(from, to));
    }
  });

  // Browsers hold tables in this form. Where this test fails, the stored record needs a new version
  // (web/src/devstore.ts), and the arrays here stay as they are.
  it('reads the arrays that an earlier version stored', () => {
    const FULL = -128;
    const earlier: Drawn = {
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
      sums: Uint32Array.of(3065066447, 1421776463),
    };
    const values = Float64Array.of(
      ...[4.61519e-8, 5.95776e-8, 7.66199e-8, 9.81329e-8, 1.25126e-7, 1.58777e-7],
      ...[2.0044e-7, 2.5165e-7, 3.14115e-7, 3.8971e-7, 4.80453e-7, 5.8848e-7],
      ...[-1.65e-16, -1.3499e-16, -1.0492e-16, -7.473e-17, -4.436e-17, -1.375e-17],
      ...[1.716e-17, 4.843e-17, 8.012e-17, 1.1229e-16, 1.45e-16, 1.7831e-16],
    );
    expect(isColumn(earlier, 24)).toBe(true);
    expect(numbersOf(earlier)).toEqual(values);
  });

  it('refuses to read a row that does not give the stored values', () => {
    const column = storedColumn(current, along) as Drawn;
    const units = column.units.map((u, i) => (i === POINTS + 3 ? u + 1 : u));
    const changed = { ...column, units };
    expect(valueAt(changed, 3)).toBe(current[3]);
    expect(() => valueAt(changed, POINTS)).toThrow('Import the table again');
    expect(() => numbersOf(changed)).toThrow('Import the table again');
    expect([column, changed, current].map(readsBack)).toEqual([true, false, true]);
  });

  it('is told from anything else that a browser can hold', () => {
    const column = storedColumn(current, along) as Drawn;
    expect([column, current].map((c) => isColumn(c, 2 * POINTS))).toEqual([true, true]);
    expect([column, current].map((c) => isColumn(c, POINTS))).toEqual([false, false]);
    const { from, full, units } = column;
    const others = [
      undefined,
      {},
      { ...column, sums: undefined },
      { ...column, units: units.slice(1) },
      { ...column, full: full.slice(1) },
      { ...column, from: Uint32Array.of(0, from[2] + 1, from[2]) },
    ];
    for (const other of others) expect(isColumn(other, 2 * POINTS)).toBe(false);
  });

  it('gives the same numbers after the browser has copied it', () => {
    const column = structuredClone(storedColumn(current, along));
    expect(numbersOf(column)).toEqual(current);
  });
});
