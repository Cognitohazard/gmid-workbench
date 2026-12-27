// Which solution of a sheet is the design, where it has several. The relation of a search can cross its target
// more than once in the range that is searched, and a circuit of known sizes can have several operating points.
// Only the finished calculation shows what holds at each of them. So the sheet is calculated once more from each
// other start. This moves nothing to make a requirement hold, because each solution meets the relation of every
// search. Pure; zero DOM.
//
// A requirement is read as its numbers say, without the error of the table (borderline.ts). A sweep and a map
// do not calculate that error, and they have to take the same solution as the sheet.

import { nodeOfName, nodeVoltageName } from '../expr';
import { sheetOf } from './meaning';
import type { Untried } from './report';
import type { Solution } from './search';
import { valueAt } from './sized';
import {
  apartAt,
  isSamePoint,
  MOST_POINTS,
  startAt,
  voltagesOf,
  withPoint,
  type PointVoltages,
  type StartIn,
} from './severalpoints';
import { decidesNothing, isMeasured, type FailsData, type Item, type ItemRef } from './states';
import {
  childPath,
  OWN_DEVICE,
  PATH_SEP,
  PROVIDE_SEP,
  REGION_CHECK_ID,
  type ListedPoint,
  type MeasuredMiss,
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

/** How a design stands. `missed` has the keys of the items that miss, and that are not about a size. */
export function standingOf(
  items: readonly Item[],
  isSize: Sized['isSize'] = () => false,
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
    missed: new Set(
      found.flatMap(({ key, miss }) => (miss.kind === 'range' && isSize(miss.param) ? [] : [key])),
    ),
    open,
  };
}

/** What is asked of a sheet with several solutions. */
interface Choice extends Asked {
  /** The same sheet with the sizes of a design held. Undefined where the design has no size that the tool found. */
  readonly withSizes: (design: SheetResult) => Sized | undefined;
}

interface Asked {
  /** The first solution that its searches found. */
  readonly first: Solution;
  /** The result of a solution. */
  readonly resultOf: (solution: Solution) => SheetResult;
  /** Solves the sheet once more from another start. */
  readonly solve: (from: StartIn) => Solution;
  /** Whether the circuit leaves the operating point of a result by itself. */
  readonly leaves: (res: SheetResult) => boolean;
}

/** A sheet with the sizes held that the tool found. */
export interface Sized extends Asked {
  /** What the sheet states that does not hold at an operating point of these sizes. `own` is the result of these sizes
   *  at the point at which they were found. */
  readonly missedAt: (res: SheetResult, own: SheetResult) => readonly MeasuredMiss[];
  /** Solves the sheet as it is written beside an operating point of these sizes, which `point` is the result of. */
  readonly beside: (point: SheetResult) => Solution;
  /** Whether a value to find is part of the sizes, so it is the same at every operating point. */
  readonly isSize: (param: string) => boolean;
}

/** A result, with the solution that it is of. Without one, the result has no design. */
export interface Taken {
  readonly res: SheetResult;
  readonly solution?: Solution;
}
type Design = Required<Taken>;

/** The solution of a sheet that is its design, with its result. A run that holds hardware keeps the value that each of
 *  its searches found (`isHeld`). One trial of many is not compared with the other operating points of its sizes,
 *  unless its own searches left out some values (`isTrial`). */
export function chosenSolution(
  choice: Choice,
  { isHeld, isTrial }: { readonly isHeld?: boolean; readonly isTrial?: boolean },
): Taken {
  const { first, resultOf, withSizes } = choice;
  const { res, solution }: Taken = first.points
    ? atPoint(choice, first.points)
    : isHeld
      ? { res: resultOf(first), solution: first }
      : atValue(choice);
  if (!solution) return { res };
  const design = { res, solution };
  const { untried } = solution;
  const sized = isHeld || (isTrial && !untried) ? undefined : withSizes(res);
  if (sized) return atSizes(design, choice, sized);
  const isKnown = !untried || untried.names.some((x) => solution.valueOf(x) === undefined);
  return first.points || isKnown ? design : besideUntried(design, choice, { ...choice, untried });
}

/** A design at the only operating point that was found, where not every value of the voltages `untried` was tried.
 *  Another point can meet what misses at this one, except what misses without these voltages too. */
function besideUntried(
  { res, solution }: Design,
  { resultOf, leaves }: Pick<Choice, 'resultOf' | 'leaves'>,
  of: Pick<Asked, 'first' | 'resultOf'> & Partial<Pick<Sized, 'isSize'>> & { untried: Untried },
): Design {
  const { misses, missed } = standingOf(res.items ?? [], of.isSize);
  const isLeft = !misses.length && leaves(res);
  if (!missed.size && !isLeft) return { res, solution };
  const everywhere = missed.size
    ? missedIn(of.resultOf(of.first.withoutUntried()))
    : new Set<string>();
  const open = new Set([...missed].filter((key) => !everywhere.has(key)));
  if (!open.size && !isLeft) return { res, solution };
  const { untried } = of;
  const found = { points: 1, untried, ...(isLeft ? { isLeft } : {}) };
  const kept = solution.asOneOf({ voltages: untried.names, open, found });
  return { res: resultOf(kept), solution: kept };
}

/** The items that miss in a result, by their keys, without those about a size. */
const missedIn = (res: SheetResult, isSize?: Sized['isSize']): ReadonlySet<string> =>
  standingOf(res.items ?? [], isSize).missed;

/** A result with what other operating points say of its items: each miss that another one can meet (Status.openBy),
 *  and on the sheet, that one of them is still to be compared (isToCompare). */
export function withOtherPoints(
  res: SheetResult,
  { openMisses, toCompare }: Solution,
): SheetResult {
  if (!openMisses && !toCompare) return res;
  const items = res.items?.map((i): Item => {
    if (i.status === 'failed' && openMisses?.items.has(keyOf(i)))
      return { ...i, openBy: openMisses.cause };
    return toCompare && isTopSheet(i) && i.status === 'ok'
      ? { ...i, attributes: { kind: 'sheet', toCompare } }
      : i;
  });
  return { ...res, ...(items ? { items } : {}) };
}

/** Whether an item is about the sheet as a whole. */
const isTopSheet = ({ kind, path }: ItemRef): boolean => kind === 'sheet' && !path.length;

/** The operating points of a run that takes one of them by the voltages that it is given. */
export const listedIn = ({ points }: Solution): Pick<SheetResult, 'operatingPoints'> =>
  points ? { operatingPoints: { points: points.map((p) => ({ voltages: voltagesOf(p) })) } } : {};

/** An operating point that a sheet was calculated at. */
interface TriedPoint extends Standing, Design, Pick<ListedPoint, 'voltages'> {
  /** The relation of each voltage holds there. If not, only the misses that follow from the voltages are known. */
  readonly isRead: boolean;
  /** The items that miss there, where nothing else does (ListedPoint.toCompare). */
  readonly toCompare?: readonly Item[];
}

/** The items that miss at a point, each by an amount that has an error. */
const measuredIn = ({ items = [] }: SheetResult): readonly Item[] =>
  items.filter((i) => i.status === 'failed' && !decidesNothing(i) && isMeasured(i.cause));

/** What a sheet states that does not hold at a point, as the item that says so. */
function itemOf(m: MeasuredMiss): Item {
  if (m.kind === 'requirement') {
    return { ...m.at, status: 'failed', cause: { kind: 'fails', data: m.data } };
  }
  const { param, kind: _, ...data } = m;
  const path = param.split(PATH_SEP);
  const name = path.pop()!;
  return { kind: 'search', path, name, status: 'failed', cause: { kind: 'outside-range', data } };
}

/** The sheet calculated at one operating point. `missedAt` says what it states besides its requirements that does not
 *  hold there. */
function triedAt(
  { solve, resultOf }: Asked,
  point: PointVoltages,
  missedAt: (res: SheetResult) => readonly MeasuredMiss[] = () => [],
): TriedPoint {
  const solution = solve(startAt(point));
  const res = resultOf(solution);
  const { misses, open } = standingOf(res.items ?? []);
  const regions = (solution.missedRegions ?? []).filter(
    ({ device }) => !misses.some((m) => m.kind === 'region' && m.device === device),
  );
  const isRead = !solution.missedRegions;
  const stated = missedAt(res);
  return {
    misses: [...regions, ...misses, ...stated],
    open,
    res,
    solution,
    voltages: voltagesOf(point),
    isRead,
    ...((misses.length || stated.length) && isRead
      ? { toCompare: [...measuredIn(res), ...stated.map(itemOf)] }
      : {}),
  };
}

/** How several operating points stand, and the one that is the design: the only one at which everything holds.
 *  A point at which something has no number could pass too. Where not every range was tried, the only one that passes
 *  is not the design if the circuit leaves it. */
function comparedPoints(
  tried: readonly TriedPoint[],
  isUntried: boolean,
  leaves: (point: TriedPoint) => boolean,
): { readonly standing: PointsStanding; readonly unbroken: number; readonly design?: TriedPoint } {
  // What has a number at none of them does not tell them apart.
  const isOpen = ({ open }: Standing): boolean =>
    [...open].some((i) => !tried.every((other) => other.open.has(i)));
  const unbroken = tried.filter(({ misses }) => !misses.length);
  const passing = unbroken.filter((t) => !isOpen(t));
  const isLeft = isUntried && !!passing.length && unbroken.length === 1 && leaves(passing[0]);
  const others = tried.filter((t) => !passing.includes(t));
  const isByRegion = others.length && others.every(({ misses }) => misses[0]?.kind === 'region');
  const unknown = unbroken.length - passing.length;
  const standing: PointsStanding = {
    ...(passing.length
      ? { passing: { fits: passing.length, by: isByRegion ? 'region' : 'requirement' } }
      : {}),
    ...(unknown ? { unknown } : {}),
    ...(isUntried ? { isUntried } : {}),
    ...(isLeft ? { isLeft } : {}),
  };
  const design = unbroken.length === 1 && !isLeft ? unbroken[0] : undefined;
  return { standing, unbroken: unbroken.length, ...(design ? { design } : {}) };
}

/** A result with the operating points of its circuit, `shown` as its own and `sized` as the one of its sizes. */
const withPoints = (
  res: SheetResult,
  standing: PointsStanding,
  tried: readonly TriedPoint[],
  { shown, sized }: { readonly shown?: TriedPoint; readonly sized?: TriedPoint },
): SheetResult => {
  const isOnly = !!shown && !shown.misses.length;
  return {
    ...res,
    operatingPoints: {
      ...(shown ? { shown: tried.indexOf(shown) } : {}),
      ...(sized ? { sizesAt: tried.indexOf(sized) } : {}),
      ...standing,
      points: tried.map((t) => ({
        ...listedPoint(t),
        ...(isOnly && t.toCompare ? { toCompare: t.toCompare } : {}),
      })),
    },
  };
};

/** The result of the only point at which everything holds, `design`. If another one can still pass with the error of
 *  the tables, its verdict waits for that (withOtherPoints). */
const resultOfOnly = (
  { res, solution }: Design,
  tried: readonly TriedPoint[],
  resultOf: Asked['resultOf'],
): SheetResult =>
  tried.some((t) => t.toCompare) ? resultOf({ ...solution, toCompare: true }) : res;

/**
 * The design of a circuit whose sizes are typed is the only operating point at which everything holds
 * (comparedPoints). A circuit is at one point at a time, and nothing in the sheet says which one where several pass,
 * so none is taken then. If each point misses something, the sheet shows the one that misses the least. No choice
 * changes that verdict. But where not every range was tried, none is taken then, because one that was not found can
 * pass.
 */
function atPoint(choice: Choice, points: readonly PointVoltages[]): Taken {
  const { first, resultOf, leaves } = choice;
  if (points.length > MOST_POINTS) return { res: { ...resultOf(first), ...listedIn(first) } };
  const tried = points.map((point) => triedAt(choice, point));
  const { standing, unbroken, design } = comparedPoints(tried, !!first.untried, (t) =>
    leaves(t.res),
  );
  const taken = design ?? (unbroken || first.untried ? undefined : leastBroken(tried));
  const res = design
    ? resultOfOnly(design, tried, resultOf)
    : (taken?.res ?? resultOf(first.withStanding(standing)));
  return {
    res: withPoints(res, standing, tried, { shown: taken }),
    ...(taken ? { solution: taken.solution } : {}),
  };
}

/**
 * A design whose sizes the tool found, compared with every other operating point of the same sizes. The sizes follow
 * from what the sheet states, such as a typed gm/ID or a required voltage. So a point passes only if all of that holds
 * there too. A design that is the only one to pass stands. If only another point passes, the design is found again
 * beside that one. If each point misses something, the design stands with what it misses.
 *
 * In all other cases, the circuit can be at another point that passes. The sheet keeps its numbers then, but none of
 * the points is taken.
 */
function atSizes(design: Design, choice: Choice, sized: Sized): Design {
  const { untried } = sized.first;
  const solution =
    design.solution.untried || untried ? design.solution.withUntried(untried) : design.solution;
  const res = solution === design.solution ? design.res : choice.resultOf(solution);
  const { points, own } = withPoint(pointsIn(sized.first), (name) => valueAt(res, name));
  if (points.length < 2)
    return untried
      ? besideUntried({ res, solution }, choice, { ...sized, untried })
      : { res, solution };
  const { misses, missed, open } = standingOf(res.items ?? [], sized.isSize);
  const isMany = points.length > MOST_POINTS;
  // What misses without the voltages that differ misses at each point.
  const everywhere =
    missed.size && !isMany ? missedIn(sized.resultOf(sized.first)) : new Set<string>();
  const canPass = new Set([...missed].filter((key) => !everywhere.has(key)));
  const keptOpen = (
    { isUntried: _, ...standing }: PointsStanding,
    only?: TriedPoint,
  ): SheetResult => {
    const voltages = apartAt(points);
    const found = {
      ...{ points: points.length, ...standing },
      ...(only ? { onlyAt: only.voltages[voltages[0]] } : {}),
      ...(untried ? { untried } : {}),
    };
    return choice.resultOf(solution.asOneOf({ voltages, open: canPass, found }));
  };
  if (isMany) return { res: { ...keptOpen({}), ...listedIn(sized.first) }, solution };
  const held = triedAt(sized, points[own]).res;
  const tried = points.map((point, i): TriedPoint =>
    i === own
      ? {
          ...{ misses, open, res, solution, voltages: voltagesOf(point), isRead: true },
          ...(misses.length ? { toCompare: measuredIn(res) } : {}),
        }
      : triedAt(sized, point, (at) => sized.missedAt(at, held)),
  );
  const at = tried[own];
  const compared = comparedPoints(tried, !!untried, (t) =>
    (t === at ? choice : sized).leaves(t.res),
  );
  const { standing, unbroken } = compared;
  const isOpen = unbroken ? compared.design !== at : !!untried && canPass.size > 0;
  const only = (from: Design, shown: TriedPoint): Design => ({
    res: withPoints(
      shown.misses.length ? from.res : resultOfOnly(from, tried, choice.resultOf),
      ...([standing, tried, { shown, sized: shown }] as const),
    ),
    solution: from.solution,
  });
  if (!isOpen) return only(at, at);
  const other = compared.design && designBeside(compared.design, choice, sized);
  if (other && [...standingOf(other.res.items ?? []).open].every((i) => open.has(i)))
    return only(other, compared.design!);
  const kept = keptOpen(standing, compared.design);
  return { res: withPoints(kept, standing, tried, { sized: at }), solution };
}

/** The operating points of a circuit with known sizes: all of them, or the one that its searches found. */
function pointsIn({ points, ranges, valueOf }: Solution): readonly PointVoltages[] {
  if (points) return points;
  const only = [...ranges.keys()].flatMap((name) => {
    const v =
      nodeOfName(name.slice(sheetOf(name).length)) === undefined ? undefined : valueOf(name);
    return v === undefined ? [] : [[name, { low: v, high: v, at: v }] as const];
  });
  return only.length ? [new Map(only)] : [];
}

/** The design found again beside an operating point of its sizes, or undefined where the search does not end there or
 *  something misses. */
function designBeside(
  { voltages, res: point }: TriedPoint,
  { resultOf }: Choice,
  { beside }: Sized,
): Design | undefined {
  const solution = beside(point);
  const res = resultOf(solution);
  const isThere = isSamePoint(voltages, (name) => valueAt(res, name));
  return isThere && !standingOf(res.items ?? []).misses.length ? { res, solution } : undefined;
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
function atValue({ first, resultOf, solve }: Choice): Design {
  const res = resultOf(first);
  const design = { res, solution: first };
  const own: Tried = { solution: first, ...standingOf(res.items ?? []) };
  if (!own.misses.length) return design;
  const parts = first.otherParts();
  if (!parts.length || parts.length > MOST_OTHERS) return design;
  const others = parts.flatMap(([param, part]): Tried[] => {
    const solution = solve(new Map([[param, part]]));
    const at = standingOf(resultOf(solution).items ?? []);
    return [...at.open].every((i) => own.open.has(i)) ? [{ solution, ...at, param }] : [];
  });
  if (!others.length) return design;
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
  return { res: resultOf(solution), solution };
}
