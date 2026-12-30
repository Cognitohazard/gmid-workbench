// The searches that find the solved params of a sheet and its blocks. Each is a one-unknown search
// inside a range (search); two params that depend on each other are a search inside a search
// (nestedPair), and more are settled by a fixed number of repeated searches (settle). solveTree puts
// them in order and gives the finished solve (Solution): the calculation with each param where its
// search landed, and why the others were not found. Pure, deterministic, never throws. Zero DOM.

import type { OutsideTable } from '../types';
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
} from './types';
import { circuitGraph } from './structure';
import { partsOf, sheetOf } from './meaning';
import {
  relationsOf,
  searchPlan,
  searchedBehind,
  solvedReadBy,
  type SearchInside,
  type SearchStep,
  type StructureRelation,
} from './graph';
import {
  Calculation,
  missingBehind,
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
import { freeNodesWithSources, vgsBy } from './sources';
import { nodeId } from './voltages';
import type { InLimit } from './foundinputs';
import { Report, stoppedBy, type Failed, type Untried, unknownBlock } from './report';
import { valueText, type Solving } from './solved';
import { type Origin, undeterminedBy, type StructureGates } from './gate';
import type { ProofDirection, ProofReason } from './proof';
import {
  isInRegions,
  isWithinTableError,
  noSolutionCause,
  type Cause,
  type NoPointDirection,
  type NotDeterminedData,
  type ItemRef,
  type Law,
  type RelationData,
  type SearchData,
  type SearchEnd,
  type UnevaluableAt,
  type UnevaluablePoint,
  withSet,
  transistorRef,
  pathOfItem,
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
import { isLine, membersOf, type LinedSheet } from './lines';
import { rangeOf, type Range, type Span } from './span';
import {
  isBeyondTable,
  outsideAt,
  rangeOfRoot,
  rootParts,
  stillValue,
  type Part,
  type PartsAsked,
} from './stretches';
import {
  behindOf,
  coordinateOf,
  devicesBehind,
  onShiftedTable,
  withinTableError,
  withOwnLength,
  type ProofMargin,
} from './proofmargin';
import { foundBeside, slopesBeside, type Slopes, type Stepped } from './step';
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
import { crossedParts, crosses, EQUAL_PARTS, equalPoints, FINEST } from './equalpoints';
import type { PointVoltages } from './severalpoints';
import type { Settings } from './settings';
import { andList } from '../units';
import {
  type Bracket,
  type InsideLimit,
  type Landed,
  type OpenSheet,
  type PartsRead,
  type PointsFound,
  type Probe,
  type Run,
  type SearchedEnds,
  type SolveContext,
  type Stopped,
  type Unknown,
  calculationOf,
  evaluate,
  isOneValue,
  agreesAt,
  isWithoutCurrent,
  largestIn,
  leaveOpen,
  namesIn,
  pairNames,
  readsSome,
  relationAt,
  relationSides,
  searchDataOf,
  severalValues,
  tolAt,
} from './solvecontext';
import { findFromSizes, missedRegionsIn } from './fromsizes';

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
  how: How,
  data: SearchData,
): ProofDirection | undefined {
  const proof = proofOfSearch(ctx, u, how, data);
  const known = data.stage === 'physical' && ctx.noneFromSizes.get(u.id)?.direction;
  if (!known) return proof;
  // Where known sizes give no solution, there is none with a transistor outside its region either.
  const isWeaker = known.shown && proof?.shown && isInRegions({ ...data, direction: proof });
  if (proof?.shown && !isWeaker) return proof;
  if (!known.shown && proof?.shown === false && proof.reason.kind === 'table-error') return proof;
  const currentSource = heldBySource(ctx, u, data.relation.law);
  const bySource = currentSource ? { currentSource } : {};
  if (known.shown) return { ...known, ...bySource };
  return withMiss(ctx, u, { shown: false, reason: { ...known.reason, ...bySource } });
}

/** The same from this search alone. What the table shows has to hold with the error of the table too. */
function proofOfSearch(
  ctx: SolveContext,
  u: Unknown,
  how: How,
  data: SearchData,
): ProofDirection | undefined {
  let proof = proofOnTable(ctx, u, how, data);
  const isFree = proof?.shown === false && ['free-node', 'turned'].includes(proof.reason.kind);
  const free = isFree ? proof : undefined;
  // The error of the tables can turn the current of a source round, and so leave a node free. Where it also gives
  // the relation a solution, that is the reason, because it says what to simulate.
  if (free) {
    const asRead = { ...ctx, directions: undefined, parts: new Map() };
    proof = proofOnTable(asRead, u, how, data);
  }
  // A range that the wiring does not give proves nothing, whatever is shown of it.
  if (!proof?.shown || ctx.run.repeats || data.range.from !== 'wiring') return free ?? proof;
  const { open, source } = marginOf(ctx, u, how.nest, proof, data.relation);
  if (free && (open?.kind !== 'table-error' || open.gap)) return free;
  if (!open) return { ...proof, ...(source ? { source } : {}) };
  const { currentSource } = proof;
  return { shown: false, reason: { ...open, ...(currentSource ? { currentSource } : {}) } };
}

/** The error of the tables leaves a voltage of known sizes a solution. This says how far the search missed one. */
function withMiss(
  ctx: SolveContext,
  u: Unknown,
  { shown, reason }: Extract<NoPointDirection, { shown: false }>,
): ProofDirection {
  const { lo, hi } = ctx.searchedEnds.get(u.id) as SearchedEnds;
  const misses = [lo, hi].flatMap(({ g }) => (g === undefined ? [] : [Math.abs(g)]));
  return { shown, reason: { ...reason, miss: Math.min(...misses) } };
}

/**
 * The same on the table as it is. The search must cover the whole range that the wiring allows, and find
 * one value alone or, with `nest`, the outer one of a pair.
 *
 * At the design point, the range is divided into parts (rootParts), and each must hold no root. At fixed
 * sizes, a voltage that is searched with all others has a proof of its own (sizedvoltages.ts), and another
 * search proves nothing.
 */
function proofOnTable(
  ctx: SolveContext,
  u: Unknown,
  { also, nest, inside }: How,
  data: SearchData,
): ProofDirection | undefined {
  const not = (reason: ProofReason): ProofDirection => ({ shown: false, reason });
  // What a block's relation reads of its parent can be another value the solve finds: nothing here
  // shows that those have one root, so nothing is proved below the top.
  if (u.path !== '' || (nest && nest.path !== '')) return not({ kind: 'block' });
  // A search of the sheet's own range shows nothing about the values outside it.
  if (data.stage !== 'physical') return undefined;
  if (also.length && !nest)
    return not({ kind: 'group', members: [u.p.name, ...also.map((o) => o.p.name)] });
  if (nest && nest.range.from !== 'wiring') return not({ kind: 'inner-range', name: nest.p.name });
  if (inside) return not({ kind: 'block-search', name: [...namesIn(inside.steps)][0] });
  const currentSource = heldBySource(ctx, u, data.relation.law);
  const bySource = currentSource ? { currentSource } : {};
  if (ctx.run.options.cornerCheck) return not(freeNodeOf(ctx, u) ?? { kind: 'circuit' });
  const { why, parts } = partsIn(ctx, u, nest, true);
  if (why) return not(why);
  // How far the inner node of a pair has to go beyond a source is not read, so nothing compares it with the
  // error of the tables.
  if (nest && freeNodeOf(ctx, nest, false)) return not({ kind: 'circuit' });
  const open = parts.filter((p) => p.roots !== 0);
  if (open.length) return not(reasonOf(open));
  const turned = turnedIn(ctx, parts);
  if (turned) return not(turned);
  const [way, ...others] = new Set(parts.map((p) => p.way));
  const outside = parts.flatMap(({ at, outside: device, conducts }) =>
    device === undefined ? [] : [{ device, at, ...(conducts ? { conducts } : {}) }],
  );
  const inner = parts.find((p) => p.innerOutside !== undefined)?.innerOutside;
  const past = new Map(parts.flatMap(({ past: p }) => (p ? [[p.device, p] as const] : [])));
  return aboutFull(ctx, {
    shown: true,
    ...(way && !others.length ? { way: way > 0 ? 'rising' : 'falling' } : {}),
    ...(outside.length ? { outside } : {}),
    ...(past.size ? { past: [...past.values()] } : {}),
    ...(nest
      ? { nested: { inner: nest.p.name, ...(inner === undefined ? {} : { outside: inner }) } }
      : {}),
    ...bySource,
  });
}

/** What the error of the tables says of the proof of the search of `u`: at the end of the range where the relation
 *  is closest to zero, and at a point between the ends where it is closer still (closestBetween). */
function marginOf(
  ctx: SolveContext,
  u: Unknown,
  nest: Unknown | undefined,
  { outside = [] }: Extract<ProofDirection, { shown: true }>,
  relation: RelationData,
): ReturnType<typeof withinTableError> {
  const ends = ctx.searchedEnds.get(u.id) as SearchedEnds;
  const { lo, hi } = ends;
  const [closest, other] =
    Math.abs(lo.g as number) <= Math.abs(hi.g as number) ? [lo, hi] : [hi, lo];
  // A part of the proof can be that a transistor is outside its region, which the relation need not read.
  const regions = outside.map(({ device }) => device && device + PATH_SEP);
  const of = { u, nest, relation, regions };
  const margin = marginAt(ctx, of, closest, other);
  const between = closestBetween(ctx, u, nest, relation, ends);
  const inside = between && marginAt(ctx, of, between, other, between.x);
  if (!inside || (margin.open && !inside.open)) return margin;
  ends.between = between;
  return inside;
}

/** The same at one point `at` of a search, on the way to the `other` one. With `between`, no proof is repeated
 *  (missOnShifted). */
function marginAt(
  ctx: SolveContext,
  { u, nest, relation, regions = [] }: ReadAt,
  at: Probe,
  other: Probe,
  between?: number,
): ReturnType<typeof withinTableError> {
  // The miss of a ratio is taken on its logarithm. A ratio of two currents can be a million, and still be off
  // by a small part of itself alone. A ratio that is not positive has no logarithm. One of its sides is then off by
  // all of itself.
  const onLog = isRatio(relation) && (at.g as number) > -1;
  const read = (g: number): number => (onLog ? Math.log1p(Math.max(g, -1)) : g);
  const margin = withinTableError(
    read(at.g as number),
    devicesBehind(ctx.run.circuit, [`p:${u.id}`], at.pass, other.pass),
    (shift, onlyMiss) => {
      const where = { closest: at.x, other: other.x, between, regions };
      const g = missOnShifted(ctx, u, nest, shift, where, onlyMiss);
      return typeof g === 'number' ? read(g) : g;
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
  readonly nest?: Unknown | undefined;
  readonly relation: RelationData;
  /** The transistors that the proof shows to be outside their region. */
  readonly regions?: readonly string[];
}

/** The point between the ends of the range of `u` where its relation is closest to zero, of those at which the
 *  proof divided the range (Part.inside), if an end is not closer. A relation that only rises or only falls is
 *  closest at an end, and a part where a transistor is outside its region says nothing about the relation. */
function closestBetween(
  ctx: SolveContext,
  u: Unknown,
  nest: Unknown | undefined,
  relation: RelationData,
  { lo, hi }: SearchedEnds,
): Probe | undefined {
  const { parts } = partsIn(ctx, u, nest, true);
  if (parts[0].way && parts.every(({ way }) => way === parts[0].way)) return undefined;
  const { probe } = searcher(ctx, u, { also: [], ...(nest ? { nest } : {}) });
  const missOf = (g = Infinity): number =>
    Math.abs(isRatio(relation) ? Math.log1p(Math.max(g, -1)) : g);
  let best: Probe | undefined;
  let least = Math.min(missOf(lo.g), missOf(hi.g));
  for (const { at, inside = [], outside } of parts) {
    if (outside !== undefined) continue;
    for (const x of [...at, ...inside]) {
      const p = probe(x);
      if (missOf(p?.g) >= least) continue;
      best = p;
      least = missOf(p?.g);
    }
  }
  return best;
}

/**
 * How far the relation of `u` is from zero at the end of its range where the search came closest to it, in
 * the same proof with one table shifted. It is 'unproved' where the shifted table does not prove it, and
 * undefined where the relation has no number there. What the search rests on is found first, because it
 * moves with the table too. The proof makes the relation go one way or keep its sign from there on, so the
 * other end is not looked for: a point on the way to it stands for it. With `onlyMiss`, the proof is not
 * repeated. With `between`, the relation is read at that point and nothing is repeated, because the proof is
 * about the whole range.
 */
function missOnShifted(
  { run }: SolveContext,
  { id }: Unknown,
  nest: Unknown | undefined,
  shift: TableShift,
  {
    closest,
    other,
    between,
    regions,
  }: { closest: number; other: number; between?: number; regions: readonly string[] },
  onlyMiss = false,
): number | 'unproved' | undefined {
  const circuit = onShiftedTable(run.circuit, shift);
  const gates = onlyBehind(circuit, run.gates, [`p:${id}`], regions);
  const { ctx, steps } = openSolve({ ...run, circuit, gates, repeats: run });
  const refused = ctx.failed.length;
  const at = steps.findIndex(({ names }) => names.includes(id));
  if (at > 0) runSteps(ctx, steps.slice(0, at));
  if (ctx.failed.length > refused) return undefined;
  const open = ctx.unknowns.get(id);
  const inner = nest && ctx.unknowns.get(nest.id);
  // A transistor that the shift puts beyond its table leaves nothing to search.
  if (!open || (nest && !inner)) return undefined;
  // A range on the sheet picks a root, and says nothing about the values outside it.
  const [lowest, highest] = open.range.range;
  const u = { ...open, lo: lowest, hi: highest };
  const how: How = { also: [], ...(inner ? { nest: inner } : {}) };
  const s = searcher(ctx, u, how);
  if (between !== undefined) return s.probe(between)?.g;
  const bound = s.probe(closest < other ? u.lo : u.hi);
  if (onlyMiss && bound?.g !== undefined) return bound.g;
  let within = s.probe((closest + other) / 2);
  // Where little of the range gives a number, the shift can take the middle out of that part.
  if (within?.g === undefined) within = s.probe(other);
  if (!bound || within?.g === undefined) return undefined;
  let end: Probe | undefined = bound;
  if (bound.g === undefined) {
    end = besideEdge(s, { at: within, bad: bound });
    // Two searches of the same end stop within their tolerance of it, and not at the same value. Where the
    // V_DS of a transistor is 0 at that end, its width grows without limit, and the relation can move by
    // much more than its tolerance. So both are read at the value of the first.
    const same = end && Math.abs(end.x - closest) <= 2 * s.tol(closest) && s.probe(closest);
    if (same && same.g !== undefined) end = same;
  }
  if (end?.g === undefined || onlyMiss) return end?.g;
  if (end.g > 0 !== within.g > 0) return 'unproved';
  const [lo, hi] = closest < other ? [end, within] : [within, end];
  ctx.searchedEnds.set(id, { u, lo, hi, alone: !nest });
  return proofOnTable(ctx, u, how, s.data())?.shown ? end.g : 'unproved';
}

/**
 * Why an input can still have a voltage inside its limit, where its voltage was found outside. No `open` where the
 * search of the limit shows that it cannot, with the error of the tables too. An input that was not searched follows from
 * other values, so it has another voltage only where one of those has another solution.
 */
function openInLimit(
  ctx: SolveContext,
  steps: readonly SearchStep[],
  id: string,
  wire: string,
): InLimit {
  const inside = ctx.insideLimit.get(id);
  if (inside) {
    const cause = withOthersTried(ctx, steps, inside);
    if (cause.kind === 'no-solution') return { searched: cause.data.range.wiring?.range };
    if (isWithinTableError(cause)) return { open: cause };
  } else if (areTried(ctx, steps, searchedBehind(ctx.run.circuit.graph, [nodeId(wire)]))) return {};
  const untried = { names: [id] };
  return { open: severalValues([id], { points: 1, untried, hasNumbers: true })[0].cause };
}

/** The same answer of a search inside a limit, where only the other solutions of an earlier value left it open. If the
 *  sheet is calculated at each of them too, the proof holds at the one that was found. */
function withOthersTried(
  ctx: SolveContext,
  steps: readonly SearchStep[],
  { cause, ends }: InsideLimit,
): Cause {
  if (cause.kind !== 'no-crossing' || !ends?.alone) return cause;
  const { direction, endsRead } = cause.data;
  const isOpen = direction?.shown === false && direction.reason.kind === 'earlier';
  if (!isOpen || !areTried(ctx, steps, readBefore(ctx, ends.u.id))) return cause;
  const on = {
    ...ctx,
    run: { ...ctx.run, areOthersTried: true as const },
    searchedEnds: new Map(ctx.searchedEnds).set(ends.u.id, ends),
    parts: new Map(),
  };
  const proof = proofOfSearch(on, ends.u, { also: [] }, cause.data);
  return noSolutionCause(cause.data, endsRead, proof);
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
  if (searched.some((name) => !rootOf(ctx, name))) return undefined;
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
      if (searched.some((name) => !rootOf(on, name))) return 'unproved';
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

/**
 * The last point before a relation stops giving a number between a point where it does and one where it
 * does not, within the tolerance of the search. Most often a voltage of a transistor passes the end of its
 * table there. It moves in proportion to the searched voltage, so a straight line says where. The halving
 * of a search (Searcher.inward) goes on where the line is wrong.
 */
function besideEdge(s: Searcher, { at, bad }: Inward): Probe | undefined {
  /** Reads the relation beside `x`, on the side of `at` or on the other one. */
  const read = (x: number, side: 'at' | 'bad'): boolean => {
    const half = (Math.sign(at.x - bad.x) * s.tol(x)) / 2;
    const p = s.probe(side === 'at' ? x + half : x - half);
    if (p?.g === undefined) bad = p ?? bad;
    else at = p;
    return p?.g !== undefined;
  };
  // At the end of the range itself, V_DS can be 0, where a table has no gm/ID.
  if (read(bad.x, 'at')) return at;
  const out = outsideOf(bad.stopped());
  const path = `${out?.device}${PATH_SEP}`;
  const from = out && coordinateOf(at.pass, path, out.quantity.toLowerCase());
  if (out && from !== undefined) {
    const held = out.asked < out.held[0] ? out.held[0] : out.held[1];
    const x = at.x + ((bad.x - at.x) * (held - from)) / (out.asked - from);
    if (read(x, 'at')) read(x, 'bad');
  }
  return s.inward({ at, bad })?.[0].at;
}

/** The current source that alone keeps a searched node within its range, where the relation of the search is
 *  closest to zero at that end. Past the other end, the relation is further from zero. If the relation is the
 *  V_GS of a transistor, that one needs too much, and its line states what sets it. */
function heldBySource(ctx: SolveContext, u: Unknown, law?: Law): SourceRead | undefined {
  const free = freeNodeOf(ctx, u, false);
  if (free?.kind !== 'free-node' || free.source?.kind !== 'I' || freeNodeOf(ctx, u))
    return undefined;
  const { lo, hi } = ctx.searchedEnds.get(u.id) ?? {};
  const [low, high] = [lo, hi].map((end) => Math.abs(end?.g ?? Infinity));
  if ((low <= high ? 'below' : 'above') !== free.side) return undefined;
  const part = law?.kind === 'gate' ? law.part : undefined;
  const takes = part ? vgsBy(part, ctx.run.circuit.tree.levels.get(`${part}${PATH_SEP}`)) : [];
  return { name: free.source.name, ...(takes.length ? { takes } : {}) };
}

/** That a root can be in a part that is left out only because a transistor conducts against its drawing there. */
function turnedIn(ctx: SolveContext, parts: readonly Part[]): ProofReason | undefined {
  const device = parts.find((p) => p.turned !== undefined)?.turned;
  return device === undefined
    ? undefined
    : { kind: 'turned', ...turnedAt(ctx.run.circuit.tree, device) };
}

/** Why a root can be in one of the parts `open`: the reason of the first one. Where a transistor needs more
 *  than its table holds, that is what it needs over all of these parts. */
function reasonOf(open: readonly Part[]): ProofReason {
  const [{ at, why }] = open;
  if (why?.kind !== 'table-reach') return why ?? { kind: 'root', at };
  const asked = open.flatMap(({ why: w }) =>
    w?.kind === 'table-reach' && w.device === why.device && w.axis === why.axis ? w.asked : [],
  );
  return { ...why, asked: rangeOf(asked) };
}

/** What is shown of the roots of the search of `u`, read once for each search and once for its proof. With
 *  `nest`, the inner value of a pair, `u` is the outer one. Its relation waits on the inner value, so only a
 *  transistor outside its region shows that a part holds no root. In a proof, the parts follow the inner value
 *  over its range as `u` moves, and the first one that shows nothing stands for all. */
function partsIn(ctx: SolveContext, u: Unknown, nest?: Unknown, isProof = false): PartsRead {
  const known = ctx.parts.get(u.id);
  if (known?.isProof === isProof) return known;
  const read = readParts(ctx, u, nest, isProof);
  ctx.parts.set(u.id, read);
  return read;
}

/** Reads what is shown of the roots of the search of `u` over the range that the wiring allows (partsIn). */
function readParts(
  ctx: SolveContext,
  u: Unknown,
  nest: Unknown | undefined,
  isProof: boolean,
): PartsRead {
  const before = knownBefore(ctx, u, nest);
  const inner = isProof ? nest?.range.range : undefined;
  const asked: PartsAsked = {
    pass: anyPass(ctx),
    of: u.id,
    known: before.known,
    directionOf: directionOfIn(ctx),
    ...(nest && inner ? { inner: { of: nest.id, within: inner } } : {}),
  };
  // Nothing in the circuit keeps an input in its limit. The proof is about the limit alone (isInLimit).
  const free = u.range.wiring?.limit ? undefined : freeNodeOf(ctx, u);
  const why = free ?? (nest && freeNodeOf(ctx, nest)) ?? before.why;
  const parts = rootParts(asked, u.range.range, inner ? 'one' : isProof ? 'proof' : 'search');
  return { known: before.known, parts, isProof, ...(why ? { why } : {}) };
}

/** The node that lets the voltage `u` pass an end of the range that its wiring gives, if there is one: the
 *  circuit does not keep it below, or above, every voltage that is known (freeNodes). That is the same on
 *  a shifted table, where most of the circuit is left out. */
function freeNodeOf(
  ctx: SolveContext,
  { p, range: { wires = [], wiring } }: Unknown,
  sourcesHold = true,
): Extract<ProofReason, { kind: 'free-node' | 'turned' }> | undefined {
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

/**
 * Where each value that a relation reads can be, of those that were searched before it. A search lands
 * within its tolerance of the root, and the root itself moves with the values before it. So each one is
 * a range that holds the root for every value that those can have. That needs a relation with one root
 * in its whole physical range. Without it, the value is taken where the search landed, and nothing is
 * proved with it.
 */
function knownBefore(
  ctx: SolveContext,
  u: Unknown,
  nest?: Unknown,
): Pick<PartsRead, 'known' | 'why'> {
  const known = new Map<string, Span>();
  let why: ProofReason | undefined;
  const { graph } = ctx.run.circuit;
  const read = new Set([u, ...(nest ? [nest] : [])].flatMap((x) => solvedReadBy(graph, x.id)));
  for (const name of read) {
    if (name === u.id || name === nest?.id) continue;
    const root = rootOf(ctx, name);
    if (!root && !ctx.run.areOthersTried) why ??= { kind: 'earlier', name };
    known.set(name, { value: root ?? [ctx.at[name], ctx.at[name]], slope: [0, 0] });
  }
  return { known, ...(why ? { why } : {}) };
}

/** The range that holds the only root of the search of `name` at the design point (knownBefore). */
function rootOf(ctx: SolveContext, name: string): Range | undefined {
  const only = ctx.fromSizes.get(name);
  if (only) return only;
  const counted = countedParts(ctx, name);
  if (!counted || counted.why) return undefined;
  const { parts, known } = counted;
  const [one, more] = parts.filter((p) => p.roots === 1);
  if (!one || more) return undefined;
  const x = ctx.at[name];
  const around = ctx.brackets.get(name) ?? [x, x];
  return rangeOfRoot({ pass: anyPass(ctx), of: name, known }, around, one.at);
}

/** What is shown of the search of `name` by itself, where every part of its range says how many roots it holds. */
function countedParts(ctx: SolveContext, name: string): PartsRead | undefined {
  const rec = ctx.searchedEnds.get(name);
  // One root in a range that the sheet states says nothing about a root outside it.
  if (!rec?.alone || rec.u.range.from !== 'wiring') return undefined;
  const read = partsIn(ctx, rec.u);
  const { parts } = read;
  if (turnedIn(ctx, parts) || parts.some((p) => p.roots === undefined)) return undefined;
  // An input can have another value beyond its limit.
  return rec.u.range.wiring?.limit && freeNodeOf(ctx, rec.u) ? undefined : read;
}

/** Whether every solution of each of the values `names` that a design can have is tried. A value has one alone, or the
 *  sheet is calculated at each of the others too (otherParts). */
function areTried(
  ctx: SolveContext,
  steps: readonly SearchStep[],
  names: readonly string[],
): boolean {
  const several = names.filter((name) => !rootOf(ctx, name));
  if (!several.length) return true;
  const others = otherParts(ctx, steps);
  return several.every((name) => {
    const { why, parts } = acceptedParts(ctx, name) ?? {};
    const tried = 1 + others.filter(([of]) => of === name).length;
    return (
      parts !== undefined &&
      parts.filter((p) => p.roots === 1).length <= tried &&
      (!why || (why.kind === 'earlier' && areTried(ctx, steps, readBefore(ctx, name))))
    );
  });
}

/** The parts of the search of `name` by itself that hold values that the designer accepts for it. A solution outside its
 *  typed range, or outside the limit of an input, misses that in any case. */
function acceptedParts(ctx: SolveContext, name: string): PartsRead | undefined {
  const { u, alone } = ctx.searchedEnds.get(name) ?? {};
  const { range, author, wiring } = u?.range ?? {};
  const accepted = author ?? (wiring?.limit && range);
  if (!u || !accepted) return countedParts(ctx, name);
  const read = partsIn(ctx, u);
  const parts = read.parts.filter(({ at }) => at[0] <= accepted[1] && at[1] >= accepted[0]);
  const isRead = alone && !turnedIn(ctx, parts) && parts.every((p) => p.roots !== undefined);
  return isRead && accepted.every((end) => isApart(ctx, u, end)) ? { ...read, parts } : undefined;
}

/** Whether the error of the tables takes no solution of the search of `u` across the voltage or the size `x`. */
function isApart(ctx: SolveContext, u: Unknown, x: number): boolean {
  const s = searcher(ctx, u, { also: [] });
  const at = s.probe(x);
  return !!at?.g && !marginAt(ctx, { u, relation: s.data().relation }, at, at, x).open;
}

/** The other searched values that the search of `name` reads. */
const readBefore = (ctx: SolveContext, name: string): string[] =>
  solvedReadBy(ctx.run.circuit.graph, name).filter((other) => other !== name);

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
function searchStaged(ctx: SolveContext, given: Unknown, how: How): Found {
  const u = ctx.isBeyondTyped && hasMore(given) ? beyondTyped(given) : given;
  ctx.parts.delete(u.id);
  const part = ctx.run.options.parts?.get(u.id);
  if (part) return search(ctx, { ...u, lo: part[0], hi: part[1] }, how);
  const near =
    ctx.run.options.near?.[u.id] ?? (u.range.from === 'wiring' ? undefined : u.p.inDesign);
  if (near !== undefined) {
    const first = searchAround(ctx, u, near, how);
    if (first?.ok || (first && outOfBudget(first.failure))) return first;
  }
  if (u.range.from !== 'wiring') return searchTyped(ctx, u, how);
  const { author, range } = u.range;
  let first: Found | undefined;
  if (author) {
    first = search(ctx, u, how);
    const [wlo, whi] = u.beyond ?? range;
    if (first.ok ? first.x >= wlo && first.x <= whi : outOfBudget(first.failure)) return first;
  }
  // Where the author's range is the whole one, as the limit of an input is, its search is not repeated.
  const isWhole = u.lo === range[0] && u.hi === range[1];
  return searchPhysical(ctx, u, range, how, isWhole ? first : undefined);
}

/** Whether a search can go on beyond the range that it runs over first: the table holds more values, or nothing in the
 *  circuit stops an input at the end of that range. */
const hasMore = ({ range: { range, from }, beyond, lo, hi }: Unknown): boolean =>
  !!beyond || (from === 'table' && (range[0] < lo || range[1] > hi));

/** The same search over all of these values. */
function beyondTyped(u: Unknown): Unknown {
  const { range: first, beyond = first.range, lo, hi } = u;
  const wiring = first.wiring && { ...first.wiring, range: beyond, limit: undefined };
  const range = { ...first, range: beyond, ...(wiring ? { wiring } : {}) };
  if (first.from === 'wiring' && first.author) return { ...u, range, lo, hi };
  return { ...u, range, lo: beyond[0], hi: beyond[1] };
}

/** The search of the stretch around a value `x` of almost the same sheet. Nothing where its two ends show
 *  no root. Another search follows then, so nobody reads the reason, which takes several reports of the
 *  circuit to write. */
function searchAround(ctx: SolveContext, u: Unknown, x: number, how: How): Found | undefined {
  const [lo, hi] = aroundOf(u, x);
  const s = searcher(ctx, { ...u, lo, hi }, how);
  const [p, q] = [s.probe(lo), s.probe(hi)];
  if (!p || !q) return s.exhausted();
  const gives = [p, q].filter(({ g }) => g !== undefined);
  const canHold = gives.length === 2 ? q.g === 0 || crosses(p, q) : gives.length === 1;
  return canHold ? search(ctx, s.u, how, s) : undefined;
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
function searchTyped(ctx: SolveContext, u: Unknown, how: How): Found {
  const whole = search(ctx, u, how);
  if (whole.ok || outOfBudget(whole.failure) || isFlat(whole.cause)) return whole;
  if (how.also.length || how.nest || how.inside || ctx.isTrial || ctx.run.options.cornerCheck)
    return whole;
  const s = searcher(ctx, u, how);
  const points = equalPoints(s, u);
  if (!points) return s.exhausted();
  for (const [lo, hi] of crossedParts(points)) {
    const next = search(ctx, { ...u, lo, hi }, how);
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

/**
 * Search one unknown over the whole range that the wiring allows. Where a relation has several roots
 * there, the one that is meant has each transistor in the region that its line states. So a search that
 * finds nothing, or a root with a transistor outside its region, looks again in the parts of the range
 * (rootParts): first where no transistor is shown to be outside its region, and then elsewhere, from the
 * low end up. This is for the design point, and not for a member of a group, which is searched again with
 * other values beside it. `first` is what a search of this whole range found already.
 */
function searchPhysical(
  ctx: SolveContext,
  u: Unknown,
  range: Range,
  how: How,
  first?: Found,
): Found {
  const over = ([lo, hi]: Range): Found => search(ctx, { ...u, lo, hi }, how);
  const whole = first ?? over(range);
  const { also, nest, inside } = how;
  if (ctx.run.options.cornerCheck || inside || (also.length && !nest)) return whole;
  if (whole.ok ? inRegions(ctx, u, nest, whole) : outOfBudget(whole.failure)) return whole;
  const { parts } = partsIn(ctx, u, nest);
  let found = whole;
  // Nothing more is in a part whose one root is the one that was found, or beyond a table.
  const isRead = ({ at, roots, why }: Part): boolean =>
    isBeyondTable(why) || (roots === 1 && whole.ok && whole.x >= at[0] && whole.x <= at[1]);
  for (const at of runsOf(parts, (p) => p.outside === undefined && !isRead(p))) {
    const next = over(at);
    if (next.ok && inRegions(ctx, u, nest, next)) return next;
    if (next.ok && !(found.ok && found.x <= next.x)) found = next;
  }
  for (const at of runsOf(parts, ({ outside }) => outside !== undefined)) {
    if (found.ok && found.x <= at[1]) break;
    const next = over(at);
    if (next.ok) return next;
  }
  if (found.ok || nest) return found;
  // Two roots in one such stretch leave no sign change between its ends. The parts of a proof hold one each.
  for (const { at, roots } of partsIn(ctx, u, nest, true).parts) {
    if (roots !== 1) continue;
    const next = over(at);
    if (next.ok) return next;
  }
  return found;
}

/** The stretches of the parts that `isAsked` holds for and that can hold a root of the relation: each part
 *  that holds one, and each run of parts where that is not shown. */
function runsOf(parts: readonly Part[], isAsked: (part: Part) => boolean): Range[] {
  const out: { at: Range; roots?: 0 | 1 }[] = [];
  for (const part of parts) {
    const { at, outside } = part;
    // A transistor outside its region says nothing about the relation itself.
    const roots = outside === undefined ? part.roots : undefined;
    const before = out.at(-1);
    if (!isAsked(part) || roots === 0) continue;
    if (roots === undefined && before && !before.roots && before.at[1] === at[0])
      out[out.length - 1] = { at: [before.at[0], at[1]] };
    else out.push({ at, roots });
  }
  return out.map(({ at }) => at);
}

/** How far from the voltage that it has on almost the same tables a node is searched first [V]. */
const NEAR = 0.02;

/** Whether each transistor is in its region where a search landed, of those that wait on no value that
 *  is still to be found. */
const inRegions = (...where: Parameters<typeof outsideOfRegion>): boolean =>
  outsideOfRegion(...where) === undefined;

/** The first of those transistors that is outside its region, by its path. */
function outsideOfRegion(
  ctx: SolveContext,
  u: Unknown,
  nest: Unknown | undefined,
  { x, inner, pass }: Landed & { readonly pass: Pass },
): string | undefined {
  const before = [...ctx.searchedEnds.keys(), ...ctx.fromSizes.keys()];
  const found = new Map(before.map((id) => [id, ctx.at[id]]));
  for (const id of ctx.unfound.keys()) found.delete(id);
  found.set(u.id, x);
  if (nest && inner) found.set(nest.id, inner.x);
  return outsideAt(pass, found);
}

/** Whether a transistor at or below the sheet at `path` was read beyond its table, or on an axis that
 *  its table does not sweep. */
const offTable = (pass: Pass, path = ''): boolean =>
  [...pass.sized].some(
    ([at, { report }]) =>
      at.startsWith(path) && !!(report.outside?.length || report.unswept?.length),
  );

/** How one search is taken beside the other values of its set. */
interface How {
  /** The other members of the set, held at their current values: a message says where they stood. */
  readonly also: readonly Unknown[];
  /** The inner member of a pair, found at each trial of this one (see nestedPair). */
  readonly nest?: Unknown;
  /** What is found again at each trial (SearchStep.inside). */
  readonly inside?: SearchInside;
}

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
  const place = { tree: pass.of.circuit.tree, path: u.path };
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

/** The first read beyond a table among what stopped a relation, with the transistor by its path. */
const outsideOf = (stopped: readonly Stopped[]): OutsideTable | undefined => {
  for (const { ref, cause } of stopped)
    if (cause.kind === 'outside-table') {
      const { quantity, asked, held, isExchanged } = cause.data;
      return {
        ...{ device: pathOfItem(ref), quantity, asked, held },
        ...(isExchanged ? { isExchanged } : {}),
      };
    }
  return undefined;
};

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
  ...(p.inner ? { inner: p.inner } : {}),
  ...(p.inside ? { inside: p.inside } : {}),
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
      /** The solve as what was found again at the answer left it (SearchStep.inside). */
      readonly inside?: SolveContext;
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
 * `how.also` are the other members of a set searched together; a message says where they stood,
 * because an answer about this unknown is an answer at those values.
 */
export function search(ctx: SolveContext, u: Unknown, how: How, s = searcher(ctx, u, how)): Found {
  const found = searchWith(ctx, s, how);
  if (found.ok) {
    if (found.bracket || s.isMet(found.pass)) return found;
    // The root that the end stands for can lie between a point that was stepped in to and the edge of what evaluates.
    // The range can hold another root, so the search looks beside this end first.
    const read = ctx.searchedEnds.get(u.id) as SearchedEnds;
    const beside = found.x === read.lo.x ? { ...u, hi: found.x } : { ...u, lo: found.x };
    if (beside.lo < beside.hi) {
      const near = searchWith(ctx, searcher(ctx, beside, how, { edge: FINEST }), how);
      ctx.searchedEnds.set(u.id, read);
      if (near.ok || outOfBudget(near.failure)) return near;
    }
    // Or it lies past the end of the range.
    return searchWith(ctx, searcher(ctx, u, how, { edge: FINEST }), how);
  }
  if (!s.stoppedShort() || outOfBudget(found.failure)) return found;
  return searchWith(ctx, searcher(ctx, u, how, { toEdge: true }), how);
}

/** One run of a search (see search), with the halvings inward that `s` takes. */
function searchWith(ctx: SolveContext, s: Searcher, { also, nest }: How): Found {
  const { u, tol } = s;

  if (isOneValue(u)) {
    const only = s.probe(u.lo);
    if (!only) return s.exhausted();
    // Where the inner search of a pair found nothing, the calculation is its last trial and tells nothing.
    const isFound = !nest || only.inner !== undefined;
    if (only.g === 0 || (isFound && isWithoutCurrent(only.pass, u)))
      return landedOn(only, 0, [u.lo, u.lo]);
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
  ctx.searchedEnds.set(u.id, { u, lo, hi, alone: !also.length && !nest });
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
    const proof = proofOf(ctx, u, { also, nest }, data);
    const { held } = (data.stage === 'physical' && ctx.noneFromSizes.get(u.id)) || {};
    const { between } = ctx.searchedEnds.get(u.id) as SearchedEnds;
    return s.fail(
      noSolutionCause(
        {
          ...data,
          ...(held?.length ? { held } : {}),
          ends: stretch(),
          ...(between ? { between: [s.endOf(between)] } : {}),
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
  /** The first item that failed at the point, where no read beyond a table explains it. */
  failed?: Stopped;
}

function searcher(
  ctx: SolveContext,
  u: Unknown,
  { also, nest, inside }: How,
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
    return { ok: false, u, pass: at?.pass ?? last, on: at?.inside ?? ctx, ...failOn(cause) };
  };
  const data = (): SearchData => ({
    ...searchDataOf(ctx, u, also),
    ...(nest ? { nested: { inner: pairNames(u, nest).inner } } : {}),
  });
  /** The relation as `pass` reads it, with the unknown at `x`. */
  const read = (x: number, pass: Pass, found: Pick<Probe, 'inner' | 'inside'>): Probe => {
    const { lhs, rhs } = relationSides(pass, u);
    let known: readonly Stopped[] | undefined;
    return {
      x,
      pass,
      ...found,
      stopped: () => (known ??= stoppedAt(pass, found.inside ?? ctx, u)),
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
    const at = { ...ctx.at, [u.id]: x };
    if (nest) return nestedProbe(nest, x, at);
    const within = inside && runInside({ ...ctx, at }, inside);
    last = within?.pass ?? evaluate(ctx, at);
    const p = read(x, last, within ? { inside: within.ctx } : {});
    // A relation that did not evaluate because the budget ran out inside this probe — a search
    // inside it stopping short — says nothing about this point: the search is out of budget, and
    // says so in the budget's words rather than as anything about the relation.
    return p.g === undefined && ctx.budget.left <= 0 ? undefined : p;
  };
  /** A probe of the outer search of a pair: the inner member searched for with this one at `x`,
   *  and this relation read where it landed. Where the inner search finds nothing, this relation
   *  gives no number at `x`, and the probe carries the inner search's failure as the reason. */
  function nestedProbe(inner: Unknown, x: number, at: Record<string, number>): Probe | undefined {
    const found = searchStaged({ ...ctx, at }, inner, { also: [u], inside });
    last = found.pass;
    if (found.ok) return read(x, found.pass, { inner: found });
    if (outOfBudget(found.failure) || ctx.budget.left <= 0) return undefined;
    // The calculation is the inner search's last trial, so an item that failed there says nothing
    // about this relation, except where it is why the inner relation gave no number.
    const path = pairNames(u, inner).inner.split(PATH_SEP);
    const name = path.pop() as string;
    return {
      x,
      pass: found.pass,
      stopped: () =>
        found.cause.kind === 'cannot-evaluate'
          ? stoppedAt(found.pass, found.on, inner)
          : [{ ref: { kind: 'search', path, name }, cause: found.cause }],
    };
  }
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
              ? { steppedOutside: step.outside, steppedBy: transistorRef(step.outside.device) }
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
  let badLo: Probe | undefined;
  let badHi: Probe | undefined;
  /** Why an end was stepped in: the words of the point that failed, and the read beyond a table
   *  there, where there was one. */
  const stepOf = (bad: Probe): Step => {
    const stopped = bad.stopped();
    const reason = whyNot(bad.pass, u, stopped);
    const outside = outsideOf(stopped);
    if (outside) return { reason, outside };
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
    (read ??= [s.endOf(lo, badLo && stepOf(badLo)), s.endOf(hi, badHi && stepOf(badHi))]);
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

/** Whether an unknown's relation holds to the tolerance (Searcher.isMet). */
const isMetAt = ({ settings }: Pick<SolveContext, 'settings'>, u: Unknown, pass: Pass): boolean =>
  isWithoutCurrent(pass, u) || agreesAt(pass, u, settings.solveTolRel);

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

/** A param where its search landed: its value and its slope, and those of every param found with it
 *  at each trial, where they landed at the last one. */
function land(ctx: SolveContext, u: Unknown, { x, slope, inside }: Landed): void {
  if (inside) {
    Object.assign(ctx.at, inside.at);
    Object.assign(ctx.slope, inside.slope);
  }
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
function settle(ctx: SolveContext, set: readonly Unknown[], inside?: SearchInside): Outcome {
  const { solveSweeps, solveTolRel } = ctx.settings;
  const { doc } = set[0];
  let pass: Pass | undefined;
  /** What was found again at the last landing (SearchStep.inside). */
  let kept: SolveContext | undefined;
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
    const declared = declaredOn(doc);
    return {
      ok: false,
      u: lost ?? set[worst],
      ...at,
      ...failOn({
        kind: 'did-not-settle',
        data: {
          members: set.map((o) => searchDataOf(ctx, o, [])),
          simplifications: separatedBy(
            doc,
            set.map((o) => o.p.name),
          ),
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
      const found = searchStaged(ctx, u, { also: set.filter((o) => o !== u), inside });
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
        const by = separatedBy(
          doc,
          set.map((o) => o.p.name),
        );
        const declared = declaredOn(doc);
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
      kept = found.inside;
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
        ...(kept ? { inside: kept } : {}),
      };
  }
  return unsettled(near + solveSweeps, moves, { pass: pass as Pass, on: kept ?? ctx });
}

/**
 * Which member of a pair is searched outside, and which inside at each of its trial values. Of two in
 * different sheets, the one in the sheet nearest the top goes outside, so that the block below it is
 * found again for each of its values. A designer selects the voltage of one node and calculates what
 * follows from it, so in one sheet a member that is a node voltage goes outside, then a member in
 * volts. Between two of a kind, the first in the search order goes outside.
 */
function pairRoles(set: readonly Unknown[]): { outer: Unknown; inner: Unknown } {
  const depth = (u: Unknown): number => u.id.split(PATH_SEP).length;
  const kind = (u: Unknown): number => (u.range.wires?.length ? 0 : u.p.unit === 'V' ? 1 : 2);
  const [first, second] = set;
  const isSwapped = (depth(second) - depth(first) || kind(second) - kind(first)) < 0;
  const [outer, inner] = isSwapped ? [second, first] : [first, second];
  return { outer, inner };
}

/**
 * Find a pair of solved params that read each other by a search inside a search. The outer member
 * (pairRoles) is found by the bracketed search of one unknown (searchStaged). At each of its trial
 * values, the inner member is found by its own bracketed search, and the outer relation is read
 * where the inner one landed. A sign change of the outer relation across its range, with the inner
 * member found at both ends, shows that a root exists. Where the inner search finds nothing at a
 * trial value, the outer relation gives no number there, and the failure names that value and the
 * inner search's cause. It is never read as no solution. The same sign at both ends proves that no
 * solution exists only as proofOf allows.
 *
 * The inner relation can have a root only across part of the outer range, and the first probes can
 * all miss it. So where the first order finds nothing and proves nothing, the pair is searched once
 * more with the roles swapped. Where both orders fail, the first order's failure is reported,
 * unless the second proves that no solution exists. `ctx.pairs` records the roles of a pair that
 * was found.
 */
function nestedPair(ctx: SolveContext, set: readonly Unknown[], inside?: SearchInside): Outcome {
  const { outer, inner } = pairRoles(set);
  const first = nestedSearch(ctx, outer, inner, inside);
  if (first.ok || first.cause.kind === 'no-solution' || outOfBudget(first.failure)) return first;
  const second = nestedSearch(ctx, inner, outer, inside);
  if (second.ok || second.cause.kind === 'no-solution') return second;
  return { ...first, ...failOn(swapTried(first.cause)) };
}

/** A failed outer search of a pair, marked as one whose pair was also searched with the roles
 *  swapped, which found nothing either (SearchData.nested). */
function swapTried(c: Cause): Cause {
  const marked = (d: SearchData): SearchData =>
    d.nested ? { ...d, nested: { ...d.nested, swapped: true } } : d;
  switch (c.kind) {
    case 'no-solution':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'no-crossing':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'none-in-range':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'cannot-evaluate': {
      const u = c.data.unevaluable;
      return u ? { ...c, data: { ...c.data, unevaluable: { ...u, member: marked(u.member) } } } : c;
    }
    case 'limit':
      return { ...c, data: { ...c.data, members: c.data.members.map(marked) } };
    default:
      return c;
  }
}

/** One order of nestedPair: the outer member searched, the inner one at each of its probes. */
function nestedSearch(
  ctx: SolveContext,
  outer: Unknown,
  inner: Unknown,
  inside?: SearchInside,
): Outcome {
  const found = searchStaged(ctx, outer, { also: [], nest: inner, inside });
  if (!found.ok) return found;
  const at = found.inner as Landed;
  land(ctx, inner, at);
  land(ctx, outer, found);
  const names = pairNames(outer, inner);
  ctx.pairs.set(outer.id, names);
  ctx.pairs.set(inner.id, names);
  return { ok: true, pass: found.pass, ...(at.inside ? { inside: at.inside } : {}) };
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
 * of one is one search; a step of two is a search inside a search (nestedPair); a larger one is
 * settled by a fixed number of sweeps (settle).
 *
 * All params of a step are searched for in their typed ranges first. Where these hold no solution of the
 * step, each param of a table is searched for in all values of its table.
 *
 * A step that fails is not found, each of its params its own cause, and the search goes on. A later
 * one is then searched only where its relations read nothing that was not found, because what reads
 * such a value has nothing to steer by; otherwise it is not found either, as following from what it
 * reads. A step that holds a param not found is not found whole: its members read each other.
 */
function runSteps(ctx: SolveContext, steps: readonly SearchStep[]): Pass {
  let last: Pass | undefined;
  /** The params not found so far, by what each follows from. */
  const notFound = (names: readonly string[], causeOf: (id: string) => Origin): void => {
    for (const id of names) if (!ctx.unfound.has(id)) ctx.unfound.set(id, causeOf(id));
    last = undefined;
  };
  /** Finds one step, or says why it is not found; whether it was. */
  const run = ({ names, inside }: SearchStep): boolean => {
    if (ctx.unfound.size) {
      const waits = new Map(
        names.flatMap((id) => {
          const from = ctx.unfound.get(id) ?? waitsOn(ctx, id);
          return from ? [[id, from] as const] : [];
        }),
      );
      const [first] = waits.values();
      if (first) {
        notFound(names, (id) => waits.get(id) ?? first);
        return false;
      }
    }
    const members = names.map((id) => ctx.unknowns.get(id) as Unknown);
    const search = (): Outcome => {
      if (members.length === 2) return nestedPair(ctx, members, inside);
      if (members.length > 2) return settle(ctx, members, inside);
      const [u] = members;
      const found = searchStaged(ctx, u, { also: [], inside });
      if (found.ok) {
        land(ctx, u, found);
        ctx.brackets.set(u.id, found.bracket);
      }
      return found;
    };
    const start = { at: { ...ctx.at }, seeded: [...ctx.seeded] };
    let outcome = search();
    const all = [...names, ...(inside ? namesIn(inside.steps) : [])];
    // A search inside another one that left its typed range at one trial would hide a solution inside all of
    // these ranges, so no trial leaves one.
    const canLeave = !ctx.isTrial && all.some((id) => hasMore(ctx.unknowns.get(id) as Unknown));
    if (!outcome.ok && canLeave && !outOfBudget(outcome.failure)) {
      const first = { outcome, ends: new Map(ctx.searchedEnds), parts: new Map(ctx.parts) };
      Object.assign(ctx.at, start.at);
      for (const id of start.seeded) ctx.seeded.add(id);
      ctx.isBeyondTyped = true;
      ctx.again.clear();
      outcome = search();
      ctx.isBeyondTyped = false;
      ctx.again.clear();
      // Where an input has no solution in the whole table either, what the first search shows of its limit says more.
      const inputs = names.filter((id) => ctx.unknowns.get(id)?.beyond);
      const { cause } = first.outcome;
      if (outcome.ok)
        for (const id of inputs) ctx.insideLimit.set(id, { cause, ends: first.ends.get(id) });
      else if (inputs.length) {
        outcome = first.outcome;
        for (const [id, ends] of first.ends) ctx.searchedEnds.set(id, ends);
        for (const [id, parts] of first.parts) ctx.parts.set(id, parts);
      }
    }
    if (!outcome.ok) {
      const { failure, cause, pass, on, u } = outcome;
      const { path } = u;
      const failed = failedParams(failure);
      const from = new Report(pass, on).blockBehind(path, failed);
      ctx.failed.push({ path, failure, cause, ...(from !== undefined ? { from } : {}) });
      notFound(names, (id) => {
        const name = sheetOf(id) === path ? id.slice(path.length) : '';
        return { level: path, name: failed.includes(name) ? name : failed[0] };
      });
      return false;
    }
    if (members[0].path === '') ctx.sweeps = Math.max(ctx.sweeps, outcome.sweeps ?? 0);
    if (outcome.inside) {
      const { unfound, failed, pairs } = outcome.inside;
      for (const [id, cause] of unfound) ctx.unfound.set(id, cause);
      ctx.failed.push(...failed.slice(ctx.failed.length));
      for (const [id, pair] of pairs) ctx.pairs.set(id, pair);
    }
    last = outcome.pass;
    return true;
  };
  steps.forEach((step, i) => {
    const found = run(step);
    // What was to be found again at each trial is found as the last search that shares it left it,
    // and where that search failed, with its params withheld.
    const { inside } = step;
    if (!found && inside && steps[i + 1]?.inside !== inside) last = runSteps(ctx, inside.steps);
  });
  return last ?? evaluate(ctx);
}

/** The slopes of the relations of the solved params at the values of a design, for all tables that are read a
 *  little differently. A run can search for fewer params than another one, because it found no value of the
 *  others. So the slopes go by the names of the params that they belong to. */
const SLOPES = new WeakMap<Readonly<Record<string, number>>, Map<string, Slopes>>();

/** The circuit with some searched params, for the steps beside known values of them. `at` calculates it. */
export const steppedWith = (
  all: readonly Unknown[],
  settings: Settings,
  at: (trial: Trial) => Pass,
): Stepped<Pass> => ({
  at: (values) => at(trialOf(all, values)),
  missesIn: (pass) => {
    const misses = all.map((u) => relationAt(pass, u) ?? NaN);
    return misses.every(Number.isFinite) ? misses : undefined;
  },
  holdsIn: (pass) => all.every((u) => isMetAt({ settings }, u, pass)),
  // An input that was found outside its limit is still there on almost the same sheet.
  ranges: all.map(({ beyond, range }) => beyond ?? range.range),
  tolerance: (x, i) => tolAt(all[i], x, settings.solveTolRel),
});

/** Some values of params, by the paths of the params. */
export const trialOf = (
  all: readonly Unknown[],
  values: readonly number[],
): Record<string, number> => Object.fromEntries(all.map((u, i) => [u.id, values[i]]));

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

/** What is found again at one trial of a search (SearchStep.inside), and the circuit as it leaves it. It
 *  works on a copy of where the solve stands: only the trial the search lands on is kept (land). */
function runInside(given: SolveContext, inside: SearchInside): { ctx: SolveContext; pass: Pass } {
  const ctx: SolveContext = {
    ...given,
    at: { ...given.at },
    slope: { ...given.slope },
    unfound: new Map(given.unfound),
    failed: [...given.failed],
    pairs: new Map(given.pairs),
    isTrial: true,
  };
  // Where something is not found, what is read can be withheld, so no answer is kept.
  if (given.unfound.size) return { ctx, pass: runSteps(ctx, inside.steps) };
  const known = ctx.again.get(inside) ?? new Map();
  ctx.again.set(inside, known);
  const key = JSON.stringify(inside.reads.map((id) => given.at[id]));
  const found = known.get(key);
  if (found) {
    Object.assign(ctx.at, found.at);
    Object.assign(ctx.slope, found.slope);
    for (const [id, pair] of found.pairs) ctx.pairs.set(id, pair);
    return { ctx, pass: evaluate(ctx) };
  }
  const pass = runSteps(ctx, inside.steps);
  if (!ctx.unfound.size) {
    const names = namesIn(inside.steps);
    const only = <T>(all: Iterable<[string, T]>): [string, T][] =>
      [...all].filter(([id]) => names.has(id));
    known.set(key, {
      at: Object.fromEntries(only(Object.entries(ctx.at))),
      slope: Object.fromEntries(only(Object.entries(ctx.slope))),
      pairs: new Map(only(ctx.pairs)),
    });
  }
  return { ctx, pass };
}

/** A circuit as its solve leaves it. */
export interface Solution {
  readonly report: Report;
  /** The value that a search found, by the path of its param. */
  valueOf(param: string): number | undefined;
  /** Each part of a range in which a search could have landed on another value, with every other search where
   *  it landed: of the searches that come after that of `after`, or of all. It reads the ends of the equal
   *  parts of each range (equalPoints). Of two values that are found together, it changes the outer one. A
   *  search that another one repeats, or that finds its value in a larger group, has none. */
  otherParts(after?: string): readonly (readonly [param: string, at: Range])[];
  /** The same solution, with the other values of its searches. */
  withOthers(others: OtherSolutions): Solution;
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
  readonly start?: Start;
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
  readonly steps: readonly SearchStep[];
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
    pairs: new Map(),
    slope: {},
    fromSizes: new Map(),
    directions: new Map(),
    noneFromSizes: new Map(),
    sweeps: 0,
    searchedEnds: new Map(),
    insideLimit: new Map(),
    parts: new Map(),
    brackets: new Map(),
    seeded: new Set(),
    again: new Map(),
  };
  const levels = [...circuit.levels.values()].flatMap(({ path, at }) =>
    isLine(at) ? [] : [{ path, doc: at }],
  );
  for (const { path } of levels)
    sheets.set(path, {
      unknowns: [],
      calculated: [],
      unsearched: new Map(),
      together: new Set(),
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
  const markTogether = ({ names, inside }: SearchStep): void => {
    if (names.length > 2)
      for (const id of names) sheets.get(sheetOf(id))?.together.add(id.slice(sheetOf(id).length));
    inside?.steps.forEach(markTogether);
  };
  steps.forEach(markTogether);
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
    return {
      report,
      valueOf: (param) => solvedAt(at, { id: param }),
      otherParts: (after) => otherParts(on, steps, after),
      withOthers: (others) => solutionOf({ ...on, others }, at),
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
      ...(start ? { start } : {}),
      ...(report.at('').res.solve?.kind === 'settled'
        ? { settled: { slope: ctx.slope, sweeps: ctx.sweeps } }
        : {}),
    };
  };
  return solutionOf(ctx);
}

/** The other parts that the searches of a solved circuit could have landed in (Solution.otherParts). A voltage
 *  that follows from known sizes has none, because its search tried every value (findFromSizes). */
function otherParts(
  solved: SolveContext,
  steps: readonly SearchStep[],
  after?: string,
): (readonly [string, Range])[] {
  const from = after === undefined ? 0 : steps.findIndex(({ names }) => names.includes(after)) + 1;
  return steps.slice(from).flatMap(({ names, inside }, i): (readonly [string, Range])[] => {
    // What later searches found follows from this value, so it is not known here. The search of an inner value writes
    // what it read, and the solution keeps its own.
    const later = new Set(steps.slice(from + i).flatMap((step) => step.names));
    const isBefore = ([id]: readonly [string, unknown]): boolean => !later.has(id);
    const ctx = {
      ...solved,
      at: Object.fromEntries(Object.entries(solved.at).filter(isBefore)),
      parts: new Map(solved.parts),
      searchedEnds: new Map([...solved.searchedEnds].filter(isBefore)),
    };
    const set = names.flatMap((id) =>
      ctx.unfound.has(id) || ctx.fromSizes.has(id) ? [] : (ctx.unknowns.get(id) ?? []),
    );
    if (inside || set.length < names.length || set.length > 2) return [];
    const { outer: u, inner: nest } = set.length === 2 ? pairRoles(set) : { outer: set[0] };
    const s = searcher(ctx, u, { also: [], ...(nest ? { nest } : {}) });
    const x = solved.at[u.id];
    const isIn = (p?: Probe): boolean => p?.g !== undefined && !missedRegionsIn(p.pass).length;
    // A design has each transistor in its region. If this holds here, a voltage is read as far as it holds.
    const isBounded = u.range.from === 'wiring' && isIn(s.probe(x));
    const goesOn = (p: Probe): boolean => !isBounded || isIn(p);
    return crossedParts(equalPoints(s, u, { x, goesOn }) ?? [])
      .filter(([lo, hi]) => x < lo || x > hi)
      .map((at) => [u.id, at] as const);
  });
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
