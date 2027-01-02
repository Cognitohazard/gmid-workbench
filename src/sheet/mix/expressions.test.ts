// Random expressions as straight lines, against their true numbers.

import { expect, it } from 'vitest';
import { createEngine, parse, scalarScope } from '../../expr';
import '../../device';
import type { Equation } from '../conditions';
import { NotWritten } from '../devicespan';
import { numbersFrom } from '../file/file.fixtures';
import type { Range } from '../span';
import type { Unknowns } from '../unknowns';
import { Amount } from './amounts';
import { Empty, Lines, numberLine, plusLine, type Line } from './lines';
import { fits } from './lines.fixtures';
import { Writer } from './writer';

/** A value in a range. It stands as its logarithm or as it is. */
interface Value {
  readonly range: Range;
  readonly isLog: boolean;
}

function valueIn(lines: Lines, { range, isLog }: Value): { amount: Amount; line: Line } {
  const line = lines.value(isLog ? [Math.log(range[0]), Math.log(range[1])] : range);
  const amount = new Amount(
    lines,
    isLog ? { range: [0, Infinity], ln: line } : { range, own: line },
  );
  return { amount, line };
}

const NOWHERE = { low: new Float64Array(0), high: new Float64Array(0) };
const at = ({ k, of }: Line, numbers: ReadonlyMap<number, number>): number | undefined => {
  let sum = k;
  for (const [value, times] of of) {
    const x = numbers.get(value);
    if (x === undefined) return undefined;
    sum += times * x;
  }
  return sum;
};
const { evaluate } = createEngine({});

it('hold the number of each expression', () => {
  const next = numbersFrom(1);
  const int = (n: number): number => Math.floor(next() * n);
  const pick = <T>(all: readonly T[]): T => all[int(all.length)];
  /** A random expression, and each part of it before it. */
  const made = (depth: number, names: readonly string[]): string[] => {
    if (depth <= 0 || next() < 0.12)
      return [next() < 0.75 ? pick(names) : pick(['1', '2', '0.5', '3', '0.1', '10'])];
    const [of, by] = [made(depth - 1, names), made(depth - 1, names)];
    const [a, b] = [of, by].map((parts) => parts[parts.length - 1]);
    const isOfTwo = next() < 0.7;
    const one = [`sqrt(${a})`, `(${a})^2`, `ln(${a})`, `atan(${a})`, `abs(${a})`, `exp(${a})`];
    const powers = [`(${a})^-1`, `(${a})^1.5`, `(${a})^-0.5`];
    const sums = [`(${a} + ${b})`, `(${a} - ${b})`, `(${a} * ${b})`, `(${a} / ${b})`];
    const above = (): string => `exp(${pick(names)})`;
    const ofDevices = [
      `pelgrom_vos(abs(${a}), abs(${b}), ${above()}, ${above()}, ${above()})`,
      `pelgrom_irel(abs(${a}), abs(${b}), ${above()}, 2, ${above()})`,
      `noise_rms(abs(${a}), exp(${b}), 1, 100, ${pick(['0.8', '1', '1.2'])})`,
    ];
    const pairs = [`max(${a}, ${b})`, `min(${a}, ${b})`, `par(${a}, ${b})`];
    const two = [...sums, ...sums, ...pairs, ...ofDevices];
    return isOfTwo ? [...of, ...by, pick(two)] : [...of, pick([...one, ...powers])];
  };
  const lost: string[] = [];
  let held = 0;
  for (let i = 0; i < 6000; i++) {
    const names = ['x', 'y', 'z'].slice(0, 1 + int(3));
    const parts = made(1 + int(4), names);
    const expr = parts[parts.length - 1];
    const values = names.map((): Value => {
      const isLog = next() < 0.5;
      const width = pick([0.02, 0.3, 2, 6]);
      const low = Math.max(pick([0, 1, 2, -1, 0.5, 3 * next(), -2 * next()]), isLog ? 0.05 : -2);
      return { isLog, range: [low, isLog ? low * Math.exp(width) : low + width] };
    });
    const numbers = (): Record<string, number> =>
      Object.fromEntries(
        names.map((name, k) => {
          const [low, high] = values[k].range;
          const part = pick([0, 1, next(), next()]);
          return [name, values[k].isLog ? low * (high / low) ** part : low + part * (high - low)];
        }),
      );
    /** The number of the expression, where each part of it has one. */
    const numberAt = (x: Record<string, number>): number | undefined => {
      let y: number | undefined;
      for (const part of parts) {
        y = evaluate(part, scalarScope(x)) as number;
        if (!(Math.abs(y) < 1e100)) return undefined;
      }
      return y;
    };
    const lines = new Lines();
    const own = values.map((value) => valueIn(lines, value));
    const read = (name: string): Amount | undefined => own[names.indexOf(name)]?.amount;
    let whole: Amount | undefined;
    try {
      const unknowns = { reading: () => ({}) } as unknown as Unknowns;
      whole = new Writer(lines, unknowns, NOWHERE, () => undefined).node(parse(expr), read);
    } catch (e) {
      if (e instanceof NotWritten) continue;
      if (!(e instanceof Empty)) throw new Error(expr, { cause: e });
    }
    for (let k = 0; k < 2; k++) {
      const x = numbers();
      const y = numberAt(x);
      if (y === undefined) continue;
      const fixed = new Map(
        own.map(({ line }, j): [number, number] => [
          [...line.of.keys()][0],
          values[j].isLog ? Math.log(x[names[j]]) : x[names[j]],
        ]),
      );
      const isAside = lines.aside.some((line) => (at(line, fixed) ?? 0) <= 1e-9);
      if (isAside) continue;
      if (whole && holds(lines, fixed, whole, y)) held++;
      else lost.push(`${expr} at ${JSON.stringify(x)} is ${y}`);
    }
  }
  expect(lost).toEqual([]);
  expect(held).toBeGreaterThan(5000);
});

function holds(lines: Lines, fixed: ReadonlyMap<number, number>, of: Amount, y: number): boolean {
  const isLog = of.sign !== 0 && !of.isStraight && Math.abs(y) > 1e-12;
  if (isLog && Math.sign(y) !== of.sign) return Math.abs(y) < 1e-6;
  let line: Line;
  try {
    line = isLog ? of.ln() : of.own();
  } catch (e) {
    if (e instanceof NotWritten) return true;
    throw e;
  }
  const number = isLog ? Math.log(Math.abs(y)) : y;
  const size = Math.max(1, Math.abs(number), ...[...line.of.values()].map(Math.abs));
  return fits(lines, fixed, [[plusLine(line, numberLine(number), -1), 1e-4 * size]]);
}

it.each<[string, string, Range, number]>([
  ['sqrt(x) - 1', '0', [1, 2], 1],
  ['sqrt(x) - 1', '0', [0.5, 1], 1],
  ['x^2', 'x', [1, 2], 1],
  ['(x - 4)*x', '0', [4, 9], 4],
  ['x - 4', '0', [4, 9], 4],
])('hold the solution of %s = %s at an end of its range', (left, right, range, x) => {
  for (const isLog of [true, false]) {
    const lines = new Lines();
    const ends: Range = isLog ? [Math.log(range[0]), Math.log(range[1])] : range;
    const unknowns = {
      reading: () => ({}),
      ofHalf: (id: string) => ({ id, sign: 1 }),
      circuit: { levels: new Map() },
      standsFor: () => ({ place: 0, isLog }),
      read: () => ({ value: range }),
      ln: () => ({ value: ends }),
    } as unknown as Unknowns;
    const writer = new Writer(lines, unknowns, NOWHERE, () => undefined);
    const said = (expr: string) => ({ said: { expr, at: '', binds: { x: 'p:x' } } });
    writer.equations([{ sides: [said(left), said(right)] } as unknown as Equation]);
    expect(lines.leftOut).toEqual([]);
    const line = isLog ? writer.unknown('p:x').ln() : writer.unknown('p:x').own();
    const [value] = line.of.keys();
    const isLeft = (y: number): boolean =>
      fits(lines, new Map([[value, isLog ? Math.log(y) : y]]), []);
    expect(isLeft(x)).toBe(true);
    expect(isLeft((range[0] + range[1]) / 2)).toBe(false);
  }
});
