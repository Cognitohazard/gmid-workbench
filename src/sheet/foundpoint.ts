// A design at the operating point that its sizing run found. The run gives every value that was searched, so the
// circuit is calculated once there and nothing is searched again. Pure; zero DOM.

import { nodeOfName } from '../expr';
import { circuitOfSheet, type SheetCircuit } from '../smallsignal/sheet';
import { Calculation, type Pass } from './calculate';
import { wireAt } from './flat';
import { searchedCircuit, type HeldDesign, type Tables } from './held';
import { DEFAULT_SETTINGS } from './settings';
import { relationSides } from './solvecontext';
import { PATH_SEP, solvedValuesIn, type SheetResult } from './types';

/** The values that the searches of a circuit find, by path. */
export const searchedIn = ({ order }: Calculation): string[] =>
  [...order.sides].flatMap(([id, { calculated }]) => (calculated ? [] : [id]));

/** What the relation of each of these values misses in a calculation. Undefined where one has no number. */
export function missesIn(pass: Pass, ids: readonly string[]): readonly number[] | undefined {
  const misses = ids.map((id) => {
    const { lhs = NaN, rhs = NaN } = relationSides(pass, { id });
    return lhs - rhs;
  });
  return misses.every(Number.isFinite) ? misses : undefined;
}

/** How far a value may be off the one that meets its relation, as the searches have it (solveTolRel). */
export const toleranceOf = (value: number): number =>
  DEFAULT_SETTINGS.solveTolRel * (Math.abs(value) || 1);

/** A design calculated at the values that a run of it found, which is its sizing run where none is given. A voltage
 *  of a node is one of them by the name of the node, also where the run got it from other quantities. `set` and
 *  `tables` are those of the run. */
export function foundPoint(
  design: HeldDesign,
  run: Pick<SheetResult, 'solved' | 'blocks' | 'nodes'> = design.sized,
  set: Readonly<Record<string, number>> = {},
  tables?: Tables,
): Pass {
  const calculation = new Calculation(searchedCircuit(design, set, tables));
  const { levels } = calculation.circuit.tree;
  const solved = solvedValuesIn(run);
  const known = searchedIn(calculation).flatMap((id): [string, number][] => {
    const from = id.lastIndexOf(PATH_SEP) + 1;
    const level = levels.get(id.slice(0, from));
    const node = level && nodeOfName(id.slice(from));
    const value = node ? run.nodes?.levels[wireAt(level, node)]?.level : solved[id];
    return value === undefined ? [] : [[id, value]];
  });
  return calculation.run(Object.fromEntries(known));
}

/** The conductances of a held design at the operating point that `run` found. Undefined where one is not known. */
export function conductancesOf(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  run: Pick<SheetResult, 'solved' | 'blocks' | 'nodes'>,
  tables?: Tables,
): SheetCircuit | undefined {
  const of = circuitOfSheet(foundPoint(design, run, set, tables));
  return 'kind' in of ? undefined : of;
}
