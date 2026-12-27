// Takes the voltages that follow from known sizes into the solve of a circuit, all at once (findFromSizes). Where
// these sizes give no operating point, or several, this says why the voltages are not found. Zero DOM.

import type { OutsideTable } from '../types';
import { nodeOfName, nodeVoltageName } from '../expr';
import { OWN_DEVICE, PATH_SEP, type RegionMiss } from './types';
import { searchPlan, type SearchStep } from './graph';
import type { Pass } from './calculate';
import { missedRegion } from './checks';
import { wireAt, type FlatElement } from './flat';
import type { HeldVoltage, NoPointDirection } from './states';
import { isLine } from './lines';
import {
  canHaveOther,
  noneWithError,
  outputAtEnds,
  beyondTables,
  outsideAtPoint,
  pointBeyond,
  sizedParts,
  sizedVoltages,
  uncheckedIn,
  type SizedParts,
} from './sizedvoltages';
import type { PointVoltage } from './operatingpoints';
import { apartAt, voltagesOf, wantedPoint, type PointVoltages } from './severalpoints';
import {
  type SolveContext,
  type Unknown,
  blockFor,
  calculationOf,
  evaluate,
  failAll,
  isOneValue,
  agreesAt,
  isWithoutCurrent,
  largestIn,
  leaveOpen,
  namesIn,
  readsSome,
  relationAt,
  relationSides,
  severalValues,
  tolAt,
} from './solvecontext';

/**
 * Finds the voltages that follow from known sizes, all at once (sizedvoltages.ts), and returns the searches
 * that are left. It is used where these sizes give exactly one operating point and every relation of these
 * voltages holds there. Where they give none, the voltages that have none together are not found (failTogether).
 * The voltages are searched for one after another in all other cases.
 */
export function findFromSizes(
  ctx: SolveContext,
  steps: readonly SearchStep[],
): readonly SearchStep[] {
  const { circuit } = ctx.run;
  const names = [...namesIn(steps)].filter((name) => !ctx.unfound.has(name));
  const without = (given: (name: string) => boolean): readonly SearchStep[] =>
    searchPlan(
      circuit.graph,
      names.filter((name) => !given(name)),
    );

  const isSettled = (name: string): boolean => ctx.fromSizes.has(name) || ctx.unfound.has(name);

  const all = sizedVoltages(circuit, names);
  const unchecked = uncheckedIn(circuit, [...namesIn(steps)]);
  if (unchecked.length) {
    ctx.untried = { names: unchecked };
    const groups = steps.map((step) => [...namesIn([step])]);
    const alone = groups.flatMap((of) => (of.length === 1 ? of : []));
    ctx.retried = new Set(alone.filter((name) => unchecked.includes(name)));
  }
  if (!all) return steps;
  const isPermitted = ([name, { low, high }]: readonly [string, PointVoltage]): boolean => {
    const wires = ctx.unknowns.get(name)!.permits;
    return !wires || (high >= wires[0] && low <= wires[1]);
  };
  // A part of the circuit can fail alone.
  const inParts = (beyond?: ReturnType<typeof pointBeyond>): readonly SearchStep[] => {
    const found = partsFromSizes(ctx, names, beyond);
    // Every value of these was tried.
    if (found && ctx.untried)
      ctx.untried = { ...ctx.untried, names: ctx.untried.names.filter((name) => !found.has(name)) };
    return found ? without(isSettled) : steps;
  };
  // Past an end of its table, a transistor has only wide limits, and a part of the ranges can then stay open. But a
  // sheet has numbers only where each transistor is inside its table. Where not every range could be tried there
  // either, or a current of a table jumps, the points that were found count, and the result says that there can be
  // others.
  const inside = all.isAll ? all : sizedVoltages(circuit, names, 'in-table')!;
  const permitted = inside.points.filter((point) => all.isAll || [...point].every(isPermitted));
  // Two that no searched voltage tells apart land as one, and the result says that there can be others.
  const points = permitted.filter(
    (point, i) => !permitted.slice(0, i).some((before) => !apartAt([before, point]).length),
  );
  if (!inside.isAll || all.isJump || points.length < permitted.length) ctx.untried = { names };
  else if (!all.isAll) ctx.untried = { names, ...beyondTables(circuit, names) };
  if (!all.isAll && !points.length) return inParts();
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
  if (beyond && [...beyond.values].every(isPermitted))
    return landTogether(ctx, beyond.values) ? without((name) => beyond.values.has(name)) : steps;
  return inParts(beyond);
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
  failTogether(ctx, of, { range, held: [], outside, othersFound: others.size > 0 });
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
  if (found.size && !landTogether(ctx, found)) return undefined;
  const left = searchPlan(
    circuit.graph,
    names.filter((name) => !found.has(name)),
  );
  for (const part of none) {
    const { names: of, outside } = part;
    // Only the voltage at an end of a table is then unknown. The searches still find each of the others that the
    // sheet calculates without it.
    if (outside && !left.some((step) => of.every((name) => namesIn([step]).has(name)))) continue;
    const held = requiredVoltagesIn(ctx, names, part);
    // A table that is shifted already takes in its error.
    const direction = ctx.run.repeats || outside ? undefined : noneWithError(circuit, names, part);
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
        held: heldFor([ctx.unknowns.get(first)!.path], held),
        ...(isCompared ? { direction } : {}),
      });
    }
  }
  return found;
}

/** Lands params on values that were found together. False where the relation of one of them does not hold there. A
 *  relation that reads a param which is still to be found says nothing yet. */
function landTogether(ctx: SolveContext, values: PointVoltages): boolean {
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
      [FOUND_TO, -FOUND_TO].map((by) => evaluate(ctx, { ...ctx.at, ...at, [name]: at[name] + by })),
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
  const open = [...ctx.unknowns.keys()].filter((id) => !values.has(id) && !ctx.fromSizes.has(id));
  const tolerances = all.map((u) => {
    if (isWithoutCurrent(pass, u)) return 0;
    // The tolerance of a relation, as a part of its largest side. A search takes it from the slope instead.
    if (agreesAt(pass, u, solveTolRel) || readsSome(ctx, u.id, open))
      return solveTolRel * largestIn(pass, u);
    return isRounding(u) ? 2 * Math.abs(relationAt(pass, u)!) : undefined;
  });
  if (tolerances.includes(undefined)) return false;
  Object.assign(ctx.at, at);
  all.forEach((u, i) => {
    const { low, high } = values.get(u.id)!;
    ctx.fromSizes.set(u.id, [low, high]);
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
    const device = path.slice(0, -PATH_SEP.length) || OWN_DEVICE;
    return region ? [{ kind: 'region', device, region }] : [];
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
    readonly held: ReturnType<typeof requiredVoltagesIn>;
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
      ...(held.length ? { held: heldFor(levels, held) } : {}),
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

/** Required voltages with the block that each one is in, for a reader of the sheets at `levels`. */
const heldFor = (
  levels: readonly string[],
  held: ReturnType<typeof requiredVoltagesIn>,
): HeldVoltage[] => held.map((h) => ({ ...h, path: blockFor(levels)(h.path) }));

/** The required voltages that a part without a solution has to agree with, by the path of the sheet that requires
 *  each one. None where the part has no solution with other voltages there either. */
function requiredVoltagesIn(
  ctx: SolveContext,
  among: readonly string[],
  part: SizedParts['none'][number],
) {
  const { circuit } = ctx.run;
  const pass = evaluate(ctx);
  const required = [...circuit.tree.levels.values()].flatMap((level) => {
    const { at, path } = level;
    if (isLine(at)) return [];
    return Object.keys(at.required ?? {}).flatMap((name) => {
      const node = nodeOfName(name);
      const output = node === undefined ? '' : wireAt(level, node);
      const value = pass.values[pass.of.order.cell.get(`n:${output}`) ?? -1];
      if (node === undefined || !part.nodes.has(output) || value === undefined) return [];
      const by = at.feedback && Object.hasOwn(at.feedback, node) ? at.feedback[node] : undefined;
      return [{ path, name, value, output, by, input: by ? wireAt(level, by) : undefined }];
    });
  });
  const outputs = new Set(required.map(({ output }) => output));
  if (!outputs.size || !canHaveOther(circuit, among, part, outputs)) return [];
  return required.map(({ path, name, value, output, by, input }) => {
    const atEnds = input && outputAtEnds(circuit, among, { output, input, value });
    return {
      ...{ path, name, value },
      ...(by ? { by: nodeVoltageName(by) } : {}),
      ...(atEnds ? { atEnds } : {}),
    };
  });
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
