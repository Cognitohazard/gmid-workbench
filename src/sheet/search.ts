// The searches that find the solved params of a sheet and its blocks. A param that depends on no other
// one is a one-unknown search inside a range (search). Params that depend on one another are found together
// (findGroup). Where this gives no answer, and the sheet declares a simplified circuit, a fixed number of repeated
// searches starts from the solution of that circuit (settle). solveTree puts the searches in order and gives
// the finished solve (Solution): the calculation with each param where its search landed, and why the others were not
// found. Pure, deterministic, never throws. Zero DOM.

import type { OutsideTable } from '../types';
import { REACHED } from '../constants';
import { scalarScope } from '../expr';
import {
  missingEnd,
  ranged,
  type Relation,
  GROUND,
  PATH_SEP,
  blockPath,
  childPath,
  failedParams,
  gateId,
  SIMPLIFICATION_NAMES,
  firstSimplification,
  type StartRefusal,
  type SimplificationName,
  type SolveFailure,
  type OtherSolutions,
  type PointsStanding,
  type RegionMiss,
  type SheetVar,
  type SourceRead,
  structureOrigin,
  type TurnBetween,
} from './types';
import { circuitGraph } from './structure';
import { partsOf, sheetOf } from './meaning';
import {
  relationsOf,
  searchPlan,
  searchedBehind,
  solvedReadBy,
  type StructureRelation,
} from './graph';
import {
  Calculation,
  missingBehind,
  stillValue,
  valuesAt,
  type Pass,
  type Reading,
  type Trial,
} from './calculate';
import type { Circuit } from './circuit';
import { freeNodes, type DirectionOf, type SourceValue } from './balances';
import type { Direction } from './bounds';
import { componentId } from './currents';
import { flatCircuit, type FlatElement } from './flat';
import { flowsAt, helpsAt } from './helps';
import { freeNodesWithSources } from './sources';
import { valueIn, voltageIn } from './readings';
import { nodeId } from './voltages';
import type { InLimit, PastInput } from './foundinputs';
import { Report, stoppedBy, type Failed, type Untried, unknownBlock } from './report';
import { valueText, type Solving } from './solved';
import { type Origin, undeterminedBy, type StructureGates } from './gate';
import type { LeftOut, PastEnd, ProofDirection, TableErrorReason, UntriedReason } from './proof';
import {
  noSolutionCause,
  type Cause,
  type NoSolutionRead,
  type NotDeterminedData,
  type ItemRef,
  type RelationData,
  type SearchData,
  type SearchEnd,
  type UnevaluableAt,
  type LimitData,
  type UnevaluablePoint,
  withSet,
  transistorRef,
  pathOfItem,
  readsOutside,
} from './states';
import { causeMessage, stepsOf } from './describe';
import { boundsIn } from './directions';
import { sideText } from './quantity';
import { evalFinite } from './scalar';
import { turnedAt } from './against';
import { problemAt } from './units';
import { failOn } from './derived';
import { itemsOf, structureCause, withFindings } from './items';
import { isRatio, namesAt } from './laws';
import { lengthsTriedIn } from './lengths';
import { isLine, membersOf, type LinedSheet } from './lines';
import { type Range } from './span';
import {
  behindOf,
  devicesBehind,
  onShiftedTable,
  withinTableError,
  withOwnLength,
  type ProofMargin,
} from './proofmargin';
import { foundBeside, slopesBeside, type Slopes } from './step';
import type { TableShift } from './tableshift';
import {
  paramsOfTree,
  rangesOfTree,
  readWiringRanges,
  searchRangeOf,
  wiringOf,
  type FoundRange,
  type NoRoom,
} from './ranges';
import { crossedParts, crosses, EQUAL_PARTS, equalPoints, FINEST, missOf } from './equalpoints';
import { startAt, type PointVoltages, type StartIn } from './severalpoints';
import type { Settings } from './settings';
import { andList } from '../units';
import {
  type Bracket,
  type NoneAlone,
  type Landed,
  type OpenSheet,
  type PointsFound,
  type FoundOfGroup,
  type Probe,
  type Run,
  type SearchedEnds,
  type SolveContext,
  type Stopped,
  type Unknown,
  calculationOf,
  evaluate,
  failAll,
  isOneValue,
  agreesAtLength,
  toleranceAtLength,
  isWithoutCurrent,
  largestIn,
  leaveOpen,
  readsSome,
  relationAt,
  relationSides,
  searchDataOf,
  severalValues,
  tolAt,
  isMetAt,
  steppedWith,
  trialOf,
} from './solvecontext';
import { findFromSizes, findGroup, missedRegionsIn, type Steps } from './fromsizes';
import { isNoneInLimit } from './together';

/** Whether a run takes `name` at a given value (Run.imposed). */
const isImposed = (imposed: Readonly<Record<string, number>> | undefined, name: string): boolean =>
  imposed !== undefined && Object.hasOwn(imposed, name);

/** The simplifications a document declares on itself, by name: the ones its findings must not ask
 *  to declare again. */
function declaredOn(doc: LinedSheet): SimplificationName[] {
  const list: unknown = doc.simplifications;
  if (!Array.isArray(list)) return [];
  return SIMPLIFICATION_NAMES.filter((n) =>
    list.some((s) => (typeof s === 'string' ? s : isPlainObject(s) ? s.name : undefined) === n),
  );
}

/** The simplifications the engine evaluates under which the structural analysis finds each of
 *  `names` alone: the ones that would separate a group of solved params that read each other.
 *  None applied; named only. */
export function separatedBy(doc: LinedSheet, names: readonly string[]): SimplificationName[] {
  // Whatever the sheet declares: the full circuit's result reads the same with a declaration as
  // without one.
  if (names.length < 2) return [];
  const own = (set: readonly string[]): string[] => set.filter((n) => sheetOf(n) === '');
  return SIMPLIFICATION_NAMES.filter((s) => {
    const sets = circuitGraph(structureOrigin(doc), { assume: [s] }).searched.map(own);
    // One that its relation gives directly is in no set.
    return names.every((n) => !sets.some((set) => set.length > 1 && set.includes(n)));
  });
}

/** The simplifications under which some params no longer depend on one another, and those that their sheet declares. */
const separationOf = (
  set: readonly Unknown[],
): Record<'by' | 'declared', readonly SimplificationName[]> => ({
  by: separatedBy(
    set[0].doc,
    set.map(({ p }) => p.name),
  ),
  declared: declaredOn(set[0].doc),
});

/** Whether a document's tree declares a simplification the engine evaluates, on a sheet or on a
 *  block entry. */
export function declaresSimplification(doc: LinedSheet): boolean {
  const named = (list: unknown): boolean => firstSimplification(list) !== undefined;
  return (
    named(doc.simplifications) ||
    membersOf(doc).some(
      (b) =>
        named(b.simplifications) ||
        (!isLine(b) && b.doc !== undefined && declaresSimplification(b.doc)),
    )
  );
}

/** A value that is a plain object (not null, not an array). */
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Probes one search may spend, approximately — a backstop far above what a search needs on a
 *  finite range (the interpolation steps fall back to halving whenever they stop gaining, so
 *  twenty-odd halvings bound it in practice); the shared budget is the real ceiling. It is checked
 *  once per step, so a step that stops to go round a stretch that does not evaluate, or to narrow
 *  a closed bracket, can carry one search a few tens of probes past it. */
const SEARCH_MAX_PROBES = 200;

/** A search whose relation gives no number across its stretch, at one point only, or across its
 *  crossing: it cannot be calculated, with where, and what the engine found giving no number. `lead`
 *  is the point that gives the reason. */
function unevaluableCause(member: SearchData, at: UnevaluableAt, lead?: UnevaluablePoint): Cause {
  // What stopped it, for a reader of the cause alone: the part read beyond its table where there
  // was one, else the first item that failed at `lead`.
  const outside = lead && outsideOf(lead.failed);
  const by = outside ? transistorRef(outside.device) : lead?.failed[0]?.ref;
  return {
    kind: 'cannot-evaluate',
    data: {
      why: 'not-finite',
      name: member.unknown,
      reason: lead?.reason ?? '',
      unevaluable: { member, at },
      ...(by ? { by } : {}),
      ...(outside ? { outside } : {}),
    },
  };
}

export function unknownOf(
  doc: LinedSheet,
  path: string,
  p: SheetVar,
  ranges: ReadonlyMap<string, FoundRange>,
): Unknown {
  const id = `${path}${p.name}`;
  const read = ranges.get(id);
  const { lhs, rhs } = p.relation as Relation;
  const what = `solved param "${p.name}"`;
  // One that states no range and has none to read is not searched (`rangeless` in solveLevel).
  const range = searchRangeOf(p, what, read);
  const [first, last] = range.range;
  const [from, to] = range.author ?? range.range;
  // A table holds nothing beyond its ends.
  const [lo, hi] =
    range.from === 'table' ? [Math.max(from, first), Math.min(to, last)] : [from, to];
  const span = hi - lo;
  const least = lo > 0 || hi < 0 ? Math.min(Math.abs(lo), Math.abs(hi)) : span;
  const wiring = read && 'range' in read ? read.wiring : undefined;
  const beyond = read && 'range' in read ? read.beyond : undefined;
  const permits = wiring?.isPassed ? undefined : wiring && (beyond ?? wiring.range);
  return { id, path, doc, p, lhs, rhs, what, lo, hi, span, least, range, permits, beyond };
}

/** How far a relation may read from zero through its own rounding alone: a few units in the last
 *  place of its larger side. A param that is a small term beside a much larger one, such as a
 *  5 fA share of a 2 mA sum, can move less than that across its own tolerance. Its slope then
 *  reads zero, and without this allowance a crossing one unit wide would read as a step. */
const ROUNDING_ULPS = 4;

const roundingOf = (lhs: number | undefined, rhs: number | undefined): number =>
  ROUNDING_ULPS * Number.EPSILON * Math.max(Math.abs(lhs ?? 0), Math.abs(rhs ?? 0));

/** The band a relation must read within at `p` for the param there to be within its tolerance
 *  `tol` of the root: the slope times that tolerance, widened by the relation's rounding. */
const bandAt = (p: Probe, slope: number, tol: number): number =>
  slope * tol + roundingOf(p.lhs, p.rhs);

/** Where the searches of the top sheet's own params start (startInWiring). */
interface Start {
  /** The params held at the simplified circuit's values, with those values. */
  readonly held: Readonly<Record<string, number>>;
  /** Those that its wiring does not allow at their values. */
  readonly refused: readonly StartRefusal[];
  /** The devices that do not size where the searches would start. */
  readonly unsized?: { device: string; outside?: OutsideTable }[];
}

/** The same with the params that searches in turn then looked for from there (settle). */
type StartUsed = Start & { readonly inTurn: ReadonlySet<string> };

/**
 * The simplified circuit's values the full circuit's params may be held at (Run.start): each
 * one that lies inside the range the full circuit's wiring allows its wire, read with every other
 * param held at its own simplified value; and, for each that does not, where it lies and which
 * wire bounds it (StartRefusal), kept for the report. The simplified circuit does not read a drain,
 * so its values can order two wires the full circuit cannot. Only the top sheet's own params are
 * held so. One that its relation gives is calculated, and only bounds its neighbours here.
 */
function startInWiring(
  { run, calc, unknowns: all }: Pick<SolveContext, 'run' | 'calc' | 'unknowns'>,
  { unknowns, calculated }: OpenSheet,
  start: Readonly<Record<string, number>>,
  valueOf: (id: string) => number | undefined,
): Start {
  const own = [...unknowns, ...calculated];
  const names = own.map((u) => u.p.name);
  const solved = new Set(names);
  const searched = new Set(unknowns.map((u) => u.p.name));
  const wiring = wiringOf(run.circuit, names);
  const byName = new Map(own.map((u) => [u.p.name, u]));
  // Read again until nothing more is refused: a param sent to the middle of its range bounds its
  // neighbours there, not at its simplified value.
  const held: Record<string, number> = {};
  const refused: StartRefusal[] = [];
  for (const n of names) if (start[n] !== undefined) held[n] = start[n];
  for (let round = 0; round <= unknowns.length; round++) {
    const reads = readWiringRanges(
      wiring,
      names,
      new Map(
        own.map((u): [string, [number, number]] => {
          const v = held[u.p.name];
          if (v !== undefined) return [u.p.name, [v, v]];
          if (start[u.p.name] !== undefined) {
            const mid = middleOf(u);
            return [u.p.name, [mid, mid]];
          }
          return [u.p.name, u.range.author ?? u.range.range];
        }),
      ),
      (atom) => (solved.has(atom) ? undefined : (valueOf(`p:${atom}`) ?? valueOf(atom))),
      (n) => (byName.get(n) as Unknown).p.unit,
      { once: true },
    );
    const now: StartRefusal[] = [];
    for (const u of unknowns) {
      const v = held[u.p.name];
      if (v === undefined) continue;
      const read = reads.get(u.p.name);
      const w = read && 'range' in read ? read : u.range.wiring;
      if (!w || (v >= w.range[0] && v <= w.range[1])) continue;
      const side = v < w.range[0] ? 'below' : 'above';
      now.push({
        name: u.p.name,
        value: v,
        ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
        side,
        wire: w[side],
        at: w.range[side === 'below' ? 0 : 1],
      });
    }
    // A wire out of order with a neighbour that is another param's wire puts both out of order:
    // that param is not held at its value either.
    for (const f of [...now]) {
      const other = [...(wiring?.wires ?? [])].find(
        ([q, w]) =>
          q !== f.name && searched.has(q) && w.wires.includes(f.wire) && held[q] !== undefined,
      );
      if (!other || now.some((g) => g.name === other[0])) continue;
      const q = byName.get(other[0]) as Unknown;
      now.push({
        name: q.p.name,
        value: held[q.p.name],
        ...(q.p.unit !== undefined ? { unit: q.p.unit } : {}),
        side: f.side === 'below' ? 'above' : 'below',
        wire: wiring?.wires.get(f.name)?.wires[0] ?? f.name,
        at: f.value,
      });
    }
    if (!now.length) break;
    for (const f of now) delete held[f.name];
    refused.push(...now);
  }
  // The full circuit evaluated once where its searches would start: a device it cannot size
  // there sends every member to the middle of its range, so a search fails for a reason of the
  // circuit and not of where it started.
  const kept = Object.fromEntries(Object.entries(held).filter(([n]) => searched.has(n)));
  const unsized = Object.keys(kept).length
    ? unsizedIn(
        calc.run(
          Object.fromEntries([...all.values()].map((u) => [u.id, kept[u.id] ?? middleOf(u)])),
        ),
      )
    : [];
  return unsized.length ? { held: {}, refused, unsized } : { held: kept, refused };
}

/** The number of steps between the points that seenOver reads. */
const SEEN_AT = 8;

/** Where a search with nothing to start from starts: the middle of its range. */
const middleOf = (u: Unknown): number => (u.lo + u.hi) / 2;

/**
 * Whether a search that found no crossing proves that there is no solution, or the first reason that it
 * does not. The verdict is noSolutionCause's. The search says how far it missed a solution. Where it does not
 * compare this with the error of the table, the whole range of a voltage of known sizes can say more.
 */
function proofOf(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  data: SearchData,
): ProofDirection | undefined {
  if (data.stage !== 'physical') return undefined;
  if (also.length)
    return {
      shown: false,
      reason: { kind: 'group', members: [u.p.name, ...also.map((o) => o.p.name)] },
    };
  const none = ctx.none.get(u.id);
  if (!none) return undefined;
  const { direction, outside, notSearched, earlier, widths } = none;
  const currentSource = heldBySource(ctx, u);
  const bySource = currentSource ? { currentSource } : {};
  if (notSearched) return { shown: false, reason: notSearched };
  if (outside) {
    const { device, quantity, asked, held } = outside;
    const axis = quantity.toLowerCase();
    return {
      shown: false,
      reason: {
        kind: 'table-reach',
        device,
        axis,
        asked: [asked, asked],
        held: [held[0], held[1]],
      },
    };
  }
  if (earlier !== undefined) return { shown: false, reason: { kind: 'earlier', name: earlier } };
  if (!direction) return { shown: false, reason: { kind: 'circuit' } };
  if (direction.shown) {
    const outside = direction.inRegions ? leftOutOf(ctx, u, none.near ?? []) : [];
    const left = { ...(outside.length ? { outside } : {}), ...(widths ? { widths } : {}) };
    return aboutFull(ctx, { ...direction, ...seenOver(ctx, u, data), ...left, ...bySource });
  }
  const { reason } = direction;
  return { shown: false, reason: { ...reason, ...closestMiss(ctx, u, data, none), ...bySource } };
}

/**
 * What the range of a search shows at a fixed number of points: which way the relation of `u` moves, where it moves one
 * way only, and the transistors that go past an end of their table. Where the relation comes closest between the ends, the
 * point is kept for the text (SearchedEnds.between).
 */
function seenOver(
  ctx: SolveContext,
  u: Unknown,
  { relation }: SearchData,
): Pick<Extract<ProofDirection, { shown: true }>, 'way' | 'past'> {
  const read = readOver(ctx, u);
  const values = read.flatMap((p) => p?.g ?? []);
  const [way, ...ways] = values.slice(1).map((g, i) => Math.sign(g - values[i]));
  const isOneWay = !!way && ways.every((other) => other === way);
  if (!isOneWay) keepClosest(ctx, u, relation, read);
  const past = new Map(
    read
      .flatMap((p) => {
        const causes = p?.stopped().map(({ cause }) => cause) ?? [];
        // A transistor with a V_DS of the other sign has no operating point there, whatever its table holds.
        return causes.some(isTurned) ? [] : causes.flatMap((cause) => pastEnd(cause) ?? []);
      })
      .map((end) => [end.device, end] as const),
  );
  return {
    ...(isOneWay ? { way: way > 0 ? 'rising' : 'falling' } : {}),
    ...(past.size ? { past: [...past.values()] } : {}),
  };
}

/** Whether a transistor was outside its table with a V_DS of the other sign. */
const isTurned = (cause: Cause): boolean =>
  cause.kind === 'outside-table' &&
  cause.data.quantity === 'vds' &&
  cause.data.asked * (cause.data.held[0] + cause.data.held[1]) < 0;

/** How far a relation misses zero at a point. The miss of a ratio is on its logarithm. */
const farOf = (relation: RelationData, p: Probe | undefined): number =>
  Math.abs(isRatio(relation) ? Math.log1p(Math.max(p?.g ?? Infinity, -1)) : (p?.g ?? Infinity));

/** Keeps the point at which the relation of `u` comes closest to zero, for the text (SearchedEnds.between). `read` are
 *  points at equal distances over its range. Nothing is kept where the relation is as close at an end. */
function keepClosest(
  ctx: SolveContext,
  u: Unknown,
  relation: RelationData,
  read: readonly (Probe | undefined)[],
): void {
  const ends = ctx.searchedEnds.get(u.id) as SearchedEnds;
  const { probe } = searcher(ctx, u, []);
  const far = read.map((p) => farOf(relation, p));
  const i = far.indexOf(Math.min(...far));
  const [from, to] = u.range.range;
  const at = (k: number): number => from + ((to - from) * k) / (read.length - 1);
  const missAt = (x: number): number => -farOf(relation, probe(x));
  const { x } = closeIn(missAt, at(Math.max(i - 1, 0)), at(Math.min(i + 1, read.length - 1)), 7, 0);
  const inside = probe(x);
  const closest = farOf(relation, inside) < far[i] ? inside : read[i];
  const least = Math.min(farOf(relation, ends.lo), farOf(relation, ends.hi));
  if (farOf(relation, closest) < least) ends.between = closest;
}

/** The relation of `u` at SEEN_AT + 1 points of its range. */
function readOver(ctx: SolveContext, u: Unknown): readonly (Probe | undefined)[] {
  const [from, to] = u.range.range;
  const { probe } = searcher(ctx, u, []);
  return Array.from({ length: SEEN_AT + 1 }, (_, i) => probe(from + ((to - from) * i) / SEEN_AT));
}

/** The end of its table that a transistor went past with its gate or its body. */
function pastEnd(cause: Cause): PastEnd | undefined {
  if (cause.kind !== 'outside-table') return undefined;
  const { device, quantity, asked, held } = cause.data;
  const axis = quantity.toLowerCase();
  if (axis !== 'vgs' && axis !== 'vsb') return undefined;
  const isBelow = asked < held[0];
  return { device, axis, end: held[isBelow ? 0 : 1], side: isBelow ? 'below' : 'above' };
}

/** The parts of the range of `u` in which a transistor is outside its region, around some voltages at which the relation
 *  can hold. */
function leftOutOf(ctx: SolveContext, u: Unknown, near: readonly number[]): LeftOut[] {
  const { lo, hi } = ctx.searchedEnds.get(u.id) as SearchedEnds;
  const { probe, tol } = searcher(ctx, u, []);
  const missedAt = (x: number): readonly RegionMiss[] => {
    const p = probe(x);
    return p ? missedRegionsIn(p.pass) : [];
  };
  const out = new Map<string, LeftOut>();
  for (const x of near)
    for (const { device, region } of missedAt(x)) {
      const isOut = (at: number): boolean => missedAt(at).some((m) => m.device === device);
      const known = out.get(device)?.at;
      if (known && known[0] <= x && known[1] >= x) continue;
      const [from, to] = [lo.x, hi.x].map((end) => {
        if (isOut(end)) return end;
        let [inside, outside] = [end, x];
        while (Math.abs(inside - outside) > tol(x)) {
          const middle = (inside + outside) / 2;
          if (isOut(middle)) outside = middle;
          else inside = middle;
        }
        return outside;
      });
      out.set(device, { device, region, at: [from, to], conducts: to - from });
    }
  return [...out.values()];
}

/** How far the relation of `u` misses where it comes closest, or at the closest of the voltages where the error of the
 *  tables leaves a solution possible. */
function closestMiss(
  ctx: SolveContext,
  u: Unknown,
  { relation }: SearchData,
  { near = [] }: NoneAlone,
): Partial<Pick<TableErrorReason, 'miss' | 'error' | 'source'>> {
  const { probe } = searcher(ctx, u, []);
  keepClosest(ctx, u, relation, readOver(ctx, u));
  const ends = ctx.searchedEnds.get(u.id) as SearchedEnds;
  const { lo, hi, between = lo } = ends;
  const far = (p: Probe): number => farOf(relation, p);
  const closestOf = (of: readonly Probe[]): Probe[] =>
    of.length ? [of.reduce((a, b) => (far(b) < far(a) ? b : a))] : [];
  const [closest, ...other] = [
    ...closestOf([lo, hi, between]),
    ...closestOf(near.flatMap((x) => probe(x) ?? [])),
  ];
  const of = { u, relation, onShift: shiftedSearches(ctx, u.id) };
  for (const at of [closest, ...other]) {
    const { open } = marginAt(ctx, of, at);
    if (open?.kind !== 'table-error') continue;
    if (at !== lo && at !== hi) ends.between = at;
    const { miss = far(at), error, source } = open;
    return { miss, ...(error === undefined ? {} : { error }), ...(source ? { source } : {}) };
  }
  return { miss: far(closest) };
}

/** What the error of the tables says of the relation of a search at one point. */
function marginAt(ctx: SolveContext, { u, relation, onShift }: ReadAt, at: Probe): ProofMargin {
  // The miss of a ratio is taken on its logarithm. A ratio of two currents can be a million, and still be off
  // by a small part of itself alone. A ratio that is not positive has no logarithm. One of its sides is then off by
  // all of itself.
  const onLog = isRatio(relation) && (at.g as number) > -1;
  const read = (g: number): number => (onLog ? Math.log1p(Math.max(g, -1)) : g);
  const margin = withinTableError(
    read(at.g as number),
    devicesBehind(ctx.run.circuit, [`p:${u.id}`], at.pass, at.pass),
    (shift) => {
      const on = onShift(shift);
      const g = on && searcher(on.ctx, on.u, []).probe(at.x)?.g;
      return g === undefined ? undefined : read(g);
    },
    (of) => withOwnLength(ctx.run.circuit.tree, of),
  );
  const { open } = margin;
  if (open?.kind !== 'table-error') return margin;
  const miss = isRatio(relation) && !onLog ? { miss: Infinity, error: undefined } : {};
  return { open: { ...open, ...miss } };
}

/** The search whose relation is read (marginAt). */
interface ReadAt {
  readonly u: Unknown;
  readonly relation: RelationData;
  /** The same search on each shifted table. */
  readonly onShift: (shift: TableShift) => ShiftedSearch | undefined;
}

/** The part of a stretch that is left where it is divided by the golden ratio. */
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/** Reads `read` at points that close in on its highest value from `lo` to `hi`, in `steps` steps at most, until it
 *  reaches `enough`. Gives the higher one of the last two. After 7 steps they are about a fiftieth of that stretch apart,
 *  where a smooth curve is within a thousandth of its highest value. After 10 steps it is less than a hundredth. */
function closeIn(
  read: (x: number) => number,
  lo: number,
  hi: number,
  steps: number,
  enough: number,
): { readonly x: number; readonly y: number } {
  const at = (x: number): { x: number; y: number } => ({ x, y: read(x) });
  let [low, high] = [at(hi - GOLDEN * (hi - lo)), at(lo + GOLDEN * (hi - lo))];
  for (let i = 0; i < steps && Math.max(low.y, high.y) < enough; i++)
    if (low.y >= high.y) {
      [hi, high] = [high.x, low];
      low = at(hi - GOLDEN * (hi - lo));
    } else {
      [lo, low] = [low.x, high];
      high = at(lo + GOLDEN * (hi - lo));
    }
  return low.y >= high.y ? low : high;
}

/** One search on a shifted table, with the values before it found there. */
interface ShiftedSearch {
  readonly ctx: SolveContext;
  /** Over the whole range. A range on the sheet picks a root, and says nothing about the values outside it. */
  readonly u: Unknown;
}

/** The search of `id` on each shifted table, opened once. There is none where a value before it is not found. */
function shiftedSearches({ run }: SolveContext, id: string): ReadAt['onShift'] {
  const opened = new Map<string, ShiftedSearch | undefined>();
  const open = (shift: TableShift): ShiftedSearch | undefined => {
    const circuit = onShiftedTable(run.circuit, shift);
    const gates = onlyBehind(circuit, run.gates, [`p:${id}`]);
    const { ctx, steps } = openSolve({ ...run, circuit, gates, repeats: run });
    const refused = ctx.failed.length;
    const at = steps.findIndex((names) => names.includes(id));
    if (at > 0) runSteps(ctx, steps.slice(0, at));
    // A transistor that the shift puts beyond its table leaves nothing to search.
    const u = ctx.failed.length > refused ? undefined : ctx.unknowns.get(id);
    if (!u) return undefined;
    const [lo, hi] = u.range.range;
    return { ctx, u: { ...u, lo, hi } };
  };
  return (of) => {
    const key = [of.shift.axis, of.shift.by, ...of.devices].join(' ');
    if (!opened.has(key)) opened.set(key, open(of));
    return opened.get(key);
  };
}

/**
 * Why an input can still have a voltage inside its limit, where its voltage was found outside. No `open` where the
 * tables as they are hold none. What their error does to the input is asked of the design with the sizes that were found
 * (tableerror.ts). An input that was not searched follows from other values, so it has another voltage only where one of
 * those has another solution.
 */
function openInLimit(ctx: SolveContext, steps: Steps, id: string, at: PastInput): InLimit {
  const untried = { names: [id] };
  const open = severalValues([id], { points: 1, untried, hasNumbers: true })[0].cause;
  const { levels, graph, top } = ctx.run.circuit;
  // A transistor that is an open circuit at the voltage that was found can conduct at another one.
  const canConduct = [...levels].some(
    ([path, { line }]) =>
      line?.off?.isOpen && searchedBehind(graph, [`d:${path}vgs`, `d:${path}vds`]).length > 0,
  );
  if (canConduct) return { open };
  // A gate of a sized design stays at its voltage.
  const behind = searchedBehind(graph, [nodeId(at.wire)]);
  if (!behind.length) return {};
  const u = ctx.unknowns.get(id);
  const searched = u?.range.wiring ? { searched: u.range.wiring.range } : {};
  // A design with known sizes has an input to find only where the error of the tables is asked for (inputErrors), and
  // that one tells what is inside (insideWithError).
  if (!isLine(top.at) && top.at.sized) return { open };
  const isBehind = (name: string): boolean => name === id || behind.includes(name);
  const place = steps.reduce((last, of, i) => (of.some(isBehind) ? i : last), -1);
  const names = steps[place] ?? [];
  const isGroup = groupOf(ctx, names[0])?.isOutside;
  if (!isGroup && areTried(ctx, steps, behind)) return searched;
  if (!names.length) return { open };
  return isNoneInLimit(ctx, names, steps.slice(place + 1).flat(), at) ? searched : { open };
}

/** What the error of the tables says of the voltage from the lowest of the nodes `low` to the highest of the
 *  nodes `high`, which is below zero in `pass` (marginOfSign). */
function marginBetween(
  ctx: SolveContext,
  pass: Pass,
  high: readonly string[],
  low: readonly string[],
): ProofMargin | undefined {
  const ids = [...high, ...low].flatMap((w) => (w === GROUND ? [] : [nodeId(w)]));
  return marginOfSign(ctx, pass, ids, (valueOf) => {
    const voltageOf = (w: string): number => (w === GROUND ? 0 : valueOf(nodeId(w)));
    return Math.max(...high.map(voltageOf)) - Math.min(...low.map(voltageOf));
  });
}

/**
 * What the error of the tables says of the sign of the number that `read` makes of the unknowns `ids`. Undefined
 * where a value that is searched for is behind it and can have a second root, because another design can then have
 * another number. Undefined too where the number can be zero within the tolerance of these searches.
 */
function marginOfSign(
  ctx: SolveContext,
  pass: Pass,
  ids: readonly string[],
  read: (valueOf: (id: string) => number) => number,
): ProofMargin | undefined {
  const { run } = ctx;
  const { circuit } = run;
  const searched = searchedBehind(circuit.graph, ids);
  if (searched.some((name) => !ctx.fromSizes.has(name))) return undefined;
  const numberIn = ({ of, values }: Pass): number =>
    read((id) => values[of.order.cell.get(id) as number] ?? NaN);
  const number = numberIn(pass);
  const moves = searched.map((name) => {
    const tol = tolAt(ctx.unknowns.get(name)!, ctx.at[name], run.settings.solveTolRel);
    const beside = [tol, -tol].map((by) => evaluate(ctx, { ...ctx.at, [name]: ctx.at[name] + by }));
    return Math.max(...beside.map((to) => Math.abs(numberIn(to) - number)));
  });
  // Where a value beside the found one gives no number, this shows nothing either.
  if (!(moves.reduce((sum, by) => sum + by, 0) < Math.abs(number))) return undefined;
  return withinTableError(
    number,
    devicesBehind(circuit, ids, pass, pass),
    (shift) => {
      const shifted = onShiftedTable(circuit, shift);
      const gates = onlyBehind(shifted, run.gates, ids);
      const { ctx: on, steps } = openSolve({ ...run, circuit: shifted, gates, repeats: run });
      const again = searched.length ? runSteps(on, findFromSizes(on, steps)) : evaluate(on);
      if (searched.some((name) => !on.fromSizes.has(name))) return 'unproved';
      const moved = numberIn(again);
      return Number.isFinite(moved) ? moved : undefined;
    },
    (of) => withOwnLength(circuit.tree, of),
  );
}

/** What the error of the tables says of the direction of the current of a source (marginOfSign). */
const marginOfDirection = (
  ctx: SolveContext,
  pass: Pass,
  source: FlatElement,
): ProofMargin | undefined => {
  const id = componentId(source);
  return marginOfSign(ctx, pass, [id], (valueOf) => valueOf(id));
};

/** The gates of a circuit that calculate only what the unknowns `of` and the transistors at the paths `also`
 *  rest on. A transistor is calculated as a whole, so all that it reads is among it, even where the unknown
 *  reads only its typed current. */
function onlyBehind(
  { graph, levels }: Circuit,
  gates: StructureGates,
  of: readonly string[],
  also: readonly string[] = [],
): StructureGates {
  let behind = behindOf(graph, of, also);
  for (let known = -1; known < behind.devices.size;) {
    known = behind.devices.size;
    behind = behindOf(graph, of, [...also, ...behind.devices]);
  }
  const isBehind = (x: string): boolean => {
    const { kind, path } = partsOf(x);
    return behind.ids.has(x) || (kind === 'device' && behind.devices.has(path));
  };
  const read = [...levels].flatMap(([path, { line }]) =>
    line ? [`d:${path}W`, `d:${path}vgs`] : [],
  );
  const rest = [...relationsOf(graph).keys(), ...read].filter((x) => !isBehind(x));
  const from: Origin = { level: '', name: of[0] };
  return {
    ...gates,
    withheld: new Map([...rest.map((x) => [x, from] as const), ...gates.withheld]),
  };
}

/** The current source that alone keeps a searched node within its range, where the relation of the search is
 *  closest to zero at that end. Past the other end, the relation is further from zero. If the relation is the
 *  V_GS of a transistor, that one needs too much, and its line states what sets it. */
function heldBySource(ctx: SolveContext, u: Unknown): SourceRead | undefined {
  const free = freeNodeOf(ctx, u, false);
  if (free?.kind !== 'free-node' || free.source?.kind !== 'I' || freeNodeOf(ctx, u))
    return undefined;
  const { lo, hi } = ctx.searchedEnds.get(u.id) ?? {};
  const [low, high] = [lo, hi].map((end) => Math.abs(end?.g ?? Infinity));
  if ((low <= high ? 'below' : 'above') !== free.side) return undefined;
  return { name: free.source.name };
}

/** The node that lets the voltage `u` pass an end of the range that its wiring gives, if there is one: the
 *  circuit does not keep it below, or above, every voltage that is known (freeNodes). That is the same on
 *  a shifted table, where most of the circuit is left out. */
function freeNodeOf(
  ctx: SolveContext,
  { p, range: { wires = [], wiring } }: Unknown,
  sourcesHold = true,
): UntriedReason | undefined {
  if (!wiring || ctx.run.repeats) return undefined;
  const pass = anyPass(ctx);
  const { levels, top } = ctx.run.circuit.tree;
  const flat = flatCircuit(levels.values());
  const currentOf = sourceCurrentsIn(ctx);
  const [lo, hi] = wiring.range;
  const voltageOf = (w: string): number | undefined =>
    w === GROUND ? 0 : stillValue(pass, nodeId(w));
  const directionOf = directionOfIn(ctx);
  const freeFrom = sourcesHold
    ? freeNodesWithSources(flat, currentOf, voltageOf, directionOf)
    : freeNodes(flat, currentOf, directionOf);
  for (const side of ['below', 'above'] as const) {
    const keeps = (w: string): true | undefined => {
      const v = voltageOf(w);
      if (v === undefined) return undefined;
      return (side === 'below' ? v >= lo - AT_END : v <= hi + AT_END) || undefined;
    };
    const free = wires.map((w) => freeFrom(w, side, keeps));
    const [at] = free;
    if (!at || free.includes(undefined)) continue;
    const { wire, source, part, transistor } = at;
    if (transistor !== undefined)
      return { kind: 'turned', ...turnedAt(ctx.run.circuit.tree, transistor) };
    const by = source && {
      name: childPath(source.sheet.inst, source.element.name),
      kind: source.element.kind === 'V' ? ('V' as const) : ('I' as const),
    };
    const what = { ...(by ? { source: by } : {}), ...(part === undefined ? {} : { part }) };
    return { kind: 'free-node', name: p.name, wire: namesAt(top).node(wire), side, ...what };
  }
  return undefined;
}

/** Voltages that have no solution together, with the node that can lie outside the range that was searched. That is no
 *  proof then. Where the error of the tables already allows a solution, that is the reason (proofOfSearch). */
function ifKept(
  ctx: SolveContext,
  members: readonly Unknown[],
  cause: Extract<Cause, { kind: 'no-point' }>,
): Cause {
  const { direction, ...data } = cause.data;
  if (!direction || (!direction.shown && !direction.reason.gap)) return cause;
  // A proof about the limit of an input says nothing of the voltages outside.
  const [notSearched] = members.flatMap((u) =>
    u.range.wiring?.limit ? [] : (freeNodeOf(ctx, u) ?? []),
  );
  return notSearched ? { ...cause, data: { ...data, notSearched } } : cause;
}

/** The current of each source that no searched value moves. A source whose current the error of the tables can
 *  turn round holds a node on neither side, so it has none here. */
function sourceCurrentsIn(ctx: SolveContext): SourceValue {
  const pass = anyPass(ctx);
  return (e) => {
    const value = stillValue(pass, componentId(e));
    return value === undefined || isDirectionKnown(ctx, pass, e) ? value : undefined;
  };
}

/** Which way the current of each transistor flows (boundsIn), also where the tables give the current of a
 *  source. */
function directionOfIn(ctx: SolveContext): DirectionOf {
  const { circuit } = ctx.run;
  const currentOf = sourceCurrentsIn(ctx);
  const sources = new Map<string, Direction>();
  for (const e of flatCircuit(circuit.tree.levels.values()).elements) {
    if (e.element.kind !== 'I' || typeof e.element.value === 'number') continue;
    const current = currentOf(e);
    if (current) sources.set(componentId(e), current > 0 ? 1 : -1);
  }
  return boundsIn(circuit, sources).directionOf;
}

/** Whether the current of a source keeps its direction with the error of the tables. No searched value moves it. */
function isDirectionKnown(ctx: SolveContext, pass: Pass, source: FlatElement): boolean {
  if (!ctx.directions) return true;
  const id = componentId(source);
  let isKnown = ctx.directions.get(id);
  if (isKnown === undefined) {
    const margin = marginOfDirection(ctx, pass, source);
    ctx.directions.set(id, (isKnown = !!margin && !margin.open));
  }
  return isKnown;
}

/** How far past an end of a range a known voltage counts as at that end: the rounding of a voltage. */
const AT_END = 1e-9;

/** A calculation of the circuit, for the values that no searched value moves. */
const anyPass = (ctx: SolveContext): Pass =>
  ctx.last.pass?.of === ctx.calc ? ctx.last.pass : evaluate(ctx);

/** The solutions of the values that were found together with `name`, where there can be several. */
const groupOf = ({ several }: SolveContext, name: string): FoundOfGroup | undefined =>
  [...several.values()].find(({ landed }) => landed.has(name));

/** Whether every solution of each of the values `names` that a design can have is tried. A value has one alone, or the
 *  sheet is calculated at each of the others too (otherParts). */
function areTried(ctx: SolveContext, steps: Steps, names: readonly string[]): boolean {
  const several = names.filter((name) => !ctx.fromSizes.has(name));
  if (!several.length) return true;
  // The combinations of the solutions that were not calculated can hold one with another answer.
  if (ctx.others?.moreOf) return false;
  return several.every((name) => {
    const of = steps.find((step) => step.includes(name)) ?? [];
    return groupOf(ctx, name)?.isAll && areTried(ctx, steps, readBefore(ctx, of));
  });
}

/** The other searched values that the searches of `names` read. */
const readBefore = (ctx: SolveContext, names: readonly string[]): string[] =>
  names
    .flatMap((name) => solvedReadBy(ctx.run.circuit.graph, name))
    .filter((other) => !names.includes(other));

/** A proof that says which circuit it is about, where a sheet that declares a simplification is also
 *  solved on its simplified circuit. */
const aboutFull = ({ run }: SolveContext, proof: ProofDirection): ProofDirection =>
  proof.shown && besideSimplified(run) ? { ...proof, fullCircuit: true } : proof;

/** Whether a run is of the full circuit of a sheet that is solved on its simplified circuit too. */
const besideSimplified = ({ asked }: Run): boolean =>
  !asked.circuit && declaresSimplification(asked.doc);

/**
 * Search one unknown in stages (see searchRangeOf): the author's range as written — so wherever it
 * holds a root the wiring's range holds too, the answer is the one the author's range alone gives,
 * to the last digit — and then, when that stage finds no root, or one outside where the circuit can
 * put the wire, the whole wiring range. A root found there outside the author's range is used: the
 * author's range picks which root is meant where there are several, and bounds nothing (the region
 * and saturation checks say what the design requires). A budget that ran out is the search's answer
 * at once; nothing a second stage does can give it back. Where the value is known on almost the same sheet
 * (SolveOptions.near), a stretch around it comes before both stages.
 */
function searchStaged(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): Found {
  if (u.range.quantity === 'l') return searchLengths(ctx, u, also);
  const part = ctx.run.options.parts?.get(u.id);
  if (part) return search(ctx, { ...u, lo: part[0], hi: part[1] }, also);
  const near =
    ctx.run.options.near?.[u.id] ?? (u.range.from === 'wiring' ? undefined : u.p.inDesign);
  if (near !== undefined) {
    const first = searchAround(ctx, u, near, also);
    if (first?.ok || (first && outOfBudget(first.failure))) return first;
  }
  if (u.range.from !== 'wiring') return searchTyped(ctx, u, also);
  const { author, range } = u.range;
  let first: Found | undefined;
  if (author) {
    first = search(ctx, u, also);
    const [wlo, whi] = u.beyond ?? range;
    if (first.ok ? first.x >= wlo && first.x <= whi : outOfBudget(first.failure)) return first;
  }
  // Where the author's range is the whole one, as the limit of an input is, its search is not repeated.
  const isWhole = u.lo === range[0] && u.hi === range[1];
  return (isWhole && first) || search(ctx, { ...u, lo: range[0], hi: range[1] }, also);
}

/** The search of the stretch around a value `x` of almost the same sheet. Nothing where its two ends show
 *  no root. Another search follows then, so nobody reads the reason, which takes several reports of the
 *  circuit to write. */
function searchAround(
  ctx: SolveContext,
  u: Unknown,
  x: number,
  also: readonly Unknown[],
): Found | undefined {
  const [lo, hi] = aroundOf(u, x);
  const s = searcher(ctx, { ...u, lo, hi }, also);
  const [p, q] = [s.probe(lo), s.probe(hi)];
  if (!p || !q) return s.exhausted();
  const gives = [p, q].filter(({ g }) => g !== undefined);
  const canHold = gives.length === 2 ? q.g === 0 || crosses(p, q) : gives.length === 1;
  return canHold ? search(ctx, s.u, also, s) : undefined;
}

/** The stretch around a value `x` of almost the same sheet, inside the range of the search: NEAR for a node
 *  voltage, and else one of the equal parts of the range on each side. */
function aroundOf({ range: { range, from } }: Unknown, x: number): Range {
  const [lo, hi] = range;
  if (from === 'wiring') return [Math.max(lo, x - NEAR), Math.min(hi, x + NEAR)];
  const ratio = (hi / lo) ** (1 / EQUAL_PARTS);
  const step = (hi - lo) / EQUAL_PARTS;
  const [a, b] = lo > 0 ? [x / ratio, x * ratio] : [x - step, x + step];
  return [Math.max(lo, a), Math.min(hi, b)];
}

/**
 * Search a length among those that its tables store (lengthsTriedIn), because a number between two of them is an
 * estimate. The first one at which the two sides of the relation agree to REACHED is found: the shortest one, or the one
 * closest to the value of almost the same sheet. Where none is found, a search over the whole range says why. A target
 * that lies between two stored lengths can't be met exactly, and any other one is out of reach.
 */
function searchLengths(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): Found {
  const { parts, near } = ctx.run.options;
  const beside = near?.[u.id] ?? u.p.inDesign ?? 0;
  const s = searcher(ctx, u, also);
  const stored = lengthsTriedIn(ctx.run.circuit, u.id, parts?.get(u.id) ?? [u.lo, u.hi]);
  const read: Probe[] = [];
  for (const x of stored) {
    const p = s.probe(x);
    if (!p) return s.exhausted();
    read.push(p);
  }
  const isFound = ({ pass }: Probe): boolean => agreesAtLength(pass, u, REACHED);
  const [p] = read.filter(isFound).sort((a, b) => Math.abs(a.x - beside) - Math.abs(b.x - beside));
  if (p) {
    ctx.searchedEnds.set(u.id, { u, lo: p, hi: p, alone: !also.length });
    const slope = toleranceAtLength(p.pass, u, REACHED)! / tolAt(u, p.x, ctx.settings.solveTolRel);
    return landedOn(p, slope, [p.x, p.x]);
  }
  const found = searchTyped(ctx, u, also);
  if (!found.ok) return found;
  const numbered = read.filter(({ g }) => g !== undefined);
  const below = numbered.filter(({ x }) => x < found.x).at(-1);
  const above = numbered.find(({ x }) => x > found.x);
  const { lhs = NaN, rhs = NaN } = relationSides(found.pass, u);
  const at: SearchEnd = { x: found.x, lhs, rhs };
  const ends = [below, above].map((end) => (end ? s.endOf(end) : at)) as [SearchEnd, SearchEnd];
  return s.fail(noSolutionCause({ ...s.data(), ends, ended: { kind: 'between-lengths' } }, true));
}

/**
 * Search one unknown over a range that its author typed, or over the lengths of a table. Nothing of the
 * circuit says that a relation moves one way there, so it can cross its target twice between the two ends.
 * Where the two ends bracket no solution, or the search closes on a jump, the relation is read at a fixed
 * number of points between them (equalPoints). The parts that it crosses in are searched, from the low end
 * up, until one has a solution. Solution.otherParts lists the others. None found shows nothing about what
 * lies between the points.
 *
 * It is not for a search that another one repeats at each of its trials, or that repeats one itself,
 * because each point would then take a whole search.
 */
function searchTyped(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): Found {
  const whole = search(ctx, u, also);
  if (whole.ok || outOfBudget(whole.failure) || isFlat(whole.cause)) return whole;
  if (also.length || ctx.run.options.cornerCheck) return whole;
  const s = searcher(ctx, u, also);
  const points = equalPoints(s, u);
  if (!points) return s.exhausted();
  for (const [lo, hi] of crossedParts(points)) {
    const next = search(ctx, { ...u, lo, hi }, also);
    if (next.ok || outOfBudget(next.failure)) return next;
  }
  const between = points.slice(1, -1).flatMap((p) => (p ? [s.endOf(p)] : []));
  return { ...whole, ...failOn(withBetween(whole.cause, between)) };
}

/** Whether a search ended because its relation does not depend on its unknown. */
const isFlat = (c: Cause): boolean => c.kind === 'no-crossing' && c.data.ended.kind === 'flat';

/** The cause of a search that found nothing, with the points that it read between its two ends. */
function withBetween(c: Cause, between: readonly SearchEnd[]): Cause {
  switch (c.kind) {
    case 'no-crossing':
      return { ...c, data: { ...c.data, between } };
    case 'none-in-range':
      return { ...c, data: { ...c.data, between } };
    default:
      return c;
  }
}

/** How far from the voltage that it has on almost the same tables a node is searched first [V]. */
const NEAR = 0.02;

/** Whether a transistor at or below the sheet at `path` was read beyond its table, or on an axis that
 *  its table does not sweep. */
const offTable = (pass: Pass, path = ''): boolean =>
  [...pass.sized].some(
    ([at, { report }]) =>
      at.startsWith(path) && !!(report.outside?.length || report.unswept?.length),
  );

/** What leaves the relation of `u` without a number in a calculation: each item of its sheet that
 *  failed there and that the relation waits on. A transistor read beyond its table is one, as
 *  `outside-table`. An item that the relation does not read says nothing about it. */
function stoppedAt(pass: Pass, on: SolveContext, u: Unknown): Stopped[] {
  const { order } = pass.of;
  const sides = order.sides.get(u.id);
  const { cells, unsized } = missingBehind(pass, sides ? [sides.lhs, sides.rhs] : []);
  if (!cells.size) return [];
  const transistors = new Set<string>();
  const levels = new Set<string>();
  for (const c of cells) {
    const step = order.givenBy.get(c);
    if (step?.kind === 'transistor' || step?.kind === 'statement') transistors.add(step.level);
    levels.add(order.levels[c]);
  }
  const waitsOn = ({ kind, path, name }: ItemRef): boolean => {
    const level = u.path + path.map((n) => n + PATH_SEP).join('');
    if (kind === 'transistor') return transistors.has(level + name + PATH_SEP);
    if (kind === 'sheet') return [...levels].some((l) => l.startsWith(level));
    return ['p', 'e'].some((k) => {
      const c = order.cell.get(`${k}:${level}${name}`);
      return c !== undefined && cells.has(c);
    });
  };
  const place = {
    tree: pass.of.circuit.tree,
    path: u.path,
    voltageOf: (w: string) => voltageIn(pass, w),
  };
  const { pass: res } = new Report(pass, on).at(u.path);
  const failed = withFindings(
    itemsOf(u.doc, res, place),
    res.warnings,
    u.doc,
    'evaluation',
  ).flatMap((i): Stopped[] => {
    if (i.status !== 'failed' || i.kind === 'requirement') return [];
    const ref = { kind: i.kind, path: i.path, name: i.name };
    return waitsOn(ref) ? [{ ref, cause: i.cause }] : [];
  });
  // The item of a transistor waits first on what it is not given, such as its current. The relation
  // can read only its operating point, which needs no current and lies beyond the table.
  for (const level of unsized) {
    if (!level.startsWith(u.path)) continue;
    const [outside] = pass.sized.get(level)?.report.outside ?? [];
    const path = level.slice(u.path.length, -PATH_SEP.length);
    if (outside && !failed.some(({ ref }) => ref.kind === 'transistor' && pathOfItem(ref) === path))
      failed.push({ ref: transistorRef(path), cause: { kind: 'outside-table', data: outside } });
  }
  return failed;
}

/** What leaves the relations of some params of one sheet without a number at the values `found`, with these values.
 *  Without them, it is what does so everywhere in their ranges, as a width below zero does. It is looked for at the ends
 *  and in the middle, and with the params in rising and in falling order. A read beyond a table is not named there,
 *  because other values can be inside it. */
function stopInRanges(
  ctx: SolveContext,
  members: readonly Unknown[],
  found?: readonly number[],
): LimitData['stop'] {
  if (members.some(({ path }) => path !== members[0].path)) return undefined;
  const stopsAt = (at: readonly number[]): readonly Stopped[] => {
    const values = Object.fromEntries(members.map(({ id }, i) => [id, at[i]]));
    const pass = evaluate(ctx, { ...ctx.at, ...values });
    return members.flatMap((u) => stoppedAt(pass, ctx, u));
  };
  if (found) {
    const [first] = stopsAt(found);
    return first && { at: found, ...first };
  }
  const isOutside = ({ cause }: Stopped): boolean => cause.kind === 'outside-table';
  const said = ({ cause, ref }: Stopped): string => causeMessage(cause, ref);
  const inOrder = members.map((_, i) => (i + 1) / (members.length + 1));
  const same = [0, 0.5, 1].map((part) => members.map(() => part));
  const tried = [...same, inOrder, [...inOrder].reverse()].map((parts) => {
    const at = members.map(({ lo, hi }, i) => lo + parts[i] * (hi - lo));
    return { at, stops: stopsAt(at) };
  });
  for (const { at, stops } of tried) {
    const stop = stops.find((x) => !isOutside(x));
    const isEverywhere = (of: readonly Stopped[]): boolean =>
      of.length > 0 && (of.every(isOutside) || of.some((x) => said(x) === said(stop!)));
    if (stop) return tried.every((x) => isEverywhere(x.stops)) ? { at, ...stop } : undefined;
  }
  return undefined;
}

/** The first read beyond a table among what stopped a relation, with the transistor by its path. */
const outsideOf = (stopped: readonly Stopped[]): OutsideTable | undefined =>
  readsOutside(stopped)[0];

/** Why an unknown's relation gives no number: what stopped it (stoppedAt), or the relation itself
 *  where everything that it reads has a number. */
function whyNot(pass: Pass, u: Unknown, [first]: readonly Stopped[]): string {
  if (first) return causeMessage(first.cause, first.ref);
  const said: string[] = [];
  const values = valuesAt(pass, u.path);
  for (const side of [u.lhs, u.rhs])
    evalFinite(
      side,
      values,
      scalarScope(values),
      (w) => void said.push(w.message),
      `relation ${u.p.name}`,
    );
  return said[0] ?? `${sideText(u.lhs)} - (${sideText(u.rhs)}) does not resolve to a finite number`;
}

/** A search that lands on the probe `p`. */
const landedOn = (p: Probe, slope: number, bracket?: Bracket): Found => ({
  ok: true,
  pass: p.pass,
  x: p.x,
  slope,
  ...(bracket ? { bracket } : {}),
});

/** A search or a set of them that found nothing. */
interface NotFound {
  readonly ok: false;
  /** The param whose search failed. */
  readonly u: Unknown;
  /** The calculation that shows why, and the solve as it stood there. */
  readonly pass: Pass;
  readonly on: SolveContext;
  readonly failure: SolveFailure;
  readonly cause: Cause;
}

/** How the search of a set ended. `ok` only for an answer that was reached. */
type Outcome =
  | {
      readonly ok: true;
      readonly pass: Pass;
      readonly sweeps?: number;
    }
  | NotFound;

/** A search's answer: where the unknown landed, the calculation there, and the relation's slope at the
 *  root, which converts the param's tolerance into the relation's units wherever the relation is
 *  read again (see holdsAt). */
type Found = ({ readonly ok: true; readonly pass: Pass } & Landed) | NotFound;

/** The budget ran out: nothing the other members of a set do can give it back, so a retry would
 *  only fail the same way. */
const outOfBudget = (f: SolveFailure): boolean => f.kind === 'not-settled' && f.why === 'budget';

/**
 * Find one unknown with every other solved param of the tree at its current value (`ctx.at`):
 * Brent's method on the stated range — bisection, with secant and inverse-quadratic steps taken
 * only while they stay inside the bracket and keep shrinking it, so the root stays enclosed from
 * the first probe to the last and the answer is a function of the range and the relation alone.
 *
 * Every way it can end is one of the three outcomes a solve reports:
 *  - a root reached: the bracket closed to the param's tolerance at its best point (tolAt) and the
 *    relation holds there to the same tolerance (Searcher.isMet), or the bracket closed to FINEST. The
 *    relation at the accepted point reads within its tolerance by the slope just outside the
 *    bracket (a jump fails this: beside a step the relation barely moves, so the slope there
 *    leaves no room for the step's height); or an end of the range reads within its tolerance of
 *    zero by the slope there, and is the root. Where the relation does not hold there, the search
 *    runs again and takes an end only within FINEST of its root. It looks between that end and the edge of
 *    the range first, and covers the whole range only if it finds nothing there;
 *  - no solution found in the range: the relation does not change sign across what was searched
 *    and neither end is within its tolerance of zero (none, or an even number, of roots:
 *    `no-crossing`), jumps across the target (`step`), does not appear to depend on the param at
 *    all, or (held) does not single the node out (`undetermined`) — the failure carries the
 *    reason and where the range came from;
 *  - not settled: nothing of the range could be evaluated, the sign changes across a stretch
 *    inside the bracket that does not evaluate, the shared budget ran out, or the probe backstop
 *    was hit.
 * An end where the relation does not evaluate is stepped inward by halving before any of that, and a
 * point inside the bracket that does not evaluate is stepped round the same way, silently. The
 * halving stops at the first point where the relation has changed sign, because the root then lies
 * between that point and the one before it. A search that fails after such a stop, for example at a
 * step or a gap, runs again with each halving taken to the edge of what evaluates, to within the
 * search's tolerance (at most Settings.inwardSteps halvings). Its outcome is then that of the whole
 * range, which its message quotes.
 * `also` are the other members of a set searched together; a message says where they stood,
 * because an answer about this unknown is an answer at those values.
 */
export function search(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  s = searcher(ctx, u, also),
): Found {
  const found = searchWith(ctx, s, also);
  if (found.ok) {
    if (found.bracket || s.isMet(found.pass)) return found;
    // The root that the end stands for can lie between a point that was stepped in to and the edge of what evaluates.
    // The range can hold another root, so the search looks beside this end first.
    const read = ctx.searchedEnds.get(u.id) as SearchedEnds;
    const beside = found.x === read.lo.x ? { ...u, hi: found.x } : { ...u, lo: found.x };
    if (beside.lo < beside.hi) {
      const near = searchWith(ctx, searcher(ctx, beside, also, { edge: FINEST }), also);
      ctx.searchedEnds.set(u.id, read);
      if (near.ok || outOfBudget(near.failure)) return near;
    }
    // Or it lies past the end of the range.
    return searchWith(ctx, searcher(ctx, u, also, { edge: FINEST }), also);
  }
  if (!s.stoppedShort() || outOfBudget(found.failure)) return found;
  return searchWith(ctx, searcher(ctx, u, also, { toEdge: true }), also);
}

/** What stands at the point where a search of the top sheet came closest: the currents at the node of its law and,
 *  where the miss is explained, what makes it smaller. */
function atClosest(
  u: Unknown,
  { relation, range }: SearchData,
  points: readonly Probe[],
  isExplained: boolean,
): Partial<Pick<NoSolutionRead, 'helps' | 'flows'>> {
  if (u.path !== '') return {};
  const { law } = relation;
  const missOf = ({ lhs = NaN, rhs = NaN }: Probe): number =>
    isRatio(relation) ? Math.abs(Math.log(Math.max(lhs / rhs, 0))) : Math.abs(lhs - rhs);
  const at = points.reduce((best, p) => (missOf(p) < missOf(best) ? p : best));
  const end = at === points[0] ? range.wiring?.below : range.wiring?.above;
  const { pass, lhs = NaN, rhs = NaN } = at;
  const helps = isExplained ? helpsAt({ pass, law, lhs, rhs, end, searched: `p:${u.id}` }) : [];
  const flows = law.kind === 'currents' && law.node ? flowsAt(pass, law.node) : undefined;
  return { ...(helps.length ? { helps } : {}), ...(flows ? { flows } : {}) };
}

/** One run of a search (see search), with the halvings inward that `s` takes. */
function searchWith(ctx: SolveContext, s: Searcher, also: readonly Unknown[]): Found {
  const { u, tol } = s;

  if (isOneValue(u)) {
    const only = s.probe(u.lo);
    if (!only) return s.exhausted();
    if (only.g === 0 || isWithoutCurrent(only.pass, u)) return landedOn(only, 0, [u.lo, u.lo]);
  }
  const found = ends(s);
  if ('ok' in found) return found;
  const { lo, hi, whole, stretch } = found;
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  // Both ends must read the design for no crossing to be a finding about it: each the range's own
  // end (none stepped past a stretch that was not read), and neither with a device read beyond its
  // table or refused.
  const endsRead = whole && [lo, hi].every((e) => !offTable(e.pass, u.path));
  ctx.searchedEnds.set(u.id, { u, lo, hi, alone: !also.length });
  // Stepping in from one end can come all the way back to the other: as far as halving can tell,
  // the relation evaluates at that end alone, which shows nothing about the rest of the range.
  if (lo.x === hi.x)
    return gLo === 0
      ? landedOn(lo, 0, [lo.x, lo.x])
      : s.fail(
          unevaluableCause(s.data(), {
            where: 'one-point',
            // The two ends met, so either gives the point: the one stepped in holds the reason.
            end: stretch().find((e) => e.stepped !== undefined) ?? stretch()[0],
            stepped: stepsOf(stretch()),
          }),
          lo,
        );
  const unsingled = degenerate(s, lo, hi, stretch);
  if (unsingled) return unsingled;
  // An end that reads exactly zero, or within its tolerance of zero by the slope there, is the
  // root — the second case is a root that sits on the end and lands a rounding error to the wrong
  // side of it, which the sign test alone would call no solution.
  const atEnd = (end: Probe, other: Probe): Found | null | undefined => {
    const slope = s.slopeAt(end, other.x);
    if (slope === null) return null;
    if (end.g === 0) return landedOn(end, slope ?? 0, [end.x, end.x]);
    return slope !== undefined &&
      Math.abs(end.g as number) <= bandAt(end, slope, s.edge * tol(end.x))
      ? landedOn(end, slope)
      : undefined;
  };
  if (gLo === 0 || gHi === 0 || gLo > 0 === gHi > 0) {
    // Both ends are asked, the nearer to zero first: a relation that is steep at one end can be
    // within its tolerance there while reading the smaller value at the other.
    const nearer = Math.abs(gLo) <= Math.abs(gHi) ? lo : hi;
    for (const end of [nearer, nearer === lo ? hi : lo]) {
      const root = atEnd(end, end === lo ? hi : lo);
      if (root === null) return s.exhausted();
      if (root) return root;
    }
    const data = s.data();
    const proof = proofOf(ctx, u, also, data);
    const { held } = (data.stage === 'physical' && ctx.none.get(u.id)) || {};
    const { between } = ctx.searchedEnds.get(u.id) as SearchedEnds;
    const isPastVgs = stretch().some((e) => e.steppedOutside?.quantity === 'vgs');
    const tried = [lo, hi, ...(between ? [between] : [])];
    return s.fail(
      noSolutionCause(
        {
          ...data,
          ...(held?.length ? { held } : {}),
          ends: stretch(),
          ...(between ? { between: [s.endOf(between)] } : {}),
          ...atClosest(u, data, tried, isPastVgs || !!proof?.shown),
          ended: { kind: 'sign' },
        },
        endsRead,
        proof,
      ),
      hi,
    );
  }

  // Brent's method. `b` is the best estimate, `c` the contrapoint — the relation has opposite
  // signs at the two, so the root lies between them — and `a` the previous `b`. Each step tries
  // inverse-quadratic interpolation through a, b, c (or a secant through two of them), and takes
  // it only when it lands inside the bracket and shrinks faster than halving would; otherwise it
  // halves. The bracket width is the acceptance test, so a root is only ever accepted enclosed.
  let a = lo;
  let b = hi;
  let c = hi;
  let d = b.x - a.x;
  let e = d;
  /** The stretch last stepped round without either half changing sign on its own (see below). */
  let stuck: [number, number] | undefined;
  /** How often a closed bracket against a range end has been halved to tell a kink from a step. */
  let narrowed = 0;
  for (;;) {
    if ((b.g as number) > 0 === (c.g as number) > 0) {
      c = a;
      d = e = b.x - a.x;
    }
    if (Math.abs(c.g as number) < Math.abs(b.g as number)) {
      a = b;
      b = c;
      c = a;
    }
    const fa = a.g as number;
    const fb = b.g as number;
    const fc = c.g as number;
    const tol1 = 2 * Number.EPSILON * Math.abs(b.x) + (s.isMet(b.pass) ? 0.5 : FINEST) * tol(b.x);
    const xm = 0.5 * (c.x - b.x);
    if (fb === 0) {
      // An exact root needs no tolerance argument; the slope is still read, for the relation to
      // be judged against wherever it is read again.
      const slope = s.slopeAt(b, c.x);
      if (slope === null) return s.exhausted();
      return landedOn(b, slope ?? Math.abs((fc - fb) / (c.x - b.x)), [b.x, b.x]);
    }
    if (Math.abs(xm) <= tol1) {
      const closed = acceptClosed(s, lo, hi, stretch, b, c, narrowed < NARROW_STEPS);
      if ('ok' in closed) return closed;
      // Narrowed: the bracket is halved once more, and searched again from there.
      narrowed++;
      [a, b, c] = [closed.a, closed.b, closed.c];
      d = e = c.x - b.x;
      continue;
    }
    if (s.probes() >= SEARCH_MAX_PROBES)
      return s.fail({
        kind: 'limit',
        data: { members: [s.data()], limit: 'probes', count: SEARCH_MAX_PROBES, ends: stretch() },
      });
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const r0 = fb / fa;
      let p: number;
      let q: number;
      if (a.x === c.x) {
        p = 2 * xm * r0;
        q = 1 - r0;
      } else {
        const qa = fa / fc;
        const r = fb / fc;
        p = r0 * (2 * xm * qa * (qa - r) - (b.x - a.x) * (r - 1));
        q = (qa - 1) * (r - 1) * (r0 - 1);
      }
      if (p > 0) q = -q;
      else p = -p;
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    const next = s.probe(b.x + (Math.abs(d) > tol1 ? d : Math.sign(xm) * tol1));
    if (!next) return s.exhausted();
    if (next.g === undefined) {
      const around = stepAround(s, stretch, next, b, c, stuck);
      if ('ok' in around) return around;
      // Start again on the half, as on the whole range.
      stuck = around.stuck;
      [a, b] = around.half;
      c = b;
      d = e = b.x - a.x;
      continue;
    }
    b = next;
  }
}

/** How many times a bracket that closed against an end of the range is halved further, to tell
 *  a kink beside the root from a step (see acceptClosed). */
const NARROW_STEPS = 4;

/** How far a relation can be from its target beside a root that it does not hold at, as a multiple of what its slope
 *  gives across the bracket. A step is many times further. */
const CLOSED = 10;

/** One search's probing, shared by its stages (see search): the unknown, its tolerance in its own
 *  terms, and the ways a probe is taken and a failure is said. */
interface Searcher {
  u: Unknown;
  /** Where in its range a search looks for a point that evaluates, in this order, where neither end of
   *  the range does. */
  parts: readonly number[];
  /** The unknown's tolerance at `x`, in its own units (tolAt). */
  tol(x: number): number;
  /** Whether the relation holds to this tolerance too. What follows from the relation is only as exact as this. The
   *  current of a transistor that is almost off, for example, can come from the few microvolts across a resistor. */
  isMet(pass: Pass): boolean;
  /** How close a halving inward comes to the edge of what evaluates, and how close an end is to a root that it stands
   *  for, as a part of the tolerance. */
  edge: number;
  /** The circuit calculated with the unknown at `x`; undefined when the budget ran out. */
  probe(x: number): Probe | undefined;
  /** How many probes the search has taken. */
  probes(): number;
  /** Halve each of `from` between its `bad` point and its `at` point, a halving of each in turn, to
   *  the edge of what evaluates. All of them stop at the first sign change that one of them crosses
   *  (see Inward). Undefined when the budget ran out. */
  inward(...from: readonly Inward[]): Inward[] | undefined;
  /** Whether a halving inward stopped at a sign change, before the edge. */
  stoppedShort(): boolean;
  /** The relation's slope at `p`, read from one more probe a tolerance away toward `toward`.
   *  Undefined when that point does not evaluate; null when the budget ran out. */
  slopeAt(p: Probe, toward: number): number | undefined | null;
  /** This search failed with `cause`, shown by `at` or else the last evaluation. */
  fail(cause: Cause, at?: Probe): Found;
  /** This unknown as a failed search reports it (SearchData). */
  data(): SearchData;
  /** A probe as an end of a searched stretch, stepped in for `step` where it was. */
  endOf(p: Probe, step?: Step): SearchEnd;
  /** The shared budget ran out. */
  exhausted(): Found;
}

/** A halving toward the edge of what evaluates: the nearest point to the edge that does (`at`) and
 *  the nearest that does not (`bad`). Where the last halving crossed a sign change, `before` is the
 *  point it left, so `before` and `at` bracket a root. */
interface Inward {
  at: Probe;
  bad: Probe;
  before?: Probe;
}

/** Why an end of a search was stepped in from the end of its range: the evaluation's own words,
 *  and the read beyond a table that stopped it, where one did. */
interface Step {
  reason: string;
  outside?: OutsideTable;
  /** Each read beyond a table at the end of the range itself. */
  needs?: readonly OutsideTable[];
  /** The first item that failed at the point, where no read beyond a table explains it. */
  failed?: Stopped;
}

function searcher(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  {
    toEdge = false,
    edge = 1,
  }: {
    /** Take each halving inward to the edge, past any sign change. */
    readonly toEdge?: boolean;
    readonly edge?: number;
  } = {},
): Searcher {
  const { solveTolRel, inwardSteps, solveEvaluations } = ctx.settings;
  const tol = (x: number): number => tolAt(u, x, solveTolRel);
  let probes = 0;
  let stopped = false;
  let last: Pass | undefined;
  /** What was read already, so that a second look at a point takes no calculation. */
  const probed = new Map<number, Probe>();
  /** A failed search, carrying `at`, the probe that shows why, or else the last calculation. */
  const fail = (cause: Cause, at?: Probe): Found => {
    // Only the budget can stop a search before its first probe; the circuit is calculated once even
    // then, so the failure still carries a result to read.
    last ??= evaluate(ctx);
    return { ok: false, u, pass: at?.pass ?? last, on: ctx, ...failOn(cause) };
  };
  const data = (): SearchData => searchDataOf(ctx, u, also);
  /** The relation as `pass` reads it, with the unknown at `x`. */
  const read = (x: number, pass: Pass): Probe => {
    const { lhs, rhs } = relationSides(pass, u);
    let known: readonly Stopped[] | undefined;
    return {
      x,
      pass,
      stopped: () => (known ??= stoppedAt(pass, ctx, u)),
      ...(lhs === undefined || rhs === undefined ? {} : { g: lhs - rhs, lhs, rhs }),
    };
  };
  const probe = (x: number): Probe | undefined => {
    const known = probed.get(x);
    if (known) return known;
    const p = probeAt(x);
    if (p) probed.set(x, p);
    return p;
  };
  const probeAt = (x: number): Probe | undefined => {
    if (ctx.budget.left <= 0) return undefined;
    probes++;
    last = evaluate(ctx, { ...ctx.at, [u.id]: x });
    return read(x, last);
  };
  return {
    u,
    parts: PARTS,
    tol,
    isMet: (pass) => isMetAt(ctx, u, pass),
    edge,
    probe,
    probes: () => probes,
    stoppedShort: () => stopped,
    inward(...from) {
      // Each midpoint becomes the new `at` when it evaluates and the new `bad` when it does not,
      // until the two are no further apart than the search's own tolerance there: the edge of
      // what evaluates is then placed as finely as a root would be. `inwardSteps` only caps the
      // count. The halvings take turns because a root can lie toward either end of the range.
      const near = from.map((f) => ({ ...f }));
      const open = (n: Inward): boolean => Math.abs(n.bad.x - n.at.x) > edge * tol(n.at.x);
      for (let k = 0; k < inwardSteps && near.some(open); k++)
        for (const n of near.filter(open)) {
          const m = probe((n.bad.x + n.at.x) / 2);
          if (!m) return undefined;
          if (m.g === undefined) n.bad = m;
          else {
            const before = n.at;
            n.at = m;
            if (!toEdge && crosses(m, before)) {
              n.before = before;
              stopped = true;
              return near;
            }
          }
        }
      return near;
    },
    slopeAt(p, toward) {
      // The local slope a tolerance in the param's terms is converted with.
      const step = Math.sign(toward - p.x) * tol(p.x);
      const q = probe(p.x + step);
      if (!q) return null;
      return q.g === undefined ? undefined : Math.abs((q.g - (p.g as number)) / step);
    },
    fail,
    data,
    endOf: (p, step) => ({
      x: p.x,
      lhs: p.lhs as number,
      rhs: p.rhs as number,
      ...(step
        ? {
            stepped: step.reason,
            ...(step.outside
              ? {
                  steppedOutside: step.outside,
                  steppedBy: transistorRef(step.outside.device),
                  ...(step.needs?.length ? { needs: step.needs } : {}),
                }
              : step.failed
                ? { steppedBy: step.failed.ref, steppedCause: step.failed.cause }
                : {}),
          }
        : {}),
    }),
    exhausted: () =>
      fail({
        kind: 'limit',
        data: { members: [data()], limit: 'evaluations', count: solveEvaluations },
      }),
  };
}

/** The middle of a range, then the middle of each half, and so on. The range of a node from its wiring can
 *  be much wider than the part of it where the circuit can be calculated. */
const PARTS: readonly number[] = [2, 4, 8, 16, 32].flatMap((n) =>
  Array.from({ length: n / 2 }, (_, i) => (2 * i + 1) / n),
);

/** A point a search tried that gave no number, as UnevaluableAt holds it. */
const unevaluablePoint = (s: Searcher, p: Probe): UnevaluablePoint => ({
  x: p.x,
  reason: whyNot(p.pass, s.u, p.stopped()),
  failed: p.stopped(),
});

/** The two ends of what a search read, for a failure to report. What stopped the search short of an
 *  end of its range takes a report of the circuit there, so it is read where a failure asks. */
type Stretch = () => readonly [SearchEnd, SearchEnd];

/** What is read beyond a table from `at`, the last point that evaluates, to the end `end` of the range, as far as no
 *  V_DS changes its sign. Each voltage moves in proportion to the searched one. */
function needsPast(at: Probe, path: string, end: Probe): OutsideTable[] {
  const reads = readsOutside(end.stopped()).map((d) => {
    const from = valueIn(at.pass, `d:${path}${d.device}${PATH_SEP}${d.quantity.toLowerCase()}`);
    return { ...d, from: d.isExchanged ? d.asked : (from ?? d.asked) };
  });
  const part = reads.reduce(
    (least, { quantity, asked, from }) =>
      quantity === 'vds' && from * asked < 0 ? Math.min(least, from / (from - asked)) : least,
    1,
  );
  return reads.flatMap(({ from, ...d }) => {
    const asked = from + part * (d.asked - from);
    return asked < d.held[0] || asked > d.held[1] ? [{ ...d, asked }] : [];
  });
}

/** The two ends a search brackets between: the ends of the stated range, each stepped inward to
 *  the nearest point that evaluates where the relation does not evaluate there, with what each
 *  inward step found. Where a step inward stops at a sign change instead, the two ends are the two
 *  points on either side of it. A failure when nothing of the range evaluates, or the budget runs
 *  out. A stretch stepped past was not read — a device there was read beyond its table or refused,
 *  or a value found again at each point was not found there — so a search whose end moved has not
 *  read the range the circuit allows, and finding no crossing in what is left proves nothing about
 *  it. */
function ends(s: Searcher): { lo: Probe; hi: Probe; whole: boolean; stretch: Stretch } | Found {
  const { u } = s;
  let lo = s.probe(u.lo);
  if (!lo) return s.exhausted();
  let hi = s.probe(u.hi);
  if (!hi) return s.exhausted();
  const [first, last] = [lo, hi];
  let badLo: Probe | undefined;
  let badHi: Probe | undefined;
  /** Why an end was stepped in from the end `end` of the range to `at`: the words of the point that failed, and the
   *  read beyond a table there, where there was one. */
  const stepOf = (at: Probe, bad: Probe, end: Probe): Step => {
    const stopped = bad.stopped();
    const reason = whyNot(bad.pass, u, stopped);
    const outside = outsideOf(stopped);
    if (outside) return { reason, outside, needs: needsPast(at, u.path, end) };
    return { reason, ...(stopped[0] ? { failed: stopped[0] } : {}) };
  };
  if (lo.g === undefined || hi.g === undefined) {
    let mid: Probe | undefined;
    if (lo.g === undefined && hi.g === undefined) {
      const tried: Probe[] = [];
      for (const part of s.parts) {
        mid = s.probe(u.lo * (1 - part) + u.hi * part);
        if (!mid) return s.exhausted();
        if (mid.g !== undefined) break;
        tried.push(mid);
      }
      // The failed points show nothing about the rest of the range: a stretch that evaluates
      // between them, with a root in it, is not ruled out. So this is not "no solution".
      if (mid?.g === undefined) {
        const points = [lo, tried[0], hi].map((p) => unevaluablePoint(s, p));
        return s.fail(unevaluableCause(s.data(), { where: 'nowhere', points }, points[0]), lo);
      }
    }
    const at = mid ?? (lo.g === undefined ? hi : lo);
    const near = s.inward(...[lo, hi].filter((e) => e.g === undefined).map((bad) => ({ at, bad })));
    if (!near) return s.exhausted();
    const nearLo = lo.g === undefined ? near[0] : undefined;
    const nearHi = hi.g === undefined ? near[near.length - 1] : undefined;
    if (nearLo) {
      lo = nearLo.at;
      badLo = nearLo.bad;
    }
    if (nearHi) {
      hi = nearHi.at;
      badHi = nearHi.bad;
    }
    if (nearLo?.before) hi = nearLo.before;
    if (nearHi?.before) lo = nearHi.before;
  }
  let read: ReturnType<Stretch> | undefined;
  const stretch = (): ReturnType<Stretch> =>
    (read ??= [
      s.endOf(lo, badLo && stepOf(lo, badLo, first)),
      s.endOf(hi, badHi && stepOf(hi, badHi, last)),
    ]);
  return { lo, hi, whole: !badLo && !badHi, stretch };
}

/** A relation that singles out no value of its unknown across `lo`..`hi` (quoted as `range`), because it
 *  reads the same at both ends and the middle. Undefined when the relation does tell values apart. */
function degenerate(s: Searcher, lo: Probe, hi: Probe, stretch: Stretch): Found | undefined {
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  if (gLo === gHi) {
    // The same number, to the last bit, at both ends — and at the middle too — is what a relation
    // that does not read its param gives (a constraint on a param it never mentions, a param
    // solving for an alias of itself). Taken as found it would land on `min` with no warning. A
    // relation that is merely symmetric reads differently at the middle, and goes on to the tests
    // below; one that varies and happens to agree at the three points is refused all the same,
    // and the message says only what three points can show.
    const mid = s.probe((lo.x + hi.x) / 2);
    if (!mid) return s.exhausted();
    if (mid.g === gLo)
      return s.fail(
        noSolutionCause({ ...s.data(), ends: stretch(), ended: { kind: 'flat' } }, false),
        hi,
      );
  }
  return undefined;
}

/**
 * A bracket closed between `b` and `c` inside the searched stretch `lo`..`hi`: the root at `b`, or
 * no solution when the relation steps across the target there, or — where only one side of the
 * bracket could be read and `narrow` allows — the bracket halved once more, to search again from.
 *
 * Across the bracket the slope is whatever made the sign change; just outside it, it is the
 * relation's own. For a continuous relation the two agree. For one that steps across the target,
 * the slope outside knows nothing of the step, so the tolerance it gives cannot hold the step's
 * height and the crossing is refused as a jump — the same tolerance test, read with the slope that
 * tells the two apart. b's side is read first. When that point lies outside the range, does not
 * evaluate, or leaves the step unexplained, c's side is read too and the steeper of the two kept:
 * a kink beside the root leaves one side shallow, a step leaves both flat.
 */
function acceptClosed(
  s: Searcher,
  lo: Probe,
  hi: Probe,
  stretch: Stretch,
  b: Probe,
  c: Probe,
  narrow: boolean,
): Found | { a: Probe; b: Probe; c: Probe } {
  // Where the relation does not hold at `b`, the bracket is far narrower than the tolerance.
  const tol = s.isMet(b.pass) ? s.tol(b.x) : CLOSED * Math.abs(c.x - b.x);
  const fb = b.g as number;
  const fc = c.g as number;
  const across = Math.abs((fc - fb) / (c.x - b.x));
  /** The slope just outside the bracket beside `near` (b or c), from it to its reflection of
   *  `far`. Undefined when that point lies outside the searched range or does not evaluate;
   *  null when the budget ran out. */
  const outside = (near: Probe, far: Probe): number | undefined | null => {
    const x = near.x - (far.x - near.x);
    if (x < lo.x || x > hi.x) return undefined;
    const o = s.probe(x);
    if (!o) return null;
    return o.g === undefined ? undefined : Math.abs(((near.g as number) - o.g) / (near.x - x));
  };
  const sb = outside(b, c);
  if (sb === null) return s.exhausted();
  let slope = sb === undefined ? across : Math.min(across, sb);
  let sc: number | undefined = 0;
  if (sb === undefined || !(Math.abs(fb) <= bandAt(b, slope, tol))) {
    const read = outside(c, b);
    if (read === null) return s.exhausted();
    sc = read;
    slope =
      sb === undefined && sc === undefined ? across : Math.min(across, Math.max(sb ?? 0, sc ?? 0));
  }
  // A side that cannot be read — the bracket closed against an end of the range — leaves only
  // the other, which may be the shallow side of a kink. Halving the bracket a few more times
  // tells the two apart: beside a kink the relation shrinks with the bracket until the root is
  // within tolerance, while a step keeps it at the step's height.
  if (
    !(Math.abs(fb) <= bandAt(b, slope, tol)) &&
    (sb === undefined || sc === undefined) &&
    narrow
  ) {
    const m = s.probe((b.x + c.x) / 2);
    if (!m) return s.exhausted();
    if (m.g !== undefined) return { a: b, b: m, c: m.g === 0 || m.g > 0 === fc > 0 ? b : c };
  }
  // Beside a point where the relation goes to infinity and changes its sign, it is so steep that its slope
  // explains any miss. It is then further from its target there than at both ends, and a root never is.
  if (Math.abs(fb) > Math.max(Math.abs(lo.g as number), Math.abs(hi.g as number))) slope = 0;
  if (!(Math.abs(fb) <= bandAt(b, slope, tol)))
    return s.fail(
      noSolutionCause(
        {
          ...s.data(),
          ends: stretch(),
          ended: { kind: 'step', at: s.endOf(b), band: bandAt(b, slope, tol) },
        },
        false,
      ),
      b,
    );
  return landedOn(b, slope, [Math.min(b.x, c.x), Math.max(b.x, c.x)]);
}

/**
 * A point `next` inside the bracket `b`..`c` where the relation does not evaluate, stepped round:
 * the half to search again on, with the stretch now stepped round, or a failure when the crossing
 * cannot be followed. `stuck` is the stretch stepped round last.
 *
 * A sign change across the bracket is evidence of a root, so a point inside it that does not
 * evaluate is a hole to step around, never a verdict. Halve from it toward each end of the bracket
 * to the nearest point that evaluates (to within the search's tolerance), or to the first one
 * across a sign change, and go on in a half that still changes sign — b's first. When neither
 * does, the sign changes somewhere between the two points found, and halving may have stepped over
 * a stretch that evaluates (one stretch that does not, then another): search between them once
 * more, narrower than before. Only when a later probe falls back inside a stretch already stepped
 * round, with neither half changing sign again, is the crossing taken to be out of reach — and
 * that is not shown to be no solution.
 */
function stepAround(
  s: Searcher,
  stretch: Stretch,
  next: Probe,
  b: Probe,
  c: Probe,
  stuck: [number, number] | undefined,
): Found | { half: [Probe, Probe]; stuck: [number, number] | undefined } {
  const near = s.inward({ at: b, bad: next }, { at: c, bad: next });
  if (!near) return s.exhausted();
  const [nearB, nearC] = near;
  const [pb, pc] = [nearB.at, nearC.at];
  const [beforeB, beforeC] = [nearB.before ?? b, nearC.before ?? c];
  if (pb !== b && crosses(pb, beforeB)) return { half: [beforeB, pb], stuck };
  if (pc !== c && crosses(pc, beforeC)) return { half: [pc, beforeC], stuck };
  if (!(stuck && next.x > stuck[0] && next.x < stuck[1]) && (pb !== b || pc !== c))
    // pb keeps b's sign and pc keeps c's, so they still bracket the crossing.
    return { half: [pb, pc], stuck: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)] };
  const points = [next, nearB.bad, nearC.bad].map((p) => unevaluablePoint(s, p));
  return s.fail(
    unevaluableCause(
      s.data(),
      {
        where: 'crossing',
        ends: stretch(),
        between: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)],
        reason: points[1].reason,
        points,
      },
      points[1],
    ),
    next,
  );
}

/** An unknown's tolerance in its relation's units, where a calculation puts it: its slope at the root
 *  times its own tolerance there (tolAt), widened by the relation's rounding (roundingOf). A
 *  relation read within it puts the param within that tolerance of its root, by the slope its last
 *  search read. */
export function tolOf(
  u: Unknown,
  pass: Pass,
  slope: Readonly<Record<string, number>>,
  tolRel: number,
): number {
  const { lhs, rhs } = relationSides(pass, u);
  const x = solvedAt(pass, u) ?? u.span;
  return slope[u.id] * tolAt(u, x, tolRel) + roundingOf(lhs, rhs);
}

/** The value of a solved param in a calculation. */
const solvedAt = ({ of, values }: Pass, { id }: Pick<Unknown, 'id'>): number | undefined =>
  values[of.order.cell.get(`p:${id}`) as number];

/** Whether a relation has something that its miss can be compared with. An equation that has to be zero shows none. */
const hasScale = (u: Unknown, pass: Pass): boolean =>
  largestIn(pass, u) > Math.abs(relationAt(pass, u) ?? 0);

/** Whether an unknown's relation, read from a calculation, is within its tolerance (tolOf) — the
 *  test a settled set and a verified solve both apply. */
export function holdsAt(
  u: Unknown,
  pass: Pass,
  slope: Readonly<Record<string, number>>,
  tolRel: number,
): boolean {
  const g = relationAt(pass, u);
  if (g === undefined) return isWithoutCurrent(pass, u);
  return Math.abs(g) <= tolOf(u, pass, slope, tolRel);
}

/** A param where its search landed: its value and its slope. */
function land(ctx: SolveContext, u: Unknown, { x, slope }: Landed): void {
  ctx.at[u.id] = x;
  ctx.slope[u.id] = slope;
  ctx.seeded.delete(u.id);
}

/**
 * Settle a set of solved params that depend on each other by repeating one-unknown searches: each
 * sweep searches every member in document order with the others at their current values. Never more
 * than Settings.solveSweeps sweeps: a set still moving after them is reported, naming its members
 * and the largest move of the last sweep, rather than iterated further.
 *
 * The set has settled when every member's relation, read from the sweep's last evaluation — where
 * every member sits at the value it landed on — is within its tolerance: each member is within
 * its own tolerance of its root (tolAt), by its slope, given where the others ended up. That
 * evaluation then IS a simultaneous answer, and a confirming sweep would only land every search
 * where it already is.
 *
 * A member whose search fails inside a set has failed with the others where they happened to
 * stand, so its failure says nothing about the set: it is reported as the set not settling, never
 * as the member having no solution. On the first sweep, where the others may still sit where they
 * started, such a member is searched again after others have landed before
 * anything is reported.
 */
function settle(ctx: SolveContext, set: readonly Unknown[]): Outcome {
  const { solveSweeps, solveTolRel } = ctx.settings;
  let pass: Pass | undefined;
  let moves: number[] = [];
  /** Each move relative to the member's own range. */
  const sharesOf = (by: readonly number[]): number[] => by.map((m, i) => m / set[i].span);
  /** The largest share in each whole sweep. */
  const largest: number[] = [];
  /** The set after `sweeps` whole sweeps, the last of which moved its members by `by`. With `lost`, that
   *  member had a solution in each of them, and has none beside the values that the others moved to. */
  const unsettled = (
    sweeps: number,
    by: readonly number[],
    at: { pass: Pass; on: SolveContext },
    lost?: Unknown,
  ): Outcome => {
    // The largest move is quoted in its own unit.
    const shares = sharesOf(by);
    const worst = shares.indexOf(Math.max(...shares));
    const { by: simplifications, declared } = separationOf(set);
    return {
      ok: false,
      u: lost ?? set[worst],
      ...at,
      ...failOn({
        kind: 'did-not-settle',
        data: {
          members: set.map((o) => searchDataOf(ctx, o, [])),
          simplifications,
          ...(declared.length ? { declared } : {}),
          why: {
            kind: 'sweeps',
            sweeps,
            moved: { name: set[worst].p.name, by: by[worst] },
            moves: set.map((o, i) => ({ name: o.p.name, by: by[i] })),
            ...(lost ? { lost: lost.p.name } : {}),
          },
        },
      }),
    };
  };
  /** How many sweeps it took until each member was within its tolerance. */
  let near = 0;
  for (let sweep = 0; sweep < near + solveSweeps; sweep++) {
    const before = moves;
    moves = set.map(() => 0);
    // On the first sweep a member that finds nothing — no root, or nothing that evaluates — was
    // searched with members it reads still where they started: the middle of their ranges, or the
    // simplified circuit's values (Run.start). It is put back at the
    // end of that sweep's order and searched again once others have landed, and again after that
    // while something new has landed since it was last put back. Each putting back needs a new
    // landing, and a sweep has only so many, so this ends. Only a budget that ran out, which
    // nothing the others do can change, is never put back.
    const order = set.map((_, i) => i);
    /** For each member put back, how many members had landed when it was. */
    const deferredAt = new Map<number, number>();
    let landed = 0;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const u = set[i];
      const found = searchStaged(
        ctx,
        u,
        set.filter((o) => o !== u),
      );
      const prev = deferredAt.get(i);
      if (
        !found.ok &&
        sweep === 0 &&
        !outOfBudget(found.failure) &&
        k < order.length - 1 &&
        (prev === undefined || landed > prev)
      ) {
        deferredAt.set(i, landed);
        order.push(i);
        continue;
      }
      if (!found.ok) {
        // Where the moves grow from one sweep to the next, the set moves away from its solution, and
        // the range of the member that found nothing is not what stopped it.
        const last = [...largest, Math.max(...sharesOf(moves))].slice(-3);
        const grows = last.some((m, n) => n > 0 && m > last[n - 1]);
        if (grows && !outOfBudget(found.failure)) return unsettled(sweep, before, found, u);
        const inner = found.cause;
        const members = set.map((o) => searchDataOf(ctx, o, []));
        const { by, declared } = separationOf(set);
        return {
          ...found,
          // The member that failed keeps its own cause, with the set it was one of; a budget
          // that ran out is the set's own failure.
          ...failOn(
            inner.kind === 'limit' && outOfBudget(found.failure)
              ? { kind: 'limit', data: { ...inner.data, set: members } }
              : (withSet(inner, members, by, declared) ?? {
                  kind: 'did-not-settle',
                  data: {
                    members,
                    simplifications: by,
                    ...(declared.length ? { declared } : {}),
                    why: { kind: 'member', failure: inner },
                  },
                }),
          ),
        };
      }
      moves[i] = Math.abs(found.x - ctx.at[u.id]);
      land(ctx, u, found);
      pass = found.pass;
      landed++;
    }
    largest.push(Math.max(...sharesOf(moves)));
    // `pass` is the last member's accepted probe, calculated with every other member at the value
    // it landed on in this sweep.
    // A steep relation can miss by much while each member is within its tolerance. The sweeps then go on, as many
    // again at the most, until it holds too or no member moves by more than rounding.
    const at = pass as Pass;
    const isNear = set.every((u) => holdsAt(u, at, ctx.slope, solveTolRel));
    if (isNear && !near) near = sweep + 1;
    const isLast = sweep + 1 === near + solveSweeps;
    if (
      isNear &&
      (set.every((u) => isMetAt(ctx, u, at) || (isLast && !hasScale(u, at))) ||
        set.every((u, i) => moves[i] <= FINEST * tolAt(u, ctx.at[u.id], solveTolRel)))
    )
      return {
        ok: true,
        pass: at,
        sweeps: sweep + 1,
      };
  }
  return unsettled(near + solveSweeps, moves, { pass: pass as Pass, on: ctx });
}

/** That some params have no range to search, with why no range could be read for each where that is known.
 *  Where each typed range has only one end, it names the missing ones. */
function noRange(
  ctx: SolveContext,
  of: readonly { p: SheetVar; why?: string; noRoom?: NoRoom }[],
): NotDeterminedData {
  const names = of.map(({ p }) => p.name);
  // Where the tables or the circuit would give a range and could not, the reason says more.
  const missing = of.flatMap(({ p, why }) => (why ? [] : missingEnd(p)));
  if (missing.length === of.length)
    return {
      why: 'range-missing',
      names,
      message: missing.map(({ name, end }) => `${name} has no ${end}. Type one.`).join(' '),
      missing,
    };
  const many = of.length > 1;
  const noRoom = of.flatMap(({ p, noRoom: x }) =>
    x?.devices.length
      ? [
          {
            ...x,
            name: p.name,
            devices: x.devices.map((device) => turnedAt(ctx.run.circuit.tree, device)),
          },
        ]
      : [],
  );
  return {
    why: 'range-missing',
    names,
    ...(noRoom.length ? { noRoom } : {}),
    message:
      `${andList(names)} ${many ? 'have' : 'has'} no range to search. ` +
      `Give ${many ? 'each of them' : 'it'} a range, with its minimum below its maximum.` +
      of
        .flatMap(({ p, why }) => (why ? [` No range is known for ${p.name}: ${why}.`] : []))
        .join(''),
  };
}

/**
 * The params of the sheet at `path` that no search can find, and the failures that say why, added to
 * `ctx.unfound` and `ctx.failed`: each param with no range to search, each whose
 * relation is not read (problemAt), and each whose relation does not read it. What the structure gate
 * withholds fails with the sheet.
 */
function refuseUnsearchable(ctx: SolveContext, path: string, doc: LinedSheet): void {
  const { ranges } = ctx;
  const { gates } = ctx.run;
  const { unsearched } = ctx.sheets.get(path) as Solving;
  const imposed = (n: string): boolean => isImposed(ctx.run.imposed, `${path}${n}`);
  const notFound = (n: string): void =>
    void ctx.unfound.set(`${path}${n}`, { level: path, name: n });
  const fail = (cause: Cause, about: Pick<Failed, 'param' | 'params'> = {}): void =>
    void ctx.failed.push({ path, ...failOn(cause), ...about });
  // A problem that reaches the design itself (a searched param, the device) leaves the sheet with
  // no design: the sheet's item fails with it. One confined to equations leaves the design standing;
  // each equation it is about fails with it instead (itemsOf), and the run goes on.
  const gate = gates.levels.get(path);
  if (gate?.design)
    fail(
      structureCause(
        gate.problems,
        [...new Set(doc.params.map((p) => p.name))].filter((n) => gate.params.has(n)),
      ),
    );
  // An imposed param takes its value and is not searched, so a missing range touches nothing there.
  const rangeless = doc.params.flatMap((p) => {
    if (!p.relation || ranged(p) || imposed(p.name)) return [];
    // It waits on a transistor that fails, and with another one its range can be another too.
    if (gates.withheld.get(`p:${path}${p.name}`)?.isTransistor) return [];
    const read = ranges.get(`${path}${p.name}`);
    if (!read) return [{ p }];
    return 'range' in read ? [] : [{ p, why: read.why, noRoom: read.noRoom }];
  });
  if (rangeless.length) {
    const names = rangeless.map(({ p }) => p.name);
    for (const n of names) {
      notFound(n);
      unsearched.set(n, 'no-range');
    }
    // Each one says on its own item that it has nowhere to be searched.
    if (!gate?.design)
      fail({ kind: 'not-determined', data: noRange(ctx, rangeless) }, { params: names });
  }
  // A param whose relation is not read is not searched either: no trial value would give a number.
  for (const p of doc.params) {
    if (ctx.unfound.has(`${path}${p.name}`) || imposed(p.name)) continue;
    const relation = p.relation;
    for (const expression of relation ? [relation.lhs, relation.rhs] : []) {
      const syntax = problemAt(ctx.run.circuit.tree, expression, path);
      if (!syntax) continue;
      notFound(p.name);
      unsearched.set(p.name, 'declaration');
      fail(
        {
          kind: 'cannot-evaluate',
          data: { why: 'syntax', name: p.name, reason: '', syntax },
        },
        { param: p.name },
      );
      break;
    }
  }
  // A param whose relation does not move with it is not searched either: a search would read the
  // same value everywhere and single nothing out. Each is refused on its own item in validation's
  // own words, so a reader of both meets each refusal once.
  for (const { name } of doc.params) {
    const id = `${path}${name}`;
    if (!gates.unread.has(id) || ctx.unfound.has(id) || imposed(name)) continue;
    notFound(name);
    unsearched.set(name, 'not-read');
    fail(structureCause([undeterminedBy(name)]), { param: name });
  }
}

/**
 * What the relation of the solved param `id` follows from, where something it reads, directly or
 * through other quantities, has no value whatever the searches find: the first such thing in the
 * order that the expressions read them. That is a param not found, a block that is not evaluated, a
 * transistor with no table or already beyond its table, or what the structure gate withholds. A search
 * of such a param has nothing to steer by. With `blocks`, only such a block and such a transistor
 * count, and the params that wait on one of them.
 */
function waitsOn(ctx: SolveContext, id: string, blocks = false): Origin | undefined {
  const { imposed, circuit } = ctx.run;
  const { graph, levels } = circuit;
  const relations = relationsOf(graph);
  const own = `p:${id}`;
  const seen = new Set([own]);
  /** Whether it is a block that is not evaluated, or a transistor with no table or beyond its table. */
  const isBlock = ({ level, isTransistor }: Origin): boolean =>
    !levels.has(level) ||
    (isTransistor === true && (!levels.get(level)?.table || ctx.beyond.has(level)));
  const read = (x: StructureRelation): Origin | undefined => {
    for (const v of x.reads) {
      if (seen.has(v)) continue;
      seen.add(v);
      if (v.startsWith('p:') && isImposed(imposed, v.slice('p:'.length))) continue;
      const stop = stoppedBy(v, circuit, ctx);
      if (stop && (!blocks || isBlock(stop))) return stop;
      const by = relations.get(v);
      const from = by && by.determines !== null ? read(by) : undefined;
      if (from) return from;
    }
    // An output of a block whose sheet is not known is a name that nothing defines.
    for (const n of x.unplaced ?? []) {
      const from = unknownBlock(levels, n);
      if (from) return from;
    }
    return undefined;
  };
  const relation = relations.get(own);
  return relation && read(relation);
}

/** What a circuit gives before any search. */
interface Before {
  /** The value of a param or of a node, by its unknown. One that depends on a search has none. */
  readonly valueOf: (id: string) => number | undefined;
  /** The same with other numbers in place of typed ones. */
  readonly valueAt: (typed: Trial) => Before['valueOf'];
  /** The transistors that are beyond their tables already. No value that a search finds changes a typed
   *  length or a typed voltage, so these transistors have no operating point at any trial. */
  readonly beyond: () => Set<string>;
}

/** The circuit of `run` calculated once, when something first reads it, with no value for any param that is
 *  searched for. `sides` are the relations of its order. A proof on a shifted table calculates only what the
 *  proof reads, and a node beside it can be held by something else, so the whole circuit is calculated. */
function calculatedBefore(run: Run, { sides }: Calculation['order']): Before {
  const { circuit, imposed } = run;
  const searched = paramsOfTree(circuit.top.at).flatMap(({ p, id }) =>
    p.relation && !isImposed(imposed, id) && !sides.get(id)?.calculated ? [id] : [],
  );
  let known: Pass | undefined;
  const pass = (): Pass =>
    (known ??= calculationOf({ ...run, gates: (run.repeats ?? run).gates }, searched).run({}));
  const valueIn =
    (from: () => Pass): Before['valueOf'] =>
    (id) => {
      const { of, values } = from();
      return values[of.order.cell.get(id) ?? -1];
    };
  return {
    valueOf: valueIn(pass),
    valueAt: (typed) => {
      const changed = pass().of.run({}, pass(), typed);
      return valueIn(() => changed);
    },
    beyond: () =>
      new Set(
        [...pass().sized].flatMap(([at, { report }]) => (report.outside?.length ? [at] : [])),
      ),
  };
}

/** Every param of `among` that waits on something not found (waitsOn), added to those not found, and
 *  every one that waits on one of them. */
function withholdReaders(ctx: SolveContext, among: Iterable<string>, blocks = false): void {
  const left = new Set([...among].filter((id) => !ctx.unfound.has(id)));
  for (let grew = true; grew;) {
    grew = false;
    for (const id of left) {
      const from = waitsOn(ctx, id, blocks);
      if (!from) continue;
      ctx.unfound.set(id, from);
      left.delete(id);
      grew = true;
    }
  }
}

/**
 * Finds the params of `steps`, one step after the other, each with every earlier one held at the
 * values it landed on, and returns the circuit calculated with all of them where they landed. A step
 * of one is one search. The params of a larger one depend on one another, so they are found together
 * (findGroup). Where that stops without an answer, a declared simplified circuit can still give them a
 * start, and they are then settled from there (settle).
 *
 * A step that fails is not found, each of its params its own cause, and the search goes on. A later
 * one is then searched only where its relations read nothing that was not found, because what reads
 * such a value has nothing to steer by; otherwise it is not found either, as following from what it
 * reads. A step that holds a param not found is not found whole: its members read each other.
 */
function runSteps(ctx: SolveContext, steps: Steps): Pass {
  let last: Pass | undefined;
  /** The params not found so far, by what each follows from. */
  const notFound = (names: readonly string[], causeOf: (id: string) => Origin): void => {
    for (const id of names) if (!ctx.unfound.has(id)) ctx.unfound.set(id, causeOf(id));
    last = undefined;
  };
  /** Finds one step, or says why it is not found. */
  const run = (names: readonly string[], place: number): void => {
    // Some were found with the values that they follow from.
    if (names.every((id) => groupOf(ctx, id))) return;
    if (ctx.unfound.size) {
      const waits = new Map(
        names.flatMap((id) => {
          const from = ctx.unfound.get(id) ?? waitsOn(ctx, id);
          return from ? [[id, from] as const] : [];
        }),
      );
      const [first] = waits.values();
      if (first) return notFound(names, (id) => waits.get(id) ?? first);
    }
    const members = names.map((id) => ctx.unknowns.get(id) as Unknown);
    const [u] = members;
    let outcome: Outcome;
    if (members.length === 1 && u.range.from === 'wiring') {
      const found = findAlone(ctx, u, [...ctx.unfound.keys(), ...steps.slice(place + 1).flat()]);
      last = undefined;
      if (!found) return;
      outcome = found;
    } else if (members.length > 1) {
      const later = [...ctx.unfound.keys(), ...steps.slice(place + 1).flat()];
      const missed = findGroup(ctx, names, later);
      last = undefined;
      if (!missed) return;
      if (!missed.isOpen || !names.some((id) => ctx.seeded.has(id))) {
        const stop = missed.isOpen ? stopInRanges(ctx, members, missed.at) : undefined;
        return failAll(ctx, names, (...of): Cause => {
          const cause = missed.causeOf(...of);
          if (cause.kind === 'no-point') return ifKept(ctx, members, cause);
          if (cause.kind !== 'limit') return cause;
          const { by, declared } = separationOf(members);
          const separated = {
            ...(by.length ? { separatedBy: by } : {}),
            ...(declared.length ? { declared } : {}),
          };
          return { ...cause, data: { ...cause.data, ...(stop ? { stop } : {}), ...separated } };
        });
      }
      for (const name of names) ctx.inTurn.add(name);
      outcome = settle(ctx, members);
    } else {
      let found = searchStaged(ctx, u, []);
      // Where the typed range holds no solution, the search goes on over all that the table holds.
      const { from, range } = u.range;
      const hasMore = from === 'table' && (range[0] < u.lo || range[1] > u.hi);
      if (!found.ok && hasMore && !outOfBudget(found.failure))
        found = searchStaged(ctx, { ...u, lo: range[0], hi: range[1] }, []);
      if (found.ok) land(ctx, u, found);
      outcome = found;
    }
    if (!outcome.ok) {
      const { failure, cause, pass, on } = outcome;
      const { path } = outcome.u;
      const failed = failedParams(failure);
      const from = new Report(pass, on).blockBehind(path, failed);
      ctx.failed.push({ path, failure, cause, ...(from !== undefined ? { from } : {}) });
      return notFound(names, (id) => {
        const name = sheetOf(id) === path ? id.slice(path.length) : '';
        return { level: path, name: failed.includes(name) ? name : failed[0] };
      });
    }
    if (u.path === '') ctx.sweeps = Math.max(ctx.sweeps, outcome.sweeps ?? 0);
    last = outcome.pass;
  };
  steps.forEach(run);
  return last ?? evaluate(ctx);
}

/** Finds the node voltage `u` that depends on no other one that is still open, or says why it has no value. */
function findAlone(ctx: SolveContext, u: Unknown, later: readonly string[]): NotFound | undefined {
  const missed = findGroup(ctx, [u.id], later);
  if (!missed) return undefined;
  const { isOpen, isInJump, none = {}, causeOf } = missed;
  const cause = causeOf([searchDataOf(ctx, u, [])], [''], () => []);
  const isLimited = isOpen && !isInJump && cause.kind === 'limit' && cause.data.limit === 'ranges';
  if (none.unreached) return failedWith(ctx, u, cause);
  const kept = cause.kind === 'no-point' ? ifKept(ctx, [u], cause).data : {};
  const { near, earlier } = none;
  ctx.none.set(u.id, { ...ctx.none.get(u.id), ...(kept as NoneAlone), near, earlier });
  // The ends of the range say how far the circuit is from a solution.
  const [lo, hi] = u.range.range;
  const read = search(ctx, { ...u, lo, hi }, []);
  // Where no value gives the sheet its numbers, the reason says more than that not every value was tried.
  const isLess = read.ok || (isLimited && read.cause.kind !== 'cannot-evaluate');
  return isLess ? failedWith(ctx, u, cause) : read;
}

const failedWith = (ctx: SolveContext, u: Unknown, cause: Cause): NotFound => ({
  ok: false,
  u,
  pass: evaluate(ctx),
  on: ctx,
  ...failOn(cause),
});

/** The slopes of the relations of the solved params at the values of a design, for all tables that are read a
 *  little differently. A run can search for fewer params than another one, because it found no value of the
 *  others. So the slopes go by the names of the params that they belong to. */
const SLOPES = new WeakMap<Readonly<Record<string, number>>, Map<string, Slopes>>();

/** Finds the solved params beside the values that they have on almost the same sheet (SolveOptions.near), in
 *  steps along the slopes of their relations (step.ts). Undefined where the steps don't reach a solution
 *  there, and the params are then searched for. */
function nearby(ctx: SolveContext): Pass | undefined {
  const { options, settings } = ctx.run;
  const { near } = options;
  const all = [...ctx.unknowns.values()].filter((u) => !ctx.unfound.has(u.id));
  if (!near || !all.length || !all.every((u) => u.id in near)) return undefined;
  const known = all.map((u) => near[u.id]);
  const circuit = steppedWith(all, settings, (trial) => evaluate(ctx, trial));
  let before = SLOPES.get(near);
  if (!before) SLOPES.set(near, (before = new Map()));
  const names = all.map((u) => u.id).join();
  const slopes = before.get(names) ?? slopesBeside(known, circuit);
  if (!slopes) return undefined;
  before.set(names, slopes);
  const found = foundBeside(known, circuit, slopes);
  if (!found) return undefined;
  Object.assign(ctx.at, trialOf(all, found.values));
  Object.assign(ctx.slope, trialOf(all, slopes.own.map(Math.abs)));
  ctx.seeded.clear();
  return found.at;
}

/** A circuit as its solve leaves it. */
export interface Solution {
  readonly report: Report;
  /** The value that a search found, by the path of its param. */
  valueOf(param: string): number | undefined;
  /** Each part of a range in which a search could have landed on another value, with every other search where
   *  it landed: of the searches that come after that of `after`, or of all. The gate voltages of other transistors
   *  that have what a line states come before these (gateId). It reads the ends of the equal
   *  parts of each range (equalPoints). Of two values that are found together, it changes the outer one. A
   *  search that another one repeats, or that finds its value in a larger group, has none. */
  otherParts(after?: string): readonly StartIn[];
  /** Whether another transistor has what a line states. */
  readonly hasOtherGates: boolean;
  /** The same solution, with the other values of its searches. */
  withOthers(others: OtherSolutions): Solution;
  /** What lies between the value that a search found, or the gate voltage of a transistor (gateId), and `other`, with
   *  the gm/ID of `devices` there. Undefined where the relation holds or has no number on the way. */
  between(param: string, other: number, devices: readonly string[]): TurnBetween | undefined;
  /** The range read for each solved param, by path (rangesOfTree). */
  readonly ranges: ReadonlyMap<string, FoundRange>;
  /** Each solved param that has a value, with its range where some typed values have the numbers `typed`. A design
   *  beside this one stays in these ranges (besideOf). */
  readonly foundAt: (typed: Trial) => readonly Unknown[];
  readonly settings: Settings;
  /** Every operating point of the circuit where its known sizes give several, each as its voltages by the paths of
   *  their params. Absent where there is one. */
  readonly points?: readonly PointVoltages[];
  /** The regions that the voltages of the operating point that was asked for miss, where the sheet could not be
   *  calculated at these voltages. */
  readonly missedRegions?: readonly RegionMiss[];
  /** The same solution, where none of the points is taken, with how the points stand. */
  withStanding(of: PointsStanding): Solution;
  /** The voltages for which not every value was tried, so the circuit can have another operating point. */
  readonly untried?: Untried;
  /** The same solution, where a run with its sizes held says which values were not tried. */
  withUntried(untried: Untried | undefined): Solution;
  /** The circuit without the voltages `untried`. What it says holds at every operating point. */
  withoutUntried(): Solution;
  /** The same solution, as one of several that the circuit can have. */
  asOneOf(of: OneOf): Solution;
  /** The items that miss at this operating point and that another one can meet, by their key, and why that is not
   *  known. */
  readonly openMisses?: { readonly items: ReadonlySet<string>; readonly cause: Cause };
  /** Another operating point is still to be compared with the error of the tables (ListedPoint.toCompare). */
  readonly toCompare?: true;
  /** Where the searches of the top sheet started, where the simplified circuit gave them a start. */
  readonly start?: StartUsed;
  /** Where the top sheet settled: the slope of each param's relation at its root (tolOf), and the
   *  most repetitions a set of its own params took, 0 where it has none. */
  readonly settled?: { slope: Readonly<Record<string, number>>; sweeps: number };
}

/** Why an operating point is not taken as the design although the sheet has numbers there: the circuit can be at
 *  another one. */
export interface OneOf {
  /** The voltages, by their paths, that this is said of. */
  readonly voltages: readonly string[];
  /** The items that miss at this one and that another one can meet, by their key. */
  readonly open: ReadonlySet<string>;
  readonly found: PointsFound;
}

/** A circuit that is ready to be solved: its solved params with their ranges and the values they start from,
 *  and the searches in the order in which each reads only what is known. */
interface OpenSolve {
  readonly ctx: SolveContext;
  readonly steps: Steps;
  /** Each sheet of the tree. */
  readonly levels: readonly { readonly path: string; readonly doc: LinedSheet }[];
  readonly start?: ReturnType<typeof startInWiring>;
  readonly before: Before;
}

function openSolve(run: Run): OpenSolve {
  const { circuit, gates, imposed, settings } = run;
  const sheets = new Map<string, OpenSheet>();
  const unknowns = new Map<string, Unknown>();
  const calc = calculationOf(run, []);
  const before = calculatedBefore(run, calc.order);
  const ctx: SolveContext = {
    run,
    ranges: rangesOfTree(circuit, imposed ?? {}, before.valueOf),
    settings,
    gates,
    sheets,
    unknowns,
    calc,
    last: {},
    budget: { left: settings.solveEvaluations },
    at: {},
    unfound: new Map(),
    beyond: new Set(),
    failed: [],
    several: new Map(),
    slope: {},
    fromSizes: new Map(),
    directions: new Map(),
    none: new Map(),
    sweeps: 0,
    searchedEnds: new Map(),
    seeded: new Set(),
    inTurn: new Set(),
  };
  const levels = [...circuit.levels.values()].flatMap(({ path, at }) =>
    isLine(at) ? [] : [{ path, doc: at }],
  );
  for (const { path } of levels)
    sheets.set(path, {
      unknowns: [],
      calculated: [],
      unsearched: new Map(),
      together: new Map(),
    });
  for (const { path, doc } of levels) refuseUnsearchable(ctx, path, doc);
  const { sides } = ctx.calc.order;
  for (const { path, doc } of levels) {
    const open = doc.params
      .filter((p) => {
        const id = `${path}${p.name}`;
        return (
          p.relation &&
          !ctx.unfound.has(id) &&
          !gates.withheld.has(`p:${id}`) &&
          !isImposed(imposed, id)
        );
      })
      .map((p) => unknownOf(doc, path, p, ctx.ranges));
    const sheet = sheets.get(path) as OpenSheet;
    sheet.calculated = open.filter((u) => sides.get(u.id)?.calculated);
    sheet.unknowns = open.filter((u) => !sides.get(u.id)?.calculated);
    for (const u of sheet.unknowns) unknowns.set(u.id, u);
  }
  // A solved param whose relation reads what a block that is not evaluated would provide (directly,
  // or through a device or an equation) is not searched: no value of it gives that block a value.
  // It waits on the block, as every other reader does, and the block's own item says why. So does one
  // whose relation reads a transistor that is beyond its table already.
  if (unknowns.size) ctx.beyond = before.beyond();
  withholdReaders(ctx, unknowns.keys(), true);
  for (const [path, sheet] of sheets)
    sheet.unknowns = sheet.unknowns.filter((u) => {
      const open = !ctx.unfound.has(`${path}${u.p.name}`);
      if (!open) unknowns.delete(u.id);
      return open;
    });
  const top = sheets.get('') as OpenSheet;
  ctx.calc = calculationOf(run, ctx.unfound.keys());

  // A param held at the simplified circuit's value while the others of its group are searched only
  // where the full circuit's wiring allows that value; anywhere else at the middle of its range.
  const start = run.start ? startInWiring(ctx, top, run.start, before.valueOf) : undefined;
  for (const u of unknowns.values()) {
    const from = start?.held[u.id];
    ctx.at[u.id] = from ?? middleOf(u);
    if (from !== undefined) ctx.seeded.add(u.id);
  }
  const steps = searchPlan(circuit.graph, [...unknowns.keys()]);
  for (const names of steps)
    if (names.length > 1)
      for (const id of names)
        sheets.get(sheetOf(id))?.together.set(id.slice(sheetOf(id).length), names);
  return { ctx, steps, levels, before, ...(start ? { start } : {}) };
}

/** The failure of a search with how the operating points stand. */
const withStanding =
  (of: PointsStanding) =>
  (f: Failed): Failed => {
    if (f.cause.kind !== 'several-points') return f;
    const { cause, failure } = failOn({ ...f.cause, data: { ...f.cause.data, ...of } });
    return { ...f, cause, failure: { ...f.failure, message: failure.message } };
  };

/**
 * Finds every value to find of a circuit: every param of a sheet or of a block that has a `relation`.
 * One whose relation says what it equals is calculated with everything else (calculate.ts). Each other one
 * has a relation that must read zero. The range that the author states is searched first, and then the
 * rest of what the table or the circuit allows (searchRangeOf, searchStaged, searchWith). Where the
 * author's range lies wholly outside that, only what the circuit allows is searched, and the result says
 * that the value is outside the range.
 *
 * There is one list of searches for the circuit, because a block is a part of it like any other:
 * which value is found before which follows from what reads what, not from the sheet that holds it.
 * The params are grouped by the structural analysis into sets that read each other, in the order
 * their relations read each other (searchPlan, runSteps): a device is read one quantity at a time, so
 * a relation that reads a device's gate voltage does not thereby read its current.
 *
 * The values a search starts from never come from the document: before anything is searched, every
 * searched param is placed at the middle of its range. So no stored value reaches any calculation of
 * the solve, and the answer is the same whatever the panel was showing.
 *
 * Settled is reported only after verification: every searched param's relation, read from the
 * calculation that is returned, within its tolerance — each param within its own tolerance of its
 * root (tolAt), by the slope its search read. That calculation has every searched param at its final
 * value; a relation a missed dependency left behind would show here.
 */
export function solveTree(run: Run): Solution {
  const { ctx, steps, levels, start, before } = openSolve(run);
  const { unknowns } = ctx;
  for (const id of run.options.notFound ?? []) {
    const u = unknowns.get(id);
    if (u) ctx.unfound.set(id, { level: u.path, name: u.p.name });
  }

  let pass = nearby(ctx) ?? runSteps(ctx, findFromSizes(ctx, steps));
  // Every param that landed is read again: one whose relation reads a value a later search moved is
  // off its tolerance, and is not found. Where a search failed, one that reads a param not found
  // gives no number here, and withholdReaders withholds it.
  const { solveTolRel } = run.settings;
  /** Whether a voltage follows from the sizes without those that were not found, and its relation reads one of them. */
  const isAlone = (id: string): boolean =>
    ctx.fromSizes.has(id) && readsSome(ctx, id, ctx.unfound.keys());
  const off = [...unknowns.values()].filter(
    (u) =>
      !ctx.unfound.has(u.id) &&
      !isAlone(u.id) &&
      !holdsAt(u, pass, ctx.slope, solveTolRel) &&
      (!ctx.failed.length || relationAt(pass, u) !== undefined),
  );
  for (const { path } of levels) {
    const own = off.filter((u) => u.path === path);
    if (own.length) ctx.failed.push(offTolerance(ctx, path, own, pass));
  }
  for (const u of off) ctx.unfound.set(u.id, { level: u.path, name: u.p.name });
  // The values of the params not found are trial values, not answers, and so is everything
  // calculated from them. So the circuit is calculated once more without them: what reads one,
  // directly or through other values, has no number, and what reads none of them reads the same.
  // It needs no budget: only a search stops on a budget that ran out.
  const without = (on: SolveContext, among: Iterable<string> = [...unknowns.keys()]): Pass => {
    withholdReaders(on, among);
    return evaluate(on);
  };
  if (ctx.unfound.size)
    pass = without(
      ctx,
      [...unknowns.keys()].filter((id) => !isAlone(id)),
    );
  while (refuseBeyondWires(ctx, pass)) pass = without(ctx);
  const names = ctx.untried?.names.filter((name) => ctx.points || !ctx.retried?.has(name)) ?? [];
  const untried = names.length ? { ...ctx.untried, names } : undefined;
  const solutionOf = (on: SolveContext, at = pass): Solution => {
    const report = new Report(at, {
      ...on,
      marginBetween: (...of) => marginBetween(on, ...of),
      marginOfDirection: (...of) => marginOfDirection(on, ...of),
      openInLimit: (...of) => openInLimit(on, steps, ...of),
    });
    const gates = new Map(
      [...at.sized].map(
        ([
          level,
          {
            report: { ok, vgs },
          },
        ]) => [gateId(level), ok ? vgs : undefined],
      ),
    );
    return {
      report,
      valueOf: (param) => solvedAt(at, { id: param }) ?? gates.get(param),
      otherParts: (after) => [...otherGates(ctx, at, after), ...otherParts(on, steps, after)],
      hasOtherGates: otherGates(ctx, at).length > 0,
      withOthers: (others) => solutionOf({ ...on, others }, at),
      between: (param, other, devices) =>
        betweenIn({ ...on, at: { ...on.at } }, at, param, other, devices),
      ranges: ctx.ranges,
      foundAt: (typed) => {
        const { circuit, imposed = {} } = run;
        const ranges = rangesOfTree(circuit, imposed, before.valueAt(typed));
        return solvedIn(ctx).flatMap(({ doc, path, p, id }) =>
          ctx.unfound.has(id) ? [] : [unknownOf(doc, path, p, ranges)],
        );
      },
      settings: run.settings,
      ...(ctx.points ? { points: ctx.points } : {}),
      ...(ctx.missedRegions ? { missedRegions: ctx.missedRegions } : {}),
      withStanding: (of) => solutionOf({ ...on, failed: on.failed.map(withStanding(of)) }, at),
      ...(untried ? { untried } : {}),
      withUntried: (of) => solutionOf({ ...on, untried: of }, at),
      withoutUntried: () => {
        const apart = { ...on, unfound: new Map(on.unfound), failed: [...on.failed] };
        leaveOpen(apart, names, severalValues(names, { points: 1, untried }));
        return solutionOf(apart, without(apart));
      },
      asOneOf: ({ voltages, open: items, found }) => {
        const oneOf = severalValues(voltages, { ...found, hasNumbers: true });
        return {
          ...solutionOf({ ...on, oneOf }, at),
          openMisses: { items, cause: oneOf[0].cause },
        };
      },
      ...(start ? { start: { ...start, inTurn: ctx.inTurn } } : {}),
      ...(report.at('').res.solve?.kind === 'settled'
        ? { settled: { slope: ctx.slope, sweeps: ctx.sweeps } }
        : {}),
    };
  };
  return solutionOf(ctx);
}

/** The gate voltages of the other transistors that have what a line states, in the order in which the transistors are
 *  calculated: of those after that of `after`, or of all. A transistor that has no size, because a search failed, has
 *  those of a trial, because the search can find a value with another one of them. */
function otherGates(ctx: SolveContext, { sized }: Pass, after?: string): StartIn[] {
  const all = [...sized].map(([level, { report, others }]) => ({
    id: gateId(level),
    gates: (report.ok ? others : ctx.last.others?.get(level))?.gates ?? [],
  }));
  const from = all.findIndex(({ id }) => id === after);
  // The searches come after the transistors.
  if (after !== undefined && from < 0) return [];
  return all
    .slice(from + 1)
    .flatMap(({ id, gates }) => gates.map((v) => new Map([[id, [v, v] as const]])));
}

/** Where the searches of a solved circuit could have landed on other values (Solution.otherParts). A voltage that
 *  follows from known sizes has no other one, because its search tried every value (findFromSizes). */
function otherParts(solved: SolveContext, steps: Steps, after?: string): StartIn[] {
  const from = after === undefined ? 0 : steps.findIndex((names) => names.includes(after)) + 1;
  return steps.slice(from).flatMap((names, i): StartIn[] => {
    const groups = names.flatMap((name) => solved.several.get(name) ?? []);
    if (groups.length)
      return groups.flatMap(({ points, landed }) =>
        points.filter((p) => p !== landed).map(startAt),
      );
    if (names.some((name) => groupOf(solved, name))) return [];
    // What later searches found follows from this value, so it is not known here. The solution keeps what its own
    // searches read.
    const later = new Set(steps.slice(from + i).flat());
    const isBefore = ([id]: readonly [string, unknown]): boolean => !later.has(id);
    const ctx = {
      ...solved,
      at: Object.fromEntries(Object.entries(solved.at).filter(isBefore)),
      searchedEnds: new Map([...solved.searchedEnds].filter(isBefore)),
    };
    const u = ctx.unknowns.get(names[0]);
    if (!u || names.length > 1 || ctx.unfound.has(u.id) || ctx.fromSizes.has(u.id)) return [];
    const s = searcher(ctx, u, []);
    const x = solved.at[u.id];
    if (u.range.quantity === 'l')
      return lengthsTriedIn(ctx.run.circuit, u.id, [u.lo, u.hi]).flatMap((l): StartIn[] => {
        const pass = l === x ? undefined : s.probe(l)?.pass;
        return pass && agreesAtLength(pass, u, REACHED) ? [new Map([[u.id, [l, l]]])] : [];
      });
    return crossedParts(equalPoints(s, u, x) ?? [])
      .filter(([lo, hi]) => x < lo || x > hi)
      .map((at) => new Map([[u.id, at]]));
  });
}

/** The point where the relation of `s` is the furthest from its target between two of its solutions. There is none where
 *  another solution lies between them. */
function furthestBetween(s: Searcher, a: number, b: number): Probe | undefined {
  let first: Probe | undefined;
  const missAt = (x: number): number => {
    const p = s.probe(x);
    first ??= p;
    return p?.g && first && !crosses(first, p) ? missOf(p) : Infinity;
  };
  const { x, y } = closeIn(missAt, Math.min(a, b), Math.max(a, b), 10, Infinity);
  return y < Infinity ? s.probe(x) : undefined;
}

/** What lies between two solutions of a circuit that differ in `param` (Solution.between). */
function betweenIn(
  ctx: SolveContext,
  { sized }: Pass,
  param: string,
  other: number,
  devices: readonly string[],
): TurnBetween | undefined {
  for (const [level, { report, others }] of sized) {
    if (gateId(level) !== param) continue;
    const turn = others?.between([report.vgs, other]);
    return turn && { ...turn, gmId: { [level.slice(0, -PATH_SEP.length)]: turn.gmId } };
  }
  const u = ctx.unknowns.get(param);
  const turn = u && furthestBetween(searcher(ctx, u, []), ctx.at[param], other);
  if (turn?.lhs === undefined || turn.rhs === undefined) return undefined;
  const at = turn.pass.sized;
  return {
    value: turn.lhs,
    isHigher: turn.lhs > turn.rhs,
    gmId: Object.fromEntries(
      devices.flatMap((d) => {
        const gmId = at.get(d + PATH_SEP)?.quantities?.gm_id;
        return gmId === undefined ? [] : [[d, gmId]];
      }),
    ),
  };
}

/** Every solved param of a circuit, also those whose relation gives them. */
const solvedIn = ({ sheets }: SolveContext): Unknown[] =>
  [...sheets.values()].flatMap((s) => [...s.unknowns, ...s.calculated]);

/** The value of a param beyond the range that the nodes around it permit, with that range. Undefined where the value
 *  lies in the range. */
export function beyondWires(
  u: Unknown,
  pass: Pass,
  tolRel: number,
): { readonly x: number; readonly wires: Range } | undefined {
  const x = solvedAt(pass, u);
  const wires = u.permits;
  if (x === undefined || !wires) return undefined;
  const tol = tolAt(u, x, tolRel);
  return x >= wires[0] - tol && x <= wires[1] + tol ? undefined : { x, wires };
}

/**
 * Refuses the first param of the tree, in the order they are calculated, that has a value beyond the
 * range that the nodes around it permit: no circuit has that voltage, whether or not a transistor
 * reads it. It is not found, and a search that read it failed or landed because of it, so what that
 * search found is not an answer either. Whether there was one.
 */
function refuseBeyondWires(ctx: SolveContext, pass: Pass): boolean {
  const { cell } = ctx.calc.order;
  const { solveTolRel } = ctx.settings;
  const place = new Map(ctx.calc.order.steps.map((s, i) => ['cell' in s ? s.cell : -1, i]));
  // A param that a search finds comes before everything that is calculated.
  const placeOfParam = (u: Unknown): number => place.get(cell.get(`p:${u.id}`) ?? NaN) ?? -1;
  for (const u of solvedIn(ctx).sort((a, b) => placeOfParam(a) - placeOfParam(b))) {
    const beyond = ctx.unfound.has(u.id) ? undefined : beyondWires(u, pass, solveTolRel);
    if (!beyond) continue;
    const { x, wires } = beyond;
    const from = { level: u.path, name: u.p.name };
    const reads = (id: string): boolean => readsSome(ctx, id, [u.id]);
    const kept = ctx.failed.filter(
      (f) => !failedParams(f.failure).some((n) => reads(`${f.path}${n}`)),
    );
    ctx.failed.splice(0, ctx.failed.length, ...kept);
    for (const id of ctx.unfound.keys()) if (reads(id)) ctx.unfound.set(id, from);
    ctx.unfound.set(u.id, from);
    ctx.failed.push({
      path: u.path,
      param: u.p.name,
      ...failOn({
        kind: 'not-determined',
        data: {
          why: 'beyond-wires',
          names: [u.p.name],
          message:
            `${u.what}: the statements of the sheet give ${valueText(u, x)}, and the nodes around it ` +
            `permit ${valueText(u, wires[0])} to ${valueText(u, wires[1])}`,
          beyond: {
            value: x,
            wires: [...wires],
            ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
          },
        },
      }),
    });
    ctx.calc = calculationOf(ctx.run, ctx.unfound.keys());
    delete ctx.last.pass;
    return true;
  }
  return false;
}

/** The failure of the params `off` of the sheet at `path`, whose relations read off their tolerance
 *  in `pass`. */
function offTolerance(
  ctx: SolveContext,
  path: string,
  off: readonly Unknown[],
  pass: Pass,
): Failed {
  const { solveTolRel: tolRel } = ctx.settings;
  return {
    path,
    ...failOn({
      kind: 'did-not-settle',
      data: {
        members: off.map((u) => searchDataOf(ctx, u, [])),
        simplifications: [],
        why: {
          kind: 'verification',
          tolRel,
          off: off.map((u) => {
            const { lhs, rhs } = relationSides(pass, u);
            const x = solvedAt(pass, u);
            return {
              name: u.p.name,
              ...(lhs !== undefined ? { lhs } : {}),
              ...(rhs !== undefined ? { rhs } : {}),
              tolerance: tolOf(u, pass, ctx.slope, tolRel),
              ...(x !== undefined && u.least <= Math.abs(x) && Math.abs(x) < u.span
                ? { ofValue: true as const }
                : {}),
            };
          }),
        },
      },
    }),
  };
}

/** Each transistor of a calculation that is not sized, by its path, with its read beyond its table
 *  where that is why. One that waits on a value with no number is not here, because it follows from
 *  what leaves that value without one. */
export const unsizedIn = (pass: Pass): { device: string; outside?: OutsideTable }[] =>
  [...pass.of.circuit.levels.keys()].flatMap((path) => {
    const report = pass.sized.get(path)?.report;
    if (!report || report.ok) return [];
    if (missingBehind(pass, statementOf(pass, path, report.given)).cells.size) return [];
    const outside = report.outside?.[0];
    return [{ device: blockPath(path), ...(outside ? { outside } : {}) }];
  });

/** The statement of a transistor's line about the quantity that left it without a size, if one did. */
function statementOf({ of: { order } }: Pass, path: string, quantity?: string): Reading[] {
  const cell = order.cell.get(`s:${path}${quantity}`);
  const step = cell === undefined ? undefined : order.givenBy.get(cell);
  return step?.kind === 'statement' ? [step.reading] : [];
}
