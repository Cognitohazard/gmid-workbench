// Which solution of a sheet is the design, where it has several. The relation of a search can cross its target
// more than once in the range that is searched, and a circuit of known sizes can have several operating points.
// Only the finished calculation shows what holds at each of them. So the sheet is calculated once more from each
// other start. This moves nothing to make a requirement hold, because each solution meets the relation of every
// search. Pure; zero DOM.
//
// A requirement is read as its numbers say, without the error of the table (borderline.ts). A sweep and a map
// do not calculate that error, and they have to take the same solution as the sheet.

import { nodeOfName, nodeVoltageName } from '../expr';
import type { Solution } from './search';
import {
  MOST_POINTS,
  startAt,
  voltagesOf,
  type PointVoltages,
  type StartIn,
} from './severalpoints';
import { decidesNothing, type FailsData, type Item, type ItemRef } from './states';
import {
  childPath,
  OWN_DEVICE,
  PATH_SEP,
  PROVIDE_SEP,
  REGION_CHECK_ID,
  type ListedPoint,
  type Miss,
  type OtherValue,
  type PointsStanding,
  type SheetResult,
} from './types';

/** The most other parts of a range that are calculated. A sheet that has more keeps its first solution. */
const MOST_OTHERS = 8;

/** What does not hold in a design, and which of its items have no number, each by its key. */
interface Standing {
  readonly misses: readonly Miss[];
  readonly open: ReadonlySet<string>;
}

/** A solution with how it stands. All but the first one name the param whose search was changed. */
interface Tried extends Standing {
  readonly solution: Solution;
  readonly param?: string;
}

/** The order in which a reader is told what does not hold. */
const ORDER: readonly Miss['kind'][] = ['region', 'source', 'range', 'requirement'];

/** What a requirement that fails says of a design. A region and the limit of a current source are physical, so a
 *  circuit that misses one of them cannot work. */
function failedMiss({ kind, path, name }: ItemRef, data: FailsData): Miss {
  const inst = path.join(PATH_SEP);
  const { region, currentSource } = data;
  if (region && name === REGION_CHECK_ID)
    return { kind: 'region', device: inst || OWN_DEVICE, region };
  // A source that stands for a load limits the voltage of its node.
  if (currentSource?.range) {
    const { node, volts, least, most } = currentSource.range;
    const end = most !== undefined && volts > most ? 'max' : 'min';
    const limit = (end === 'max' ? most : least) ?? NaN;
    const param = childPath(inst, nodeVoltageName(node));
    return { kind: 'range', param, value: volts, unit: 'V', end, limit };
  }
  if (currentSource) return { kind: 'source', source: childPath(inst, currentSource.name) };
  return { kind: 'requirement', at: { kind, path, name }, data };
}

/** The path of what an item is about. */
export const itemPath = ({ path, name }: ItemRef): string => childPath(path.join(PATH_SEP), name);
const keyOf = (i: ItemRef): string => `${i.kind} ${itemPath(i)}`;

/** How a design stands. `missed` has the keys of the items that miss. */
export function standingOf(
  items: readonly Item[],
): Standing & { readonly missed: ReadonlySet<string> } {
  const found: { readonly place: string; readonly key: string; readonly miss: Miss }[] = [];
  const open = new Set<string>();
  for (const i of items) {
    if (i.status === 'ok' || decidesNothing(i)) continue;
    const place = itemPath(i);
    const key = keyOf(i);
    const cause = i.status === 'failed' ? i.cause : undefined;
    if (cause?.kind === 'fails') found.push({ place, key, miss: failedMiss(i, cause.data) });
    else if (cause?.kind === 'outside-range' && cause.data.value !== undefined) {
      const { value, unit, end, limit } = cause.data;
      const inUnit = unit === undefined ? {} : { unit };
      const miss: Miss = { kind: 'range', param: place, value, ...inUnit, end, limit };
      found.push({ place, key, miss });
    } else open.add(key);
  }
  // Of two misses of one kind, the first by name, so the order of the entries in the sheet changes no text.
  const before = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  found.sort(
    (a, b) => ORDER.indexOf(a.miss.kind) - ORDER.indexOf(b.miss.kind) || before(a.place, b.place),
  );
  return {
    misses: found.map(({ miss }) => miss),
    missed: new Set(found.map(({ key }) => key)),
    open,
  };
}

/** What is asked of a sheet with several solutions. */
interface Choice {
  /** The first solution that its searches found. */
  readonly first: Solution;
  /** The result of a solution. */
  readonly resultOf: (solution: Solution) => SheetResult;
  /** Solves the sheet once more from another start. */
  readonly solve: (from: StartIn) => Solution;
  /** Whether the circuit leaves the operating point of a result by itself. */
  readonly leaves: (res: SheetResult) => boolean;
}

/** The result of a sheet at the solution that is its design. A run that holds hardware keeps the value that each of
 *  its searches found (`isHeld`). */
export function chosenSolution(choice: Choice, isHeld = false): SheetResult {
  const { first, resultOf, leaves } = choice;
  if (first.points) return atPoint(choice, first.points);
  const { res, untried } = isHeld
    ? { res: resultOf(first), untried: first.untried }
    : atValue(choice);
  if (!untried) return res;
  const missed = missedIn(res);
  if (!missed.size) return leaves(res) ? resultOf(untried.asOneOf(missed)) : res;
  // What misses without the voltages that were not all tried misses at every operating point. Another one can meet
  // the rest.
  const everywhere = missedIn(resultOf(untried.without()));
  const open = new Set([...missed].filter((key) => !everywhere.has(key)));
  return open.size ? resultOf(untried.asOneOf(open)) : res;
}

const missedIn = (res: SheetResult): ReadonlySet<string> => standingOf(res.items ?? []).missed;

/** A result with each item marked that another operating point can meet (Status.openBy). */
export function withOpenMisses(res: SheetResult, { openMisses }: Solution): SheetResult {
  if (!openMisses) return res;
  const items = res.items?.map((i) =>
    i.status === 'failed' && openMisses.items.has(keyOf(i))
      ? { ...i, openBy: openMisses.cause }
      : i,
  );
  return { ...res, ...(items ? { items } : {}) };
}

/** The operating points of a run that takes one of them by the voltages that it is given. */
export const listedIn = ({ points }: Solution): Pick<SheetResult, 'operatingPoints'> =>
  points ? { operatingPoints: { points: points.map((p) => ({ voltages: voltagesOf(p) })) } } : {};

/** An operating point that a sheet was calculated at. */
interface TriedPoint extends Standing, Pick<ListedPoint, 'voltages'> {
  readonly res: SheetResult;
  /** The relation of each voltage holds there. If not, only the misses that follow from the voltages are known. */
  readonly isRead: boolean;
}

/**
 * The design is the only operating point at which everything holds. A circuit is at one point at a time, and nothing
 * in the sheet says which one where several pass, so none is taken then. A point at which something has no number
 * could pass too. If each point misses something, the sheet shows the one that misses the least. No choice changes
 * that verdict. But where not every range was tried, none is taken then, because one that was not found can pass.
 * Nor is the only one that passes, if the circuit leaves it.
 */
function atPoint(
  { first, resultOf, solve, leaves }: Choice,
  points: readonly PointVoltages[],
): SheetResult {
  if (points.length > MOST_POINTS) return { ...resultOf(first), ...listedIn(first) };
  const tried = points.map((point): TriedPoint => {
    const solution = solve(startAt(point));
    const res = resultOf(solution);
    const { misses, open } = standingOf(res.items ?? []);
    const regions = (solution.missedRegions ?? []).filter(
      ({ device }) => !misses.some((m) => m.kind === 'region' && m.device === device),
    );
    return {
      misses: [...regions, ...misses],
      open,
      res,
      voltages: voltagesOf(point),
      isRead: !solution.missedRegions,
    };
  });
  // What has a number at none of them does not tell them apart.
  const isOpen = ({ open }: Standing): boolean =>
    [...open].some((i) => !tried.every((other) => other.open.has(i)));
  const unbroken = tried.filter(({ misses }) => !misses.length);
  const passing = unbroken.filter((t) => !isOpen(t));
  // Where each one misses something, one that was not found can still pass.
  const least = first.isUntried ? undefined : leastBroken(tried);
  const isLeft =
    !!first.isUntried && !!passing.length && unbroken.length === 1 && leaves(passing[0].res);
  const taken = unbroken.length > 1 || isLeft ? undefined : (unbroken[0] ?? least);
  const others = tried.filter((t) => !passing.includes(t));
  const isByRegion = others.length && others.every(({ misses }) => misses[0]?.kind === 'region');
  const unknown = unbroken.length - passing.length;
  const standing: PointsStanding = {
    ...(passing.length
      ? { passing: { fits: passing.length, by: isByRegion ? 'region' : 'requirement' } }
      : {}),
    ...(unknown ? { unknown } : {}),
    ...(first.isUntried ? { isUntried: true } : {}),
    ...(isLeft ? { isLeft } : {}),
  };
  return {
    ...(taken?.res ?? resultOf(first.withStanding(standing))),
    operatingPoints: {
      ...(taken ? { shown: tried.indexOf(taken) } : {}),
      ...standing,
      points: tried.map(listedPoint),
    },
  };
}

/** An operating point as the result lists it. */
function listedPoint({ res, voltages, misses }: TriedPoint): ListedPoint {
  const supplyCurrent = suppliedIn(res);
  const levels = Object.entries(res.nodes?.levels ?? {});
  // Where the sheet can't be calculated at a point, only the voltages that were found together are known.
  const found = Object.entries(voltages).flatMap(([name, volts]) => {
    const path = name.split(PATH_SEP);
    const node = nodeOfName(path.pop()!);
    return node === undefined ? [] : [[[...path, node].join(PROVIDE_SEP), volts] as const];
  });
  return {
    voltages,
    nodes: Object.fromEntries(
      levels.length ? levels.map(([node, { level }]) => [node, level]) : found,
    ),
    ...(supplyCurrent === undefined ? {} : { supplyCurrent }),
    misses,
  };
}

/** Two misses or two supply currents that are closer than this, as a part of a whole, are the same. */
const SAME = 1e-6;

/** How many regions and current sources a design misses. A circuit that misses one of them can't work. */
const physicalMisses = ({ misses }: Standing): number =>
  misses.filter(({ kind }) => kind === 'region' || kind === 'source').length;

/** The largest miss of a requirement or a range, as a part of the larger one of its two sides. */
function largestMiss({ misses }: Standing): number {
  const parts = misses.map((m) => {
    if (m.kind === 'region' || m.kind === 'source') return 0;
    const [a, b] = m.kind === 'range' ? [m.value, m.limit] : [m.data.lhs, m.data.rhs];
    return a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
  });
  return Math.max(0, ...parts);
}

/** The point that is the nearest to one at which everything holds. The regions and the current sources come first,
 *  then the largest miss, then the number of misses. Of two that are equal in all of these, it is the one that takes
 *  more current from the sources. Two mirrored states of a latch are equal in this too, and the first one stands. A
 *  point without numbers stands behind the others, because its result does not say what it misses. */
const leastBroken = (points: readonly TriedPoint[]): TriedPoint =>
  points.reduce((best, t) => {
    const further = largestMiss(t) - largestMiss(best);
    const by =
      Number(best.isRead) - Number(t.isRead) ||
      physicalMisses(t) - physicalMisses(best) ||
      (Math.abs(further) > SAME ? further : 0) ||
      t.misses.length - best.misses.length ||
      (suppliedIn(best.res) ?? 0) * (1 + SAME) - (suppliedIn(t.res) ?? 0);
    return by < 0 ? t : best;
  });

/** What all sources of a sheet deliver together. */
function suppliedIn({ nodes }: SheetResult): number | undefined {
  const given = nodes?.balance.flatMap(({ delivered = 0 }) => (delivered > 0 ? [delivered] : []));
  return given?.length ? given.reduce((sum, i) => sum + i, 0) : undefined;
}

/**
 * The design is the first solution at which everything holds. If there is none, it is the first one at which
 * each transistor is in its region, each current source has at least 0 V across it and each value is in its
 * range, and else the first of all. One at which something more has no number is not taken. One search is
 * changed at a time. Its other values stand with the one that is taken (SolveRange.others).
 */
function atValue({
  first,
  resultOf,
  solve,
}: Choice): Pick<Solution, 'untried'> & { res: SheetResult } {
  const res = resultOf(first);
  const { untried } = first;
  const own: Tried = { solution: first, ...standingOf(res.items ?? []) };
  if (!own.misses.length) return { res, untried };
  const parts = first.otherParts();
  if (!parts.length || parts.length > MOST_OTHERS) return { res, untried };
  const others = parts.flatMap(([param, part]): Tried[] => {
    const solution = solve(new Map([[param, part]]));
    const at = standingOf(resultOf(solution).items ?? []);
    return [...at.open].every((i) => own.open.has(i)) ? [{ solution, ...at, param }] : [];
  });
  if (!others.length) return { res, untried };
  const isDesign = (t: Tried): boolean => t.misses.every((m) => m.kind === 'requirement');
  const all = [own, ...others];
  const one = all.find((t) => !t.misses.length) ?? all.find(isDesign) ?? own;
  /** The values that `param` has in the solutions that were not taken. */
  const besides = (param: string): OtherValue[] =>
    [own, ...others.filter((t) => t.param === param)].flatMap((t) => {
      const value = t.solution.valueOf(param);
      const [breaks] = t.misses;
      return t === one || value === undefined ? [] : [{ value, ...(breaks ? { breaks } : {}) }];
    });
  const params = one.param === undefined ? new Set(others.map((t) => t.param!)) : [one.param];
  let { solution } = one;
  for (const param of params) solution = solution.withOthers(param, besides(param));
  return { res: resultOf(solution), untried: solution.untried };
}
