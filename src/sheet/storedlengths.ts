// Finds a length from an exact target, together with what the target rests on. A length is one that the tables store,
// because a number between two of them is an estimate. So at each stored length, the sheet is the one with this length
// typed. The searches that the target rests on run there, in the order in which each reads only what is known, and the
// target is then read. Pure; zero DOM.

import { searchPlan } from './graph';
import { lengthsTriedIn } from './lengths';
import { voltagesOf, type PointVoltages } from './severalpoints';
import {
  agreesAtLength,
  evaluate,
  relationSides,
  type SolveContext,
  type Unknown,
} from './solvecontext';
import type { Range } from './span';
import type { SearchEnd } from './states';
import type { FoundTogether } from './together';
import type { NoConditions } from './conditions';

/** How far around a length its range goes, as a part of it. */
const AROUND = 1e-9;

/** One solution of the searches at a stored length, with the two sides of the target there. */
interface At {
  readonly point: PointVoltages;
  readonly lhs: number;
  readonly rhs: number;
  readonly isMet: boolean;
}

/** What a stored length gives. */
interface Trial {
  readonly length: number;
  /** Its solutions, the one with the highest value of the target first. */
  readonly all: readonly At[];
  /** Whether these are all of them, except where a current jumps over its balance. The tables can hold a solution close
   *  to such a length. */
  readonly isKnown: boolean;
  readonly isAll: boolean;
}

export interface FoundAtLengths extends FoundTogether {
  /** The target at each stored length where it has a number, for the solution that comes the closest to it. */
  readonly tried: readonly SearchEnd[];
  /** The stored lengths where it was read. */
  readonly lengths: readonly number[];
  /** The two stored lengths between which the target holds, where it holds at none (betweenIn). */
  readonly around?: readonly [SearchEnd, SearchEnd];
}

/** What one search finds, for the params `names`. The params `later` are still to be found. */
export type FindTogether = (
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
) => FoundTogether | NoConditions;

/** The length among some params that are found together. Undefined where there is none, or several. */
export function lengthAmong(members: readonly Unknown[]): Unknown | undefined {
  const [length, more] = members.filter(({ range }) => range.quantity === 'l');
  return more ? undefined : length;
}

/** Reads the target of the length `u` at the stored lengths in a range. The params `names` are the length and those that
 *  the target rests on and that depend on the length. Each length is read once. */
export function targetAtLengths(
  ctx: SolveContext,
  u: Unknown,
  names: readonly string[],
  later: readonly string[],
  find: FindTogether,
): (range: Range) => FoundAtLengths | NoConditions {
  const steps = searchPlan(
    ctx.run.circuit.graph,
    names.filter((name) => name !== u.id),
  );
  const read = new Map<number, Trial>();
  return (range) => {
    const trials: Trial[] = [];
    for (const length of lengthsTriedIn(ctx.run.circuit, u.id, range)) {
      const trial = read.get(length) ?? trialAt(ctx, u, length, steps, later, find);
      if ('why' in trial) return trial;
      read.set(length, trial);
      trials.push(trial);
    }
    return {
      points: trials.flatMap(({ all }) =>
        all.flatMap(({ isMet, point }) => (isMet ? [point] : [])),
      ),
      isAll: trials.every(({ isAll }) => isAll),
      tried: trials.flatMap(({ length: x, all }): SearchEnd[] => {
        const [closest] = [...all].sort((a, b) => Math.abs(aboveOf(a)) - Math.abs(aboveOf(b)));
        return closest ? [{ x, lhs: closest.lhs, rhs: closest.rhs }] : [];
      }),
      lengths: trials.map(({ length }) => length),
      ...betweenIn(trials),
    };
  };
}

/** The solutions of the searches `steps` at one length. */
function trialAt(
  ctx: SolveContext,
  u: Unknown,
  length: number,
  steps: readonly (readonly string[])[],
  later: readonly string[],
  find: FindTogether,
): Trial | NoConditions {
  const by = AROUND * length;
  const own: PointVoltages = new Map([[u.id, { at: length, low: length - by, high: length + by }]]);
  let points = [own];
  let isAll = true;
  let isKnown = true;
  for (const [i, names] of steps.entries()) {
    const next = [...steps.slice(i + 1).flat(), ...later];
    const before = points;
    points = [];
    for (const point of before) {
      const found = find({ ...ctx, at: { ...ctx.at, ...voltagesOf(point) } }, names, next);
      if ('why' in found) return found;
      isAll &&= found.isAll;
      isKnown &&= found.isAllButJumps ?? found.isAll;
      points.push(...found.points.map((more) => new Map([...point, ...more])));
    }
  }
  const all = points.flatMap((point): At[] => {
    const pass = evaluate(ctx, { ...ctx.at, ...voltagesOf(point) });
    const { lhs, rhs } = relationSides(pass, u);
    if (lhs === undefined || rhs === undefined) return [];
    return [{ point, lhs, rhs, isMet: agreesAtLength(pass, u) }];
  });
  // A search that finds a voltage at which the target has no number leaves this length open.
  if (steps.length && all.length < points.length) isKnown = false;
  return {
    length,
    all: all.sort((a, b) => aboveOf(b) - aboveOf(a)),
    isKnown,
    isAll: isAll && isKnown,
  };
}

/** The two neighbours between which the target of one solution goes from below to above, or the other way. Two lengths
 *  with different numbers of solutions say nothing, because one can end between them. */
function betweenIn(trials: readonly Trial[]): Pick<FoundAtLengths, 'around'> {
  for (const [i, { length: x, all, isKnown }] of trials.slice(1).entries()) {
    const before = trials[i];
    if (!isKnown || !before.isKnown || before.all.length !== all.length) continue;
    const k = all.findIndex((at, place) => aboveOf(at) > 0 !== aboveOf(before.all[place]) > 0);
    if (k < 0) continue;
    const [low, high] = [before.all[k], all[k]].map(({ lhs, rhs }) => ({ lhs, rhs }));
    return {
      around: [
        { x: before.length, ...low },
        { x, ...high },
      ],
    };
  }
  return {};
}

const aboveOf = ({ lhs, rhs }: At): number => lhs - rhs;
