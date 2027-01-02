// The conditions and the targets of a sheet as straight lines, against finished designs of it.

import { describe, expect, it } from 'vitest';
import { widthInvariant } from '../../derive';
import { LinearProgram } from '../../linearprogram';
import { loadLibrary, table } from '../library.fixtures';
import type { Pass } from '../calculate';
import { roomsOf } from '../cut';
import { NotWritten, type Device } from '../devicespan';
import type { LinedSheet } from '../lines';
import { openConditions } from '../opensheet';
import { finished, openedIn, saidIn } from '../opensheet.fixtures';
import { readerOf } from '../requirements.fixtures';
import type { SaidAt } from '../unknowns';
import { Lines, numberLine, plusLine, type Line } from './lines';
import { Writer, type Mixed } from './writer';

/** Each number of a design counts as this exact, relative to its size. The current of a transistor is the product of two
 *  curves of the table for one reader and a column of it for another one. */
const EXACT = 1e-3;

/** The lines of a sheet with its typed values open, with the numbers that a finished design gives the values in them. Each
 *  value to find lies `around` its number in the design. */
function linesOf(pass: Pass, said: readonly SaidAt[], around: number) {
  const made = openConditions(pass.of.circuit, said, openedIn(pass.of.circuit));
  if ('why' in made) throw new Error(made.why);
  const { written, problem, names, placeOf } = made;
  const { unknowns } = written;
  const numberOf = pass.of.numbersIn(pass);
  const place = placeOf(numberOf)!;
  const lines = new Lines();
  const numbers = new Map<number, number>();
  const pinned = (x: number): Line => {
    const line = lines.value([x - Math.min(around, 5), x + Math.min(around, 5)]);
    numbers.set([...line.of.keys()][0], x);
    return line;
  };
  // A transistor has the quantities of its table at the voltages of the design.
  const at = { ...unknowns.reading(place, place), isBeside: true };
  const mixOf = (dev: Device): Mixed | undefined => {
    const [low, high] = unknowns.spans.lnCurrent(dev, at).value;
    if (!Number.isFinite(low)) return undefined;
    const density = (low + high) / 2;
    const own = new Map<string, Line | undefined>();
    const read = (of: ReadonlyMap<string, number>): Line | undefined => {
      const sum = [...of].reduce((x, [name, times]) => {
        const [a, b] = unknowns.spans.atTableWidth(dev, name, at).value;
        return x + (times * (a + b)) / 2;
      }, 0);
      if ([...of.keys()].every(widthInvariant)) return pinned(sum);
      return sum > 0 ? pinned(Math.log(sum / dev.W0) - density) : undefined;
    };
    return {
      density: pinned(density),
      of: (names) => {
        const key = [...names].join();
        if (!own.has(key)) own.set(key, read(names));
        return own.get(key);
      },
    };
  };
  const room = roomsOf(problem, 1e-3)()!;
  const box = {
    low: room.low.map((x, i) => Math.max(x, place[i] - around)),
    high: room.high.map((x, i) => Math.min(x, place[i] + around)),
  };
  const writer = new Writer(lines, unknowns, box, mixOf);
  writer.equations(written.equations);
  for (const id of names) {
    const by = unknowns.standsFor(id);
    if (!('place' in by)) continue;
    const own = writer.unknown(id);
    const [value] = (by.isLog ? own.ln() : own.own()).of.keys();
    const x = numberOf(id)!;
    if (value !== undefined) numbers.set(value, by.isLog ? Math.log(Math.abs(x)) : x);
  }
  return { lines, writer, numbers };
}

/** Whether the lines have a solution where some values have these numbers, and where some lines are near zero. */
function fits(
  { low, high, rows }: Lines,
  numbers: ReadonlyMap<number, number>,
  near: readonly (readonly [line: Line, by: number])[],
): boolean {
  const program = new LinearProgram();
  low.forEach((least, i) => {
    const x = numbers.get(i);
    const [a, b] = x === undefined ? [least, high[i]] : [x - 1e-7, x + 1e-7];
    program.addValue(a, b);
  });
  const add = ({ k, of }: Line, times: number, room: number, isEquation = false): void => {
    const size = Math.max(...[...of.values()].map(Math.abs));
    const row = program.addRow((room - times * k) / size, isEquation);
    for (const [value, n] of of) program.add(row, value, (times * n) / size);
  };
  for (const { line, isEquation } of rows) add(line, 1, isEquation ? 0 : 1e-7, isEquation);
  for (const [line, by] of near) {
    if (!line.of.size && Math.abs(line.k) > by) return false;
    if (line.of.size) for (const times of [1, -1]) add(line, times, by);
  }
  return program.solve(20_000).ending === 'best';
}

/** An expression as a line, or its logarithm where it has one, less the number that the design gives it. */
function offFrom(
  writer: Writer,
  one: SaidAt,
  x: number,
): readonly [line: Line, size: number] | undefined {
  try {
    const made = writer.expression(one);
    const isLog = made.sign !== 0 && !made.isStraight;
    const number = { k: isLog ? -Math.log(Math.abs(x)) : -x, of: new Map() };
    return [plusLine(isLog ? made.ln() : made.own(), number), isLog ? 1 : Math.abs(x) || 1];
  } catch (e) {
    if (e instanceof NotWritten) return undefined;
    throw e;
  }
}

describe('a sheet as straight lines', () => {
  const offs = (pass: Pass, doc: LinedSheet, around: number) => {
    const said = saidIn(pass, doc);
    const read = readerOf(pass);
    const { lines, writer, numbers } = linesOf(pass, said, around);
    expect(writer.leftOut).toEqual([]);
    expect(fits(lines, numbers, [])).toBe(true);
    const all = said.flatMap((one) => {
      const x = read(one);
      return x === undefined ? [] : [{ one, off: offFrom(writer, one, x) }];
    });
    expect(all.length).toBeGreaterThan(0);
    const near = all.flatMap(({ one, off }) => (off ? [{ expr: one.expr, off }] : []));
    const fitsWith = (of: typeof near, by: number): boolean =>
      fits(
        lines,
        numbers,
        of.map(({ off: [line, size] }) => [plusLine(line, numberLine(by * size)), EXACT * size]),
      );
    expect(fitsWith(near, 0)).toBe(true);
    return {
      missing: all.flatMap(({ one, off }) => (off ? [] : [one.expr])),
      fitting: (by: number) => near.filter((one) => fitsWith([one], by)).map(({ expr }) => expr),
    };
  };

  it.each(loadLibrary())('holds each number of a design over wide ranges: $file', ({ doc }) => {
    const { pass } = finished(doc, table, undefined, {});
    const { missing } = offs(pass, doc, Infinity);
    // An expression can have no end over ranges that are this wide. Narrower ones then give it its lines.
    expect(missing.length).toBeLessThanOrEqual(4);
  });

  it.each(loadLibrary())('holds them alone over ranges around the design: $file', ({ doc }) => {
    const { pass } = finished(doc, table, undefined, {});
    const { missing, fitting } = offs(pass, doc, 1e-4);
    expect(missing).toEqual([]);
    // No other number of an expression fits the same voltages and currents.
    for (const by of [0.5, -0.5]) expect(fitting(by)).toEqual([]);
  });
});
