// Takes the voltages that follow from known sizes into the solve of a circuit, all at once (findFromSizes). Where
// these sizes give no operating point, or several, this says why the voltages are not found. Zero DOM.

import type { OutsideTable } from '../types';
import { blockPath, type RegionMiss } from './types';
import { searchPlan } from './graph';
import type { Pass } from './calculate';
import { missedRegion } from './checks';
import type { FlatElement } from './flat';
import type { Circuit } from './circuit';
import { heldBy, isOfCircuit } from './required';
import { REACHED } from '../constants';
import type { Range } from './span';
import { statedCircuit } from './statedcircuit';
import { noSolutionCause, type HeldValue, type NoPointDirection, type SearchData } from './states';
import { isLine } from './lines';
import {
  areDesigns,
  noneWithError,
  beyondTables,
  isSized,
  outsideAtPoint,
  pointBeyond,
  sizedParts,
  sizedVoltages,
  uncheckedIn,
  type SizedParts,
} from './sizedvoltages';
import type { NoConditions } from './conditions';
import { lengthAmong, valuesAtLengths, type FoundAtLengths } from './grouplength';
import {
  noneTogether,
  acceptedWith,
  valuesTogether,
  type FoundTogether,
  type SearchRanges,
} from './together';
import { apartAt, isVoltage, voltagesOf, wantedPoint, type PointVoltages } from './severalpoints';
import {
  type SolveContext,
  type Unknown,
  calculationOf,
  evaluate,
  failAll,
  isOneValue,
  toleranceAtLength,
  isWithoutCurrent,
  largestIn,
  leaveOpen,
  type CauseOf,
  readsSome,
  relationAt,
  relationSides,
  severalValues,
  tolAt,
} from './solvecontext';

/** The searches that find some params, in their order, each by the paths of its params (searchPlan). */
export type Steps = readonly (readonly string[])[];

/**
 * Finds the voltages that follow from known sizes, all at once (sizedvoltages.ts), and returns the searches
 * that are left. It is used where these sizes give exactly one operating point and every relation of these
 * voltages holds there. Where they give none, the voltages that have none together are not found (failTogether).
 * The voltages are searched for one after another in all other cases.
 *
 * Several operating points of one circuit fail, because nothing says which one is meant. But where a size, the value of
 * a component or an input still follows from these voltages, each solution is a design of its own. The run then lands on
 * one of them, and the others are kept for the choice between the designs (SolveContext.several).
 */
export function findFromSizes(ctx: SolveContext, steps: Steps): Steps {
  const { circuit } = ctx.run;
  const names = steps.flat().filter((name) => !ctx.unfound.has(name));
  const known = pointsOfSizes(ctx, names);
  const without = (given: (name: string) => boolean): Steps =>
    searchPlan(
      circuit.graph,
      names.filter((name) => !given(name)),
    );

  const isSettled = (name: string): boolean => ctx.fromSizes.has(name) || ctx.unfound.has(name);

  const unchecked = uncheckedIn(circuit, steps.flat());
  if (unchecked.length) {
    ctx.untried = { names: unchecked };
    const alone = steps.flatMap((of) => (of.length === 1 ? of : []));
    ctx.retried = new Set(alone.filter((name) => unchecked.includes(name)));
  }
  if (!known) return steps;
  const { points, isAll, isAllInside } = known;
  // A part of the circuit can fail alone.
  const inParts = (beyond?: ReturnType<typeof pointBeyond>): Steps => {
    const found = partsFromSizes(ctx, names, beyond);
    // Every value of these was tried.
    if (found && ctx.untried)
      ctx.untried = { ...ctx.untried, names: ctx.untried.names.filter((name) => !found.has(name)) };
    return found ? without(isSettled) : steps;
  };
  if (!isAllInside) ctx.untried = { names };
  else if (!isAll) ctx.untried = { names, ...beyondTables(circuit, names) };
  if (!isAll && !points.length) return inParts();
  if (areDesigns(circuit, points)) {
    const landed = landFirst(ctx, points);
    // The solutions are told from each other after everything that they depend on (otherParts).
    const last = [...points[0].keys()].at(-1)!;
    if (landed) ctx.several.set(last, { landed, points, isAll: isAll && isAllInside });
    return landed ? without((name) => landed.has(name)) : steps;
  }
  const { nearPoints = [] } = ctx.run.options;
  if (points.length > 1 || (points.length && nearPoints.length)) {
    const point = wantedPoint(ctx.run.options, points);
    if (points.length > 1) ctx.points = points;
    if (!point) {
      landTogether(ctx, points[0]);
      failBetween(ctx, points);
    } else if (!landAt(ctx, names, point)) ctx.missedRegions = missedRegionsAt(ctx, point);
    return without(isSettled);
  }
  const [only] = points;
  if (only) {
    landAt(ctx, names, only);
    return without(isSettled);
  }

  // No operating point has every node between the sources. An ideal current source can take a node beyond them.
  // The sheet then has numbers, and the check of the source fails.
  const beyond = pointBeyond(circuit, names);
  if (beyond && isPermitted(ctx, beyond.values))
    return landTogether(ctx, beyond.values) ? without((name) => beyond.values.has(name)) : steps;
  return inParts(beyond);
}

/** Whether the sources permit each voltage of an operating point. */
const isPermitted = (ctx: SolveContext, point: PointVoltages): boolean =>
  [...point].every(([name, { low, high }]) => {
    const wires = ctx.unknowns.get(name)!.permits;
    return !wires || (high >= wires[0] && low <= wires[1]);
  });

/** The operating points that the known sizes give the voltages `names`. They are all of them with `isAll`, and all at
 *  which each transistor is inside its table with `isAllInside`. */
function pointsOfSizes(ctx: SolveContext, names: readonly string[]) {
  const { circuit } = ctx.run;
  const all = sizedVoltages(circuit, names);
  if (!all) return undefined;
  // Past an end of its table, a transistor has only wide limits, and a part of the ranges can then stay open. But a
  // sheet has numbers only where each transistor is inside its table. Where not every range could be tried there
  // either, or a current of a table jumps, the points that were found count, and the result says that there can be
  // others.
  const inside = all.isAll ? all : sizedVoltages(circuit, names, 'in-table')!;
  const permitted = all.isAll
    ? pointsAsDrawn(circuit, names, all.points)
    : inside.points.filter((point) => isPermitted(ctx, point));
  // Two that no searched voltage tells apart land as one, and the result says that there can be others.
  const points = permitted.filter(
    (point, i) => !permitted.slice(0, i).some((before) => !apartAt([before, point]).length),
  );
  const isAllInside = inside.isAll && !all.isJump && points.length === permitted.length;
  return { points, isAll: all.isAll, isAllInside };
}

/** Some operating points without those that no design has. Where a size is still to be found, a transistor that would
 *  conduct against its drawing gives none. Known sizes keep all of them, because their circuit can be at each one. The
 *  sizes of a design are known, so its circuit is asked for them too. */
function pointsAsDrawn(
  circuit: Circuit,
  names: readonly string[],
  points: readonly PointVoltages[],
): readonly PointVoltages[] {
  if (points.length < 2 || isSized(circuit)) return points;
  const drawn = sizedVoltages(circuit, names, 'in-table')!;
  const isDrawn = (point: PointVoltages): boolean =>
    drawn.points.some((other) => !apartAt([other, point]).length);
  const left = points.filter((point) => isDrawn(point) || outsideAtPoint(circuit, names, point));
  return drawn.isAll && left.length ? left : points;
}

/** Lands the voltages of one operating point, and says whether each of them holds. The sheet has no numbers where a
 *  transistor is outside its table there. The voltages that depend on it then fail, and the others still land. Another
 *  search of one of them could only end at a voltage that is no operating point. */
function landAt(ctx: SolveContext, names: readonly string[], point: PointVoltages): boolean {
  if (landTogether(ctx, point)) return true;
  const { circuit } = ctx.run;
  // The current of a switch that is off is known past the end of its table too, so its voltages are exact in there.
  const inside = sizedVoltages(circuit, names, 'in-table')!.points;
  const exact = inside.find((other) => !apartAt([other, point]).length);
  if (exact && landTogether(ctx, exact)) return true;
  const past = outsideAtPoint(circuit, names, point);
  if (!past) return false;
  const { names: of, outside, range } = past;
  const others = new Map([...point].filter(([name]) => !of.includes(name)));
  failTogether(ctx, of, { range, held: () => [], outside, othersFound: others.size > 0 });
  landTogether(ctx, others);
  return false;
}

/** Lands each part of the circuit that has one operating point by itself, and fails each one that has none. Gives
 *  the voltages that landed, or undefined where the relation of one of them does not hold. */
function partsFromSizes(
  ctx: SolveContext,
  names: readonly string[],
  { values: beyond, source }: Partial<NonNullable<ReturnType<typeof pointBeyond>>> = {},
): PointVoltages | undefined {
  const { circuit } = ctx.run;
  const { found, none, range } = sizedParts(circuit, names)!;
  const stated = statedCircuit(circuit);
  if (found.size && !landTogether(ctx, found)) return undefined;
  const left = searchPlan(
    circuit.graph,
    names.filter((name) => !found.has(name)),
  );
  for (const part of none) {
    const { names: of, outside } = part;
    // Only the voltage at an end of a table is then unknown. The searches still find each of the others that the
    // sheet calculates without it.
    if (outside && !left.some((step) => of.every((name) => step.includes(name)))) continue;
    const required = stated.required
      .filter(isOfCircuit)
      .filter(({ nodes }) => nodes.some((w) => part.nodes.has(w)));
    // A part that has no operating point without them either is not told with them.
    const isWithThem = required.length && stated.canHaveOne([], part.nodes) !== false;
    const entries = isWithThem ? required : [];
    const held = (levels: readonly string[]): HeldValue[] => heldBy(stated, entries, levels);
    // A table that is shifted already takes in its error.
    const direction = ctx.run.repeats || outside ? undefined : noneWithError(circuit, part);
    const [first, ...others] = of;
    // The search of one voltage gives more reasons than this one, so it still runs.
    if (others.length) {
      const values = of.flatMap((name) => {
        const { at: value = NaN } = beyond?.get(name) ?? {};
        return value < range.low || value > range.high ? [{ name, value }] : [];
      });
      const past = source && values.length ? { values, source } : undefined;
      const othersFound = found.size > 0;
      failTogether(ctx, of, { range, held, direction, past, outside, othersFound });
    } else if (!outside) {
      const isCompared = direction && (direction.shown || !direction.reason.gap);
      ctx.noneFromSizes.set(first, {
        held: held([ctx.unknowns.get(first)!.path]),
        ...(isCompared ? { direction } : {}),
      });
    }
  }
  return found;
}

/** Why params that depend on one another are not found together. */
export interface NotTogether {
  /** Not every value was tried, or the sheet has no numbers at the values that were found. */
  readonly isOpen: boolean;
  /** The values that were found, where the sheet has no numbers. */
  readonly at?: readonly number[];
  readonly causeOf: CauseOf;
}

/** What a search in some ranges finds, with what it read at the lengths where one of the values is a length. */
type FoundInRanges = (FoundTogether & Partial<FoundAtLengths>) | NoConditions;

/**
 * Finds the params `names`, which depend on one another, all at once (together.ts), and lands them on one set of
 * values. Gives the reason where they are not found. The typed ranges are tried first. Where these hold nothing, a
 * param of a table or of a node is searched for in all values that it can have.
 *
 * Where several sets meet every condition, the run says which one it wants, or it lands on the first one. The others
 * are kept for the choice between the designs (SolveContext.several).
 */
export function findGroup(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
): NotTogether | undefined {
  const members = names.map((name) => ctx.unknowns.get(name)!);
  const length = lengthAmong(members);
  const foundIn = (ranges: SearchRanges): FoundInRanges =>
    length
      ? valuesAtLengths(ctx, length, names, later, ranges)
      : valuesTogether(ctx, names, later, ranges);
  const accepted = acceptedWith(ctx, names);
  const isTyped =
    !!accepted.calculated?.size || members.some((u) => u.lo > mostOf(u)[0] || u.hi < mostOf(u)[1]);
  let found = foundIn(accepted);
  const isInMore =
    isTyped && !('why' in found) && (found.isAll || !!length) && !found.points.length;
  // A length that the tables do not store can still have values inside.
  const isOutside = isInMore && !length;
  if (isInMore) found = foundIn({ of: mostOf });
  /** The params as they were searched for last. */
  const searchedFor = (of: readonly SearchData[]): readonly SearchData[] =>
    isInMore ? of.map((m, i) => ({ ...m, searched: mostOf(members[i]) })) : of;
  if ('why' in found) {
    const { expr } = found;
    const said = { limit: 'statement', ...(expr !== undefined ? { expr } : {}) } as const;
    return {
      isOpen: true,
      causeOf: (of) => ({ kind: 'limit', data: { members: searchedFor(of), ...said } }),
    };
  }
  const { points, isAll, tried, by, around } = found;
  const isOnly =
    isAll &&
    points.length === 1 &&
    members.every(
      ({ range, beyond }) => !range.author && range.from === 'wiring' && (!beyond || isInMore),
    );
  const landed = landFirst(ctx, points, isOnly, by);
  if (landed) {
    ctx.several.set(names[0], { landed, points, isAll, ...(isOutside ? { isOutside } : {}) });
    return undefined;
  }
  const relationOf = (of: readonly SearchData[]) => ({
    ...searchedFor(of)[names.indexOf(length!.id)],
    relation: of[names.indexOf(by!.id)].relation,
  });
  if (around)
    return {
      isOpen: false,
      causeOf: (of) =>
        noSolutionCause(
          { ...relationOf(of), ends: around, ended: { kind: 'between-lengths' } },
          true,
        ),
    };
  if (points.length || (!isAll && !tried?.length)) {
    const [point] = points;
    const at = isAll ? names.map((name) => point.get(name)!.at) : undefined;
    return {
      isOpen: true,
      ...(at ? { at } : {}),
      causeOf: (of) => ({
        kind: 'limit',
        data: {
          members: searchedFor(of),
          ...(at ? { limit: 'landing', at } : { limit: 'ranges' }),
        },
      }),
    };
  }
  const [first, second, ...more] = tried ?? [];
  if (length && by && first && second) {
    const [last = second, ...between] = [second, ...more].reverse();
    return {
      isOpen: true,
      // A length between two of these can still meet the line.
      causeOf: (of) =>
        noSolutionCause(
          {
            ...relationOf(of),
            ...{ ends: [first, last], between: between.reverse(), ended: { kind: 'sign' } },
          },
          true,
        ),
    };
  }
  const inputs = members.filter(({ beyond }) => beyond);
  // The limits of the inputs say more than all that the tables hold.
  const isOfLimits = inputs.length > 0 && inputs.every(({ range }) => range.wiring?.limit);
  // A table that is shifted already takes in its error.
  const shown = ctx.run.repeats
    ? {}
    : noneTogether(ctx, names, later, isOfLimits ? accepted : undefined);
  return {
    isOpen: false,
    causeOf: (of) => ({
      kind: 'no-point',
      data: { members: isOfLimits ? of : searchedFor(of), ...shown },
    }),
  };
}

/** All values that a param can have. */
const mostOf = ({ beyond, range }: Unknown): Range => beyond ?? range.range;

/** Lands params on the solution that the run asks for, or else on the first one at which the relation of each holds. */
function landFirst(
  ctx: SolveContext,
  points: readonly PointVoltages[],
  isOnly = false,
  line?: Unknown,
): PointVoltages | undefined {
  const { parts, near } = ctx.run.options;
  const asked = { ...(parts ? { parts } : {}), ...(near ? { near } : {}) };
  const wanted = wantedPoint(asked, points);
  return [...(wanted ? [wanted] : []), ...points].find((point) =>
    landTogether(ctx, point, isOnly, line),
  );
}

/** Lands params on values that were found together. False where the relation of one of them does not hold there. A
 *  relation that reads a param which is still to be found says nothing yet. `isOnly` says that no other values solve
 *  the relations. `line` has the relation that a stored length meets to REACHED. */
export function landTogether(
  ctx: SolveContext,
  values: PointVoltages,
  isOnly = true,
  line?: Unknown,
): boolean {
  const { solveTolRel } = ctx.settings;
  const all = [...values.keys()].map((name) => ctx.unknowns.get(name)!);
  const at = Object.fromEntries(
    all.map((u) => {
      const { at: x } = values.get(u.id)!;
      return [u.id, isOneValue(u) && Math.abs(x - u.lo) <= FOUND_TO ? u.lo : x];
    }),
  );
  const pass = evaluate(ctx, { ...ctx.at, ...at });
  let beside: Pass[][] | undefined;
  /** Whether the two sides of a relation are as close as the rounding of these voltages lets them be. */
  const isRounding = (u: Unknown): boolean => {
    beside ??= [...values.keys()].map((name) =>
      [FOUND_TO, -FOUND_TO].map((by) => {
        const moved = at[name] + by * (isVoltage(name) ? 1 : Math.abs(at[name]));
        return evaluate(ctx, { ...ctx.at, ...at, [name]: moved });
      }),
    );
    const { lhs = NaN, rhs = NaN } = relationSides(pass, u);
    const moves = beside.map((both) =>
      both.map((of) => {
        const to = relationSides(of, u);
        return farApart(to.lhs ?? lhs, lhs) + farApart(to.rhs ?? rhs, rhs);
      }),
    );
    return farApart(lhs, rhs) <= moves.reduce((sum, both) => sum + Math.max(...both), 0);
  };
  const open = [...ctx.unknowns.keys()].filter((id) => !values.has(id) && !(id in ctx.slope));
  const tolerances = all.map((u) => {
    if (isWithoutCurrent(pass, u)) return 0;
    // The tolerance of a relation. A search takes it from the slope instead.
    const tolerance =
      u === line ? toleranceAtLength(pass, u, REACHED) : solveTolRel * largestIn(pass, u);
    if (Math.abs(relationAt(pass, u) ?? NaN) <= (tolerance ?? NaN) || readsSome(ctx, u.id, open))
      return tolerance ?? 0;
    return isRounding(u) ? 2 * Math.abs(relationAt(pass, u)!) : undefined;
  });
  if (tolerances.includes(undefined)) return false;
  Object.assign(ctx.at, at);
  all.forEach((u, i) => {
    const { low, high } = values.get(u.id)!;
    if (isOnly) ctx.fromSizes.set(u.id, [low, high]);
    ctx.seeded.delete(u.id);
    ctx.slope[u.id] = tolerances[i]! / tolAt(u, at[u.id], solveTolRel);
  });
  return true;
}

/** How far two values are apart, as a part of them. Two of the same sign go by their ratio, because a current near zero
 *  moves by a large factor. */
const farApart = (a: number, b: number): number => {
  if (a === b) return 0;
  return a * b > 0
    ? Math.abs(Math.log(a / b))
    : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
};

/** How exactly the voltages that are found together are known [V], with a margin for the rounding of their
 *  differences. A relation can miss by as much as this moves it. That is a large part of a current where a transistor
 *  has almost no drain-source voltage, or where the sheet calculates a voltage from the small difference of two
 *  currents. */
const FOUND_TO = 4e-14;

/** The transistors that are not in their stated region at voltages that were found together, by the voltages alone.
 *  What a search still has to find has no value here. */
function missedRegionsAt(ctx: SolveContext, values: PointVoltages): RegionMiss[] {
  const open = [...ctx.unknowns.keys()].filter((name) => !values.has(name));
  return missedRegionsIn(
    calculationOf(ctx.run, [...ctx.unfound.keys(), ...open]).run(voltagesOf(values)),
  );
}

/** The transistors of a calculation that are not in their stated region. One without a size is not among them. */
export const missedRegionsIn = ({ of, sized }: Pass): RegionMiss[] =>
  [...of.circuit.levels.values()].flatMap(({ path, at }): RegionMiss[] => {
    const region = isLine(at) ? missedRegion(at, sized.get(path) ?? {}) : undefined;
    return region ? [{ kind: 'region', device: blockPath(path), region }] : [];
  });

/** Says that no values of the params of a part of the circuit are an operating point together. Each sheet that has
 *  some of them fails. */
function failTogether(
  ctx: SolveContext,
  names: readonly string[],
  {
    range: { low, high },
    held,
    direction,
    past,
    outside,
    othersFound,
  }: {
    readonly range: SizedParts['range'];
    /** The required values that the params have to agree with, for a reader of the sheets at some levels. */
    readonly held: (levels: readonly string[]) => readonly HeldValue[];
    readonly direction?: NoPointDirection | undefined;
    /** The voltages that lie past the range at the only operating point, and the source that takes them there. */
    readonly past?: {
      readonly values: readonly { readonly name: string; readonly value: number }[];
      readonly source: FlatElement;
    };
    readonly outside: OutsideTable | undefined;
    readonly othersFound: boolean;
  },
): void {
  failAll(ctx, names, (members, levels, blockOf) => ({
    kind: 'no-point',
    data: {
      members,
      ...(direction ? { direction } : {}),
      range: [low, high],
      held: held(levels),
      ...(past
        ? {
            past: {
              values: past.values.map(({ name, value }) => {
                const { path, p } = ctx.unknowns.get(name)!;
                return { path: blockOf(path), name: p.name, value };
              }),
              source: { path: blockOf(past.source.sheet.at.path), name: past.source.element.name },
            },
          }
        : {}),
      ...(outside ? { outside } : {}),
      ...(othersFound ? { othersFound } : {}),
    },
  }));
}

/** Says that the known sizes give several operating points, and that nothing says which one is meant. The voltages
 *  that are the same at all of them stay. */
function failBetween(ctx: SolveContext, points: readonly PointVoltages[]): void {
  const names = points.length > 1 ? apartAt(points) : [...points[0].keys()];
  const { untried } = ctx;
  leaveOpen(
    ctx,
    names,
    severalValues(names, { points: points.length, ...(untried ? { untried } : {}) }),
  );
}
