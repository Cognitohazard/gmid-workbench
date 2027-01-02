// Which solution of a sheet is the design, where it has several. The relation of a search can cross its target
// more than once in the range that is searched, and a circuit of known sizes can have several operating points.
// Only the finished calculation shows what holds at each of them. So the sheet is calculated once more from each
// other start. This moves nothing to make a requirement hold, because each solution meets the relation of every
// search. Among solutions with other sizes that meet everything, the goal of the sheet decides. It never decides
// between two operating points of the same sizes, because the circuit does that. Pure; zero DOM.
//
// A requirement is read as its numbers say, without the error of the table (borderline.ts). A sweep and a map
// do not calculate that error, and they have to take the same solution as the sheet.

import { nodeOfName, nodeVoltageName } from '../expr';
import { sheetOf } from './meaning';
import type { Untried } from './report';
import type { Solution } from './search';
import { rankOf } from './verdict';
import { compareMisses } from './quantity';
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
import {
  decidesNothing,
  isMeasured,
  type DesignVerdict,
  type FailsData,
  type Item,
  type ItemRef,
} from './states';
import {
  childPath,
  PATH_SEP,
  PROVIDE_SEP,
  REGION_CHECK_ID,
  sizedDevices,
  type DesignCost,
  type ListedPoint,
  type MeasuredMiss,
  type Miss,
  type NoNumberAt,
  type OtherValue,
  type PointsStanding,
  type SheetResult,
} from './types';

/** The most other solutions that are calculated. */
const MOST_OTHERS = 8;
/** Two values of one search that are closer than this, as a part of a whole, are the same. */
const SAME_VALUE = 1e-5;

/** What does not hold in a design, and which of its items have no number, each by its key. */
interface Standing {
  readonly misses: readonly Miss[];
  /** How far the design is from what each of them asks, in the same order (apartBy). */
  readonly apart: readonly number[];
  readonly open: ReadonlySet<string>;
}

/** A solution with how it stands, and the part of its range that each search was sent to that was changed for it,
 *  in the order of the searches. */
interface Tried extends Standing, Design {
  readonly parts: StartIn;
  /** Which of the other solutions of each of these searches it is. */
  readonly places: ReadonlyMap<string, number>;
  /** The params that the last change of it found together. */
  readonly together: readonly string[];
}

/** The order in which a reader is told what does not hold. */
const ORDER: readonly Miss['kind'][] = ['region', 'source', 'range', 'requirement'];

/** What a requirement that fails says of a design. A region and the limit of a current source are physical, so a
 *  circuit that misses one of them cannot work. */
function failedMiss({ kind, path, name }: ItemRef, data: FailsData): Miss {
  const inst = path.join(PATH_SEP);
  const { region, currentSource } = data;
  if (region && name === REGION_CHECK_ID) return { kind: 'region', device: inst, region };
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
/** What tells an item from every other one of a result. */
export const keyOf = (i: ItemRef): string => `${i.kind} ${itemPath(i)}`;

/** How a design stands. `missed` has the keys of the items that miss, and that are not about a size. */
export function standingOf(
  items: readonly Item[],
  isSize: Sized['isSize'] = () => false,
): Standing & { readonly missed: ReadonlySet<string> } {
  const found: {
    readonly place: string;
    readonly key: string;
    readonly miss: Miss;
    readonly apart: number;
  }[] = [];
  const open = new Set<string>();
  for (const i of items) {
    if (i.status === 'ok' || decidesNothing(i)) continue;
    const place = itemPath(i);
    const key = keyOf(i);
    const cause = i.status === 'failed' ? i.cause : undefined;
    if (cause?.kind === 'fails') {
      const { lhs, rhs } = cause.data;
      found.push({ place, key, miss: failedMiss(i, cause.data), apart: apartBy(lhs, rhs) });
    } else if (cause?.kind === 'outside-range' && cause.data.value !== undefined) {
      const { value, unit, end, limit } = cause.data;
      const inUnit = unit === undefined ? {} : { unit };
      const miss: Miss = { kind: 'range', param: place, value, ...inUnit, end, limit };
      found.push({ place, key, miss, apart: apartBy(value, limit) });
    } else open.add(key);
  }
  // Of two misses of one kind, the first by name, so the order of the entries in the sheet changes no text.
  const before = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  found.sort(
    (a, b) => ORDER.indexOf(a.miss.kind) - ORDER.indexOf(b.miss.kind) || before(a.place, b.place),
  );
  return {
    misses: found.map(({ miss }) => miss),
    apart: found.map(({ apart }) => apart),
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
  /** The places of the results that the goal of the sheet prefers. */
  readonly preferred: (of: readonly SheetResult[]) => readonly number[];
  /** Whether two designs are one circuit with the same sizes, so they are two operating points of it. */
  readonly isSameCircuit: (a: SheetResult, b: SheetResult) => boolean;
  /** What a design costs. It is there where a reader is told what another design costs, and what lies between it and
   *  the design that is taken (OtherValue.between). */
  readonly costOf?: (res: SheetResult) => DesignCost;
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
  /** The current that the supplies deliver together in a result. */
  readonly supplied: (res: SheetResult) => number | undefined;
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

/** What is known of the other designs of a sheet, beside what each one gives at its design point. */
export interface OthersSaid {
  /** What does not hold in one away from its design point, by what it gives there. */
  readonly missOf?: (own: SheetResult) => OtherValue['breaks'];
  /** Another text says that there are more designs than were calculated. */
  readonly isCounted?: boolean;
}

/** A design that fits what a sheet states, such as one of two transistors that have its typed quantities. */
export interface Fit {
  /** What it gives at its design point, without the other operating points of its sizes. */
  readonly own: SheetResult;
  /** The same, compared with these points where the run asks for that. */
  readonly taken: () => Taken;
  /** A finished result of it with a note on each other design. */
  readonly withOthers: (res: SheetResult, said: OthersSaid) => SheetResult;
}

/** The designs that fit a sheet, in the order in which one is taken where they stand equal (bestFit). */
export interface Fits {
  readonly all: readonly Fit[];
  /** There are more, and they were not calculated. So nothing is known of every design. */
  readonly isPart?: true;
  /** The run was told that the sheet has one solution, so it did not look for others. */
  readonly isTakenAlone?: true;
}

/** The only design of a sheet. */
export const onlyFit = (taken: Taken): Fits => ({
  all: [{ own: taken.res, taken: () => taken, withOthers: (res) => res }],
});

/** Designs with something more in the result of each. */
export const withTaken = (fits: Fits, taken: (of: Taken, fit: Fit) => Taken): Fits => ({
  ...fits,
  all: fits.all.map((fit) => ({ ...fit, taken: once(() => taken(fit.taken(), fit)) })),
});

/** What a run asks of the solutions of a sheet. */
interface Wanted {
  /** The run holds hardware, so it keeps the value that each of its searches found. */
  readonly isHeld?: boolean;
  /** The other operating points of sizes that the tool found are not looked for, unless the searches of the sheet left
   *  out some values themselves. */
  readonly hasOnePoint?: boolean;
  /** The sheet is taken to have one solution, if it misses nothing there (Fits.isTakenAlone). */
  readonly hasOne?: boolean;
  /** The verdict of a result of this run with the error of the tables (comparedVerdict). It tells which of several
   *  operating points of typed sizes is shown, where none of them passes. */
  readonly compared?: (res: SheetResult) => DesignVerdict;
}

/** The designs that fit a sheet. With typed sizes, there is one, and it can have several operating points. */
export function fittingDesigns(
  choice: Choice,
  { isHeld, hasOnePoint, hasOne, compared }: Wanted,
): Fits {
  const { first, resultOf, withSizes, leaves } = choice;
  /** The result of a design where its other operating points are known, and are asked for with `isAsked`. */
  const amongPoints = ({ res, solution }: Design, isAsked: boolean): Design => {
    const { untried } = solution;
    const sized = isAsked || (untried && !isHeld) ? withSizes(res) : undefined;
    const own = sized && atSizes({ res, solution }, choice, sized);
    if (own) return untried?.isOfSizes ? besideUntried(own, choice, { ...choice, untried }) : own;
    const isKnown = !untried || untried.names.some((x) => solution.valueOf(x) === undefined);
    return first.points || isKnown
      ? { res, solution }
      : besideUntried({ res, solution }, choice, { ...choice, untried });
  };
  const withPoints = ({ res, solution }: Taken): Taken => {
    const of = solution ? amongPoints({ res, solution }, !isHeld && !hasOnePoint) : { res };
    return leaves(of.res) ? { ...of, res: { ...of.res, leavesPoint: 'not-compared' } } : of;
  };
  const alone = (taken: Taken): Fit => ({
    ...onlyFit(taken).all[0],
    taken: once(() => withPoints(taken)),
  });
  if (first.points) return { all: [alone(atPoint(choice, first.points, compared))] };
  const own = isHeld || (hasOne && !first.hasOtherGates) ? resultOf(first) : undefined;
  if (own && (isHeld || !standingOf(own.items ?? []).misses.length))
    return {
      all: [alone({ res: own, solution: first })],
      ...(isHeld ? {} : { isTakenAlone: true as const }),
    };
  const { all, isPart, withOthers } = valuesOf(choice);
  if (all.length === 1 && !isPart) return { all: [alone(all[0])] };
  const tried = new Map<Fit, Tried>();
  for (const t of all) {
    const fit: Fit = {
      own: t.res,
      taken: once(() => withPoints(t)),
      withOthers: (res, { missOf, isCounted }) =>
        withOthers(t, res, {
          missOf: (other) => {
            const [at] = [...tried].find(([, x]) => x === other)!;
            return missOf?.(at.own) ?? severalIn(at);
          },
          isCounted,
        }),
    };
    tried.set(fit, t);
  }
  return { all: [...tried.keys()], ...(isPart ? { isPart } : {}) };
}

/** That a design can be at several operating points that pass. Nothing misses at the point that was found, but the
 *  comparison with the other points leaves something open (Fit.taken). */
const severalIn = ({ own, taken }: Fit): OtherValue['breaks'] => {
  const [found, compared] = [own, taken().res].map(({ items = [] }) => standingOf(items));
  const isOpen = [...compared.open].some((key) => !found.open.has(key));
  return compared.misses.length || isOpen ? { kind: 'several-points' } : undefined;
};

/** The value of a calculation that is made where it is first asked for. */
export function once<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

/** A design at the only operating point that was found, where not every value of the voltages `untried` was tried.
 *  Another point can meet what misses at this one, except what misses without these voltages too. The same holds of
 *  another design, where sizes follow from them. */
function besideUntried(
  { res, solution }: Design,
  { resultOf, leaves }: Pick<Choice, 'resultOf' | 'leaves'>,
  of: Pick<Asked, 'first' | 'resultOf'> & Partial<Pick<Sized, 'isSize'>> & { untried: Untried },
): Design {
  const { misses, missed } = standingOf(res.items ?? [], of.isSize);
  const isLeft = !of.untried.isOfSizes && !misses.length && leaves(res);
  if (!missed.size && !isLeft) return { res, solution };
  const everywhere = missed.size
    ? missedIn(of.resultOf(of.first.withoutUntried(of.untried)))
    : new Set<string>();
  const open = new Set([...missed].filter((key) => !everywhere.has(key)));
  if (!open.size && !isLeft) return { res, solution };
  const { untried } = of;
  const found = { points: 1, untried, ...(isLeft ? { isLeft } : {}) };
  const kept = solution.asOneOf({ voltages: untried.names, open, found });
  return { res: resultOf(kept), solution: kept };
}

/** The first thing that does not hold in the items of a point, or what has no number there and has one in `known`. */
export function breaksIn(
  items: readonly Item[],
  known: readonly Item[],
): Miss | NoNumberAt | undefined {
  const { open } = standingOf(known);
  const [miss] = standingOf(items).misses;
  return (
    miss ??
    noNumberAt(
      items.filter((i) => !open.has(keyOf(i))),
      open,
    )
  );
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
  /** The current that the supplies deliver together there, where it is known. */
  readonly supplied: number | undefined;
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

const apartOf = (m: MeasuredMiss): number =>
  m.kind === 'requirement' ? apartBy(m.data.lhs, m.data.rhs) : apartBy(m.value, m.limit);

/** The sheet calculated at one operating point. `missedAt` says what it states besides its requirements that does not
 *  hold there. */
function triedAt(
  { solve, resultOf, supplied }: Asked,
  point: PointVoltages,
  missedAt: (res: SheetResult) => readonly MeasuredMiss[] = () => [],
): TriedPoint {
  const solution = solve(startAt(point));
  const res = resultOf(solution);
  const { misses, apart, open } = standingOf(res.items ?? []);
  const regions = (solution.missedRegions ?? []).filter(
    ({ device }) => !misses.some((m) => m.kind === 'region' && m.device === device),
  );
  const isRead = !solution.missedRegions;
  const stated = missedAt(res);
  return {
    misses: [...regions, ...misses, ...stated],
    // Nothing measures a region at a point that the sheet can't be calculated at.
    apart: [...regions.map(() => 1), ...apart, ...stated.map(apartOf)],
    open,
    res,
    solution,
    voltages: voltagesOf(point),
    isRead,
    supplied: supplied(res),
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
 * so none is taken then. If each point misses something, the sheet shows the one with the best verdict, and between
 * equal ones the one that misses the least. But where not every range was tried, none is taken then, because one that
 * was not found can pass.
 */
function atPoint(
  choice: Choice,
  points: readonly PointVoltages[],
  compared: Wanted['compared'],
): Taken {
  const { first, resultOf, leaves } = choice;
  if (points.length > MOST_POINTS) return { res: { ...resultOf(first), ...listedIn(first) } };
  const tried = points.map((point) => triedAt(choice, point));
  const { standing, unbroken, design } = comparedPoints(tried, !!first.untried, (t) =>
    leaves(t.res),
  );
  const shownAt = (t: TriedPoint, res = t.res): SheetResult =>
    withPoints(res, standing, tried, { shown: t });
  const verdictAt = compared && ((t: TriedPoint) => compared(shownAt(t)));
  const taken = design ?? (unbroken || first.untried ? undefined : bestBroken(tried, verdictAt));
  if (!taken)
    return { res: withPoints(resultOf(first.withStanding(standing)), standing, tried, {}) };
  const res = design ? resultOfOnly(design, tried, resultOf) : taken.res;
  return { res: shownAt(taken, res), solution: taken.solution };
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
  const { misses, apart, missed, open } = standingOf(res.items ?? [], sized.isSize);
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
          ...{ misses, apart, open, res, solution, voltages: voltagesOf(point), isRead: true },
          supplied: choice.supplied(res),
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
function listedPoint({ res, voltages, misses, supplied }: TriedPoint): ListedPoint {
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
    ...(supplied === undefined ? {} : { supplyCurrent: supplied }),
    misses,
  };
}

/** Two supply currents that are closer than this, as a part of a whole, are the same. */
const SAME = 1e-6;

/** How far two sides are from each other, as a part of the larger one. */
function apartBy(a: number, b: number): number {
  return a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
}

/** Compares two designs that both miss something: below zero where `a` is closer to one at which everything holds. What
 *  the circuit itself has to keep counts first, which is a region, a current source or a typed range. A transistor with
 *  almost no V_DS is so wide that it meets each requirement on its gm, but it is no design. So the number of these
 *  limits that are missed comes first, then how much each of them is missed, then the misses of the requirements. */
function closerOf(a: Standing, b: Standing): number {
  const isLimit = ({ kind }: Miss): boolean => kind !== 'requirement';
  const limits = ({ misses }: Standing): number => misses.filter(isLimit).length;
  const further = (isOf: (m: Miss) => boolean): number => {
    const [ofA, ofB] = [a, b].map(({ misses, apart }) => apart.filter((_, i) => isOf(misses[i])));
    return compareMisses(ofA, ofB);
  };
  return limits(a) - limits(b) || further(isLimit) || further((m) => !isLimit(m));
}

/** The point that is the nearest to one at which everything holds (closerOf). Of two that are equal in this, it is the
 *  one that takes more current from the supplies. Two mirrored states of a latch are equal in this too, and the first
 *  one stands. A point without numbers stands behind the others, because its result does not say what it misses. */
const leastBroken = (points: readonly TriedPoint[]): TriedPoint =>
  points.reduce((best, t) => {
    const by =
      Number(best.isRead) - Number(t.isRead) ||
      closerOf(t, best) ||
      (best.supplied ?? 0) * (1 + SAME) - (t.supplied ?? 0);
    return by < 0 ? t : best;
  });

/** The point with the best verdict among some that all miss something, and between equal ones the one that misses the
 *  least. Only a point at which each miss has an error can have another verdict than that one. */
function bestBroken(
  points: readonly TriedPoint[],
  verdictAt: ((t: TriedPoint) => DesignVerdict) | undefined,
): TriedPoint {
  const least = leastBroken(points);
  if (!verdictAt) return least;
  const isMeasured = ({ misses, toCompare }: TriedPoint): boolean =>
    toCompare?.length === misses.length;
  let best = { t: least, rank: rankOf('non-compliant') };
  for (const t of inOrder(points.filter(isMeasured), leastBroken)) {
    if (best.rank <= rankOf('borderline')) break;
    const rank = rankOf(verdictAt(t));
    if (rank < best.rank) best = { t, rank };
  }
  return best.t;
}

/** Some things in the order in which `next` takes them, each from what is left. */
function inOrder<T>(all: readonly T[], next: (left: readonly T[]) => T): T[] {
  const left = [...all];
  const order: T[] = [];
  while (left.length) order.push(...left.splice(left.indexOf(next(left)), 1));
  return order;
}

/** Every solution of a sheet, up to a fixed number of others: the first one, then those with one search changed, then
 *  those with two, and so on. A search is changed only after the ones before it, so each combination comes once. Params
 *  that are found together change together. */
function solutionsOf({ first, resultOf, solve }: Pick<Choice, 'first' | 'resultOf' | 'solve'>): {
  all: Tried[];
  /** The searches that have values among the solutions that are left out. */
  more: ReadonlySet<string>;
  /** Whether a search found no value where another solution is. */
  isUnfound: boolean;
} {
  const at = (solution: Solution, of: Pick<Tried, 'parts' | 'places' | 'together'>): Tried => {
    const res = resultOf(solution);
    return { solution, res, ...of, ...standingOf(res.items ?? []) };
  };
  const all = [at(first, { parts: new Map(), places: new Map(), together: [] })];
  let isUnfound = false;
  // The list grows while the loop runs, so each solution gives those with one change more.
  for (const { solution, parts, places } of all) {
    const others = solution.otherParts([...parts.keys()].at(-1));
    for (const [i, change] of others.entries()) {
      if (all.length > MOST_OTHERS)
        return { all, more: new Set(others.slice(i).flatMap((of) => [...of.keys()])), isUnfound };
      const changed = new Map([...parts, ...change]);
      const other = solve(changed);
      const together = [...change.keys()];
      const isFound = together.every((param) => other.valueOf(param) !== undefined);
      if (!isFound) {
        isUnfound ||= !hasJump(resultOf(other), together);
        continue;
      }
      const isOther = (param: string): boolean =>
        !isSameValue(other.valueOf(param)!, solution.valueOf(param)!);
      if (!together.some(isOther)) continue;
      const place = others.slice(0, i).filter((of) => of.has(together[0])).length;
      const own = together.map((param) => [param, place] as const);
      all.push(at(other, { parts: changed, places: new Map([...places, ...own]), together }));
    }
  }
  return { all, more: new Set(), isUnfound };
}

/** Whether the relation of one of `params` crosses its target in a jump, which is no solution. */
const hasJump = ({ items = [] }: SheetResult, params: readonly string[]): boolean =>
  items.some(
    (i) =>
      i.status === 'failed' &&
      i.kind === 'search' &&
      params.includes(itemPath(i)) &&
      'ended' in i.cause.data &&
      i.cause.data.ended.kind === 'step',
  );

/** The designs among the solutions of a sheet, and a result with what the other ones have (Fit.withOthers). */
interface ValuesOf {
  readonly all: readonly Tried[];
  readonly isPart: boolean;
  readonly withOthers: (
    own: Tried,
    res: SheetResult,
    said: {
      readonly missOf: (other: Tried) => OtherValue['breaks'];
      readonly isCounted: boolean | undefined;
    },
  ) => SheetResult;
}

/**
 * The designs of a sheet whose searches can end at several values. Those that miss nothing at the design point come
 * first. Among them, one that has more numbers comes before one that has fewer, and one at which the circuit can stay
 * before one that it leaves by itself. Then the goal of the sheet decides, and where the goal is the same, the lowest
 * values. The other designs follow, the closest one to a design that misses nothing first (closerOf).
 */
export function valuesOf(
  choice: Pick<
    Choice,
    'first' | 'resultOf' | 'solve' | 'preferred' | 'leaves' | 'isSameCircuit' | 'costOf'
  >,
): ValuesOf {
  const found = solutionsOf(choice);
  const { more, isUnfound } = found;
  const isPart = isUnfound || more.size > 0;
  const isPassing = (t: Standing): boolean => !t.misses.length;
  /** Whether `t` says more of a circuit than `other`, which is another operating point of it. */
  const isBefore = (t: Tried, other: Tried): boolean => {
    if (isPassing(t) !== isPassing(other)) return isPassing(t);
    if (isPassing(t))
      return (
        t.open.size < other.open.size ||
        (t.open.size === other.open.size && choice.leaves(other.res) && !choice.leaves(t.res))
      );
    return closerOf(t, other) < 0;
  };
  // Two operating points of one circuit are one design. Which of them holds is a question about the circuit
  // (atSizes), and one at which everything holds answers it at once.
  const all: Tried[] = [];
  for (const t of found.all) {
    const at = all.findIndex((other) => choice.isSameCircuit(other.res, t.res));
    if (at < 0) all.push(t);
    else if (isBefore(t, all[at])) all[at] = t;
  }
  if (all.length === 1 && !more.size) return { all, isPart, withOthers: (_, res) => res };

  const params = [...new Set(all.flatMap(({ parts }) => [...parts.keys()]))];
  const passing = all.filter(isPassing);
  const leaving = new Set(passing.length > 1 ? passing.filter((t) => choice.leaves(t.res)) : []);
  const firstOf = (of: readonly Tried[]): Tried => {
    const fewest = Math.min(...of.map(({ open }) => open.size));
    const whole = of.filter(({ open }) => open.size === fewest);
    const staying = whole.filter((t) => !leaving.has(t));
    const compared = staying.length ? staying : whole;
    const best = choice.preferred(compared.map(({ res }) => res)).map((i) => compared[i]);
    return lowest(best, params) ?? compared[0];
  };
  const closest = (of: readonly Tried[]): Tried =>
    of.reduce((best, t) => (closerOf(t, best) < 0 ? t : best));
  return {
    all: [
      ...inOrder(passing, firstOf),
      ...inOrder(
        all.filter((t) => !isPassing(t)),
        closest,
      ),
    ],
    isPart,
    withOthers: (one, res, { missOf, isCounted }) => {
      const breaksAt = (t: Tried): OtherValue['breaks'] =>
        t.misses[0] ??
        noNumberAt(t.res.items ?? [], one.open) ??
        missOf(t) ??
        (leaving.has(t) ? { kind: 'left' } : undefined);
      const values = new Map(
        params.map((param) => [param, besides(choice, { one, all, params, breaksAt }, param)]),
      );
      const noted = one.solution.withOthers({
        values,
        ...(more.size ? { moreOf: more, ...(isCounted ? {} : { moreThan: MOST_OTHERS }) } : {}),
      });
      return withNotesOf(res, choice.resultOf(noted));
    },
  };
}

/** The other values of `param`, beside the design `one` in all other searches, the nearest one first. */
function besides(
  choice: Pick<Choice, 'isSameCircuit' | 'costOf'>,
  {
    one,
    all,
    params,
    breaksAt,
  }: {
    readonly one: Tried;
    readonly all: readonly Tried[];
    readonly params: readonly string[];
    readonly breaksAt: (t: Tried) => OtherValue['breaks'];
  },
  param: string,
): OtherValue[] {
  const own = one.solution.valueOf(param) ?? NaN;
  const sized = new Map(sizedDevices(one.res).map((x) => [x.device, x]));
  /** The transistors of another design that differ from those of the one that is taken. */
  const devicesOf = ({ res }: Tried): Pick<OtherValue, 'devices' | 'hasOtherSizes'> => {
    if (choice.isSameCircuit(res, one.res)) return {};
    const devices = sizedDevices(res).filter((x) => {
      const { values } = sized.get(x.device) ?? x;
      return !['W', 'vgs'].every((q) => isSameValue(x.values[q], values[q]));
    });
    if (!devices.length) return {};
    const hasOtherSizes = devices.some(
      ({ device, W }) => !isSameValue(W, sized.get(device)?.W ?? W),
    );
    return { devices, ...(hasOtherSizes ? { hasOtherSizes } : {}) };
  };
  // The params that are found with it change with it, also where the design is not the first solution.
  const group = all.find(({ together }) => together.includes(param))?.together;
  const isBeside = (t: Tried): boolean =>
    params.every((p) => p === param || group?.includes(p) || isSamePlace(t, one, p));
  return all
    .filter((t) => t !== one && isBeside(t))
    .flatMap((t): OtherValue[] => {
      const value = t.solution.valueOf(param);
      if (value === undefined) return [];
      const breaks = breaksAt(t);
      if (breaks) return [{ value, breaks, ...devicesOf(t) }];
      const { devices, ...of } = devicesOf(t);
      if (!devices || !of.hasOtherSizes || !choice.costOf)
        return [{ value, ...(devices ? { devices } : {}), ...of }];
      const names = devices.map(({ device }) => device);
      const between = one.solution.between(param, value, names);
      const cost = choice.costOf(t.res);
      return [{ value, devices, ...of, cost, ...(between ? { between } : {}) }];
    })
    .sort((a, b) => Math.abs(a.value - own) - Math.abs(b.value - own));
}

/** The reports of a level that can name other solutions. */
type Noted = Pick<SheetResult, 'transistors' | 'ranges' | 'blocks' | 'warnings'>;

/** A finished result of a design with what the result `noted` of the same design says of the other ones. */
function withNotesOf<R extends Noted>(res: R, noted: Noted): R {
  const transistors = res.transistors?.map((t, i) => {
    const others = noted.transistors?.[i]?.sizing?.others;
    return others && t.sizing ? { ...t, sizing: { ...t.sizing, others } } : t;
  });
  const ranges = res.ranges?.map((r) => {
    const own = noted.ranges?.find(({ param }) => param === r.param);
    if (!own?.others) return r;
    const { others, hasMoreOthers, target } = own;
    return { ...r, others, ...(target ? { target } : {}), ...(hasMoreOthers && { hasMoreOthers }) };
  });
  const blocks = res.blocks?.map((b, i) =>
    noted.blocks?.[i]
      ? withNotesOf({ ...b, warnings: [] }, { ...noted.blocks[i], warnings: [] })
      : b,
  );
  const notes = noted.warnings.filter(({ rule }) => rule === 'sheet-other-value');
  return {
    ...res,
    ...(transistors ? { transistors } : {}),
    ...(ranges ? { ranges } : {}),
    ...(blocks ? { blocks } : {}),
    ...(notes.length ? { warnings: [...res.warnings, ...notes] } : {}),
  };
}

/** Whether two values that a search found are one, within the accuracy of a search. */
const isSameValue = (a: number, b: number): boolean =>
  Math.abs(a - b) <= SAME_VALUE * Math.max(Math.abs(a), Math.abs(b));

/** Whether the search of `param` ended at the same one of its solutions. The solution itself moves with the values of
 *  the other searches. */
const isSamePlace = (a: Tried, b: Tried, param: string): boolean =>
  a.places.get(param) === b.places.get(param);

/** The solution with the lowest values of `params`, where the first param counts first. */
const lowest = (of: readonly Tried[], params: readonly string[]): Tried | undefined =>
  of.reduce<Tried | undefined>((least, t) => {
    if (!least) return t;
    for (const param of params) {
      const [a, b] = [t, least].map(({ solution }) => solution.valueOf(param) ?? NaN);
      if (Number.isFinite(a - b) && !isSameValue(a, b)) return a < b ? t : least;
    }
    return least;
  }, undefined);

/** What has no number in a result: a transistor outside its table, else a value that was not found, else the first by
 *  name. `known` has no number at the design either, so only a value that was not found counts of it. */
function noNumberAt(items: readonly Item[], known: ReadonlySet<string>): NoNumberAt | undefined {
  const isOutside = (i: Item): boolean => i.status === 'failed' && i.cause.kind === 'outside-table';
  const isSearch = (i: Item): boolean => i.status === 'failed' && i.kind === 'search';
  const open = items
    .filter((i) => standingOf([i]).open.size && (isSearch(i) || !known.has(keyOf(i))))
    .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
  const one = open.find(isOutside) ?? open.find(isSearch) ?? open[0];
  if (!one) return undefined;
  const at = { kind: one.kind, path: one.path, name: one.name };
  return { kind: 'no-number', at, ...(isOutside(one) ? { isOutside: true } : {}) };
}
