// Whether straight lines hold some numbers, for the tests of what writes them.

import { LinearProgram } from '../../linearprogram';
import type { Line, Lines } from './lines';

/** Whether the lines have a solution where some values have these numbers, and where some lines are near zero. */
export function fits(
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
