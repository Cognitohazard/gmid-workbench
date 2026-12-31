// A design beside a finished one: the same circuit, where typed values have numbers that differ a little. Every
// relation holds at the finished design, so the slopes of the relations there say how far each value moves
// (step.ts). Nothing is searched, and one set of slopes serves every change. Pure; zero DOM.

import type { Calculation, Pass, Trial } from './calculate';
import { beyondWires, holdsAt, type Solution } from './search';
import { steppedWith, trialOf, type Unknown } from './solvecontext';
import { foundBeside, slopesBeside, type Slopes, type Stepped } from './step';

/** Gives the finished design where some typed values have other numbers, by their paths. It gives nothing where the
 *  steps don't reach that design, and where something has no number there. The caller then calculates the sheet in
 *  full. Without other numbers, it gives the finished design with more exact values than a search leaves, so that the
 *  difference of two designs is not that of two tolerances. */
type Beside = (typed: Trial) => Pass | undefined;

/** The circuit of a finished design, for the steps beside it. */
interface Finished {
  /** Its solved values with other numbers for typed ones: all of them, and those that a search found. */
  readonly found: readonly Unknown[];
  readonly searched: readonly Unknown[];
  /** The circuit with these numbers, in the order of the searched values. */
  readonly circuit: Stepped<Pass>;
}

const isSearched =
  ({ order }: Calculation) =>
  ({ id }: Unknown): boolean =>
    order.sides.get(id)?.calculated === false;

/** The first calculation of the circuit starts from the finished design, so the changes that were calculated before
 *  leave no trace. */
function finishedWith({ report, foundAt, settings }: Solution, typed: Trial): Finished {
  const { pass: known } = report;
  const found = foundAt(typed);
  const searched = found.filter(isSearched(known.of));
  let last = known;
  const run = (trial: Trial): Pass => (last = known.of.run(trial, last, typed));
  return { found, searched, circuit: steppedWith(searched, settings, run) };
}

/** The slopes of the relations at a finished design. */
export interface FinishedSlopes {
  /** The values that a search found, by their paths. */
  readonly start: readonly number[];
  readonly searched: readonly Unknown[];
  readonly slopes: Slopes;
  /** The calculation with each of these values moved alone, in their order. */
  readonly moved: readonly Pass[];
  /** What each relation misses in a calculation. */
  readonly missesIn: Stepped<Pass>['missesIn'];
}

/** Undefined where a value was not found, or where the slopes give no single answer. */
export function slopesOf(solution: Solution): FinishedSlopes | undefined {
  const { pass: known } = solution.report;
  const { searched, circuit } = finishedWith(solution, {});
  const isAll = [...known.of.order.sides].every(
    ([id, { calculated }]) => calculated || searched.some((u) => u.id === id),
  );
  if (!isAll) return undefined;
  const start = searched.map(({ id }) => known.trial[id]);
  const passes: Pass[] = [];
  const at = (values: readonly number[]): Pass => {
    const pass = circuit.at(values);
    passes.push(pass);
    return pass;
  };
  const slopes = slopesBeside(start, { ...circuit, at });
  const { missesIn } = circuit;
  return slopes && { start, searched, slopes, moved: passes.slice(1), missesIn };
}

/** The designs beside the one that a solve found. Undefined where the steps don't end at that design itself. */
export function besideOf(solution: Solution): Beside | undefined {
  const of = slopesOf(solution);
  if (!of) return undefined;
  const { start, slopes } = of;
  const { pass: known } = solution.report;
  const { solveTolRel } = solution.settings;
  const own = trialOf(of.searched, slopes.own.map(Math.abs));
  const designAt = (from: readonly number[], typed: Trial) => {
    const { found, searched, circuit } = finishedWith(solution, typed);
    const beside = foundBeside(from, circuit, slopes);
    const isIn = (pass: Pass): boolean =>
      found.every((u) => !beyondWires(u, pass, solveTolRel)) &&
      searched.every((u) => holdsAt(u, pass, own, solveTolRel)) &&
      hasNumbersOf(known, pass);
    return beside && isIn(beside.at) ? beside : undefined;
  };
  const exact = designAt(start, {});
  return exact && ((typed) => designAt(exact.values, typed)?.at);
}

/** Whether everything that has a number in one calculation has one in another, with each transistor in its table. */
const hasNumbersOf = (known: Pass, { values, sized }: Pass): boolean =>
  known.values.every((x, cell) => x === undefined || values[cell] !== undefined) &&
  [...sized.values()].every(({ report }) => !report.outside?.length);
