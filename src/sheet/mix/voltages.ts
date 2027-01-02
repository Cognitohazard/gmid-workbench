// The voltages of all transistors of one place together. A node that follows from others has a wide range by itself,
// because each of the others can be at an end of its range there. But the drops from one supply to the other add up, and
// each transistor that conducts as it is drawn takes one of at least 0 V. So each voltage has less room. Pure; zero DOM.

import { LinearProgram } from '../../linearprogram';
import type { Range } from '../span';
import { Empty, within, type Line, type Lines } from './lines';

/** The three voltages of a transistor: V_DS, V_SB and V_GS. */
export type OfVolts<T> = readonly [vds: T, vsb: T, vgs: T];

/** A transistor with its voltages as lines. */
export interface Placed {
  readonly path: string;
  readonly volts: OfVolts<Line>;
  /** Whether V_DS can't be below zero. */
  readonly isForward: boolean;
}

/** How many steps the solver takes at most for one end of a range. */
const STEPS = 2_000;
/** What the solver rounds [V]. */
const ROUNDING = 1e-9;

/** What the voltages of each transistor can be, by its path. */
export function voltagesOf(
  lines: Lines,
  all: readonly Placed[],
): ReadonlyMap<string, OfVolts<Range>> {
  const program = new LinearProgram();
  const values = new Map<number, number>();
  const valueOf = (value: number): number => {
    let own = values.get(value);
    if (own === undefined) {
      own = program.addValue(lines.low[value], lines.high[value]);
      values.set(value, own);
    }
    return own;
  };
  for (const { volts, isForward } of all) {
    for (const { of } of volts) for (const value of of.keys()) valueOf(value);
    const [{ k, of }] = volts;
    if (!isForward || !of.size) continue;
    const row = program.addRow(k, false);
    for (const [value, times] of of) program.add(row, valueOf(value), -times);
  }
  /** The least that a line can be, times `side`. */
  const leastOf = ({ k, of }: Line, side: number): number => {
    for (const [value, times] of of) program.setGoal(valueOf(value), side * times);
    const { ending, prices } = program.solve(STEPS);
    const least = ending === 'best' ? program.leastWith(prices) : -Infinity;
    const isNone = ending === 'none' && program.leastWith(prices, false) > ROUNDING;
    for (const value of of.keys()) program.setGoal(valueOf(value), 0);
    if (isNone) throw new Empty();
    return least + side * k - ROUNDING;
  };
  const rangeOf = (line: Line): Range => {
    const own = lines.rangeOf(line);
    return line.of.size ? within([leastOf(line, 1), -leastOf(line, -1)], own) : own;
  };
  return new Map(
    all.map(({ path, volts: [vds, vsb, vgs] }) => [
      path,
      [rangeOf(vds), rangeOf(vsb), rangeOf(vgs)] as const,
    ]),
  );
}
