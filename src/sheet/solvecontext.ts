// The solve of a circuit as it goes: where each value to find stands (SolveContext), the circuit calculated with
// these values (evaluate), and the failure of a search with what it reports (failAll). The one-unknown searches
// (search.ts) and the voltages that follow from known sizes (fromsizes.ts) both read and change it. Zero DOM.

import { REACHED } from '../constants';
import { isTyped } from './depends';
import { namesOf, nodeOfName } from '../expr';
import { flatCircuit, isDrainsOnly, wireAt } from './flat';
import { PATH_SEP, type PointsStanding, type RegionMiss, type SolveFailure } from './types';
import type { SheetTree } from './structure';
import { relationsOf, restsOn } from './graph';
import { Calculation, valueOf, type Pass, type Reading, type Trial } from './calculate';
import { withLengths, type Asked, type Circuit, type KnownLengths } from './circuit';
import type { Failed, Standing, Untried } from './report';
import type { Solved, Solving } from './solved';
import type { Origin, StructureGates } from './gate';
import type { Settings } from './settings';
import type { Stepped } from './step';
import type { Cause, HeldValue, ItemRef, Law, NoPointData, SearchData } from './states';
import type { SeveralPointsData } from './severalanswers';
import { unitOfRelation } from './units';
import { failOn } from './derived';
import { lawIn, namesAt } from './laws';
import { sheetOf } from './meaning';
import type { LinedSheet } from './lines';
import type { Range } from './span';
import type { FoundRange } from './ranges';
import type { PointVoltages, StartIn } from './severalpoints';
import type { Sized } from './transistor';
import type { FoundTogether } from './together';

/** What a caller asks of the solve of a sheet. */
export interface SolveOptions {
  /** Where the run starts: the part of its range that the search of a param reads, by the param's path. For a
   *  transistor, it is the gate voltage that it is taken near (gateId). Voltages
   *  that follow from known sizes are found together, and their ranges say which operating point is meant. A run
   *  that is given one looks for no other solution (chosenSolution). */
  parts?: StartIn;
  /** The document is a sized design (see sizedDesign) asked about at another condition: its
   *  verdict is a sized design's, written as a range end's is (endVerdict). */
  cornerCheck?: boolean;
  /** Where almost the same sheet has its solved values, keyed as in solvedValuesIn. The params are found beside them
   *  without a search (nearby). Where that does not succeed, a search looks there first (aroundOf), so it
   *  finds the same root and takes a third of the evaluations. No other solution is looked for
   *  (chosenSolution). */
  near?: Readonly<Record<string, number>>;
  /** Every operating point of that sheet where it has several, keyed as `near`. A run whose circuit has another
   *  number of them has no answer, because the point of that sheet can be gone (wantedPoint). */
  nearPoints?: readonly Readonly<Record<string, number>>[];
  /** The params, keyed as `near`, for which a run of the same design on almost the same tables found no value.
   *  They are not searched for, because no number of that run can be compared with one that rests on them. */
  notFound?: readonly string[];
}

/** A circuit to evaluate, with how its caller asked for it. */
export interface Run {
  readonly asked: Asked;
  readonly circuit: Circuit;
  readonly settings: Settings;
  readonly options: SolveOptions;
  /** Params that this circuit does not find and takes at given values, by their paths. An undetermined one is
   *  NaN. Only a simplified circuit has some (simplifiedReport). */
  readonly imposed?: Readonly<Record<string, number>>;
  /** What the check before the calculation withholds. The simplified circuit has the statements of the
   *  full one, so both read the one of the full circuit. */
  readonly gates: StructureGates;
  /** Where the top sheet's own solved params start, by name, in place of the middle of each range:
   *  the simplified circuit's values, where it found every one (see simplifiedStart). Only what the
   *  other members of a group are held at while one is searched; each search still brackets its
   *  own range and takes no starting value. A block's params start at the middle. */
  readonly start?: Readonly<Record<string, number>>;
  /** The run whose proof this one repeats on a shifted table (missOnShifted). The gates of this one calculate
   *  only what the proof reads. The gates of the other one are those of the whole circuit. */
  readonly repeats?: Run;
}

/** One solved param as a search reads it: the range it may be searched in and where that range came
 *  from, and how messages name it. */
export interface Unknown extends Solved {
  /** Its path in the tree, by which the solve knows it (see Standing). */
  readonly id: string;
  /** The path of the sheet that holds it, as a prefix: `''` at the top. */
  readonly path: string;
  /** That sheet: its relation reads this sheet's names. */
  readonly doc: LinedSheet;
  /** Its relation as the sheet writes it: `lhs - rhs` reads zero at the answer. */
  readonly lhs: string;
  readonly rhs: string;
  /** The stretch one search runs over: the author's range, or a stage's (see searchStaged). */
  readonly lo: number;
  readonly hi: number;
  /** The span of the range: the tolerance is never coarser than Settings.solveTolRel of it (see
   *  tolAt). */
  readonly span: number;
  /** The smallest magnitude the param takes in its range, which the tolerance is never finer
   *  than a fraction of: the span where the range reaches zero (see tolAt). */
  readonly least: number;
  /** For the voltage of a node, the range that the nodes around it permit (rangesOfTree). Undefined where a source
   *  can take it past them. */
  readonly permits?: readonly [number, number];
  /** For an input, as far as the tables go (FoundRange). */
  readonly beyond?: [number, number];
}

/** The last stretch a search closed on: its two ends read the relation with opposite signs, or are
 *  one point where it reads exactly zero, so the exact root lies inside it wherever the relation is
 *  continuous. A root taken at an end of the range by its tolerance alone has none. */
export type Bracket = readonly [number, number];

/** Where a search landed: the value, the relation's slope there, the bracket around the root where
 *  the search closed one, and where the values found again at each trial landed at this one. */
export interface Landed {
  x: number;
  slope: number;
  bracket?: Bracket;
}

/** An item that failed in one calculation, with its cause. */
export interface Stopped {
  readonly ref: ItemRef;
  readonly cause: Cause;
}

/** One probe: the circuit calculated with the unknown at `x`, and its relation there or why not. */
export interface Probe {
  readonly x: number;
  readonly pass: Pass;
  readonly g?: number;
  /** Each side of the relation, where both give a number (`g` is their difference). */
  readonly lhs?: number;
  readonly rhs?: number;
  /** What leaves the relation without a number here, read where it is asked for (stoppedAt). For the
   *  outer search of a pair whose inner search found nothing, the inner member's search. */
  readonly stopped: () => readonly Stopped[];
}

/** What was found for a group of params that depend on one another (findGroup). */
export interface FoundOfGroup extends FoundTogether {
  /** The one that the solve landed on. */
  readonly landed: PointVoltages;
  /** That no such values lie inside the ranges that are searched first, because every value there was tried. */
  readonly isOutside?: true;
}

/** What one search read at the two ends of its stretch (SolveContext.searchedEnds). */
export interface SearchedEnds {
  u: Unknown;
  lo: Probe;
  hi: Probe;
  /** The value was found by a search of its own, and not in a pair or a group. */
  alone: boolean;
  /** The point between the two where the relation comes closer to zero than at both, if a proof read one
   *  (closestBetween). */
  between?: Probe;
}

/** That a node voltage has no solution, where it was searched for by itself (noneTogether). */
export interface NoneAlone extends Pick<
  NoPointData,
  'direction' | 'outside' | 'notSearched' | 'unreached' | 'widths'
> {
  readonly held?: readonly HeldValue[];
  /** The voltages where a solution is possible (NoneShown.near). */
  readonly near?: readonly number[] | undefined;
  /** Another value of this param, which was found before, leaves a solution possible (NoneShown.earlier). */
  readonly earlier?: string | undefined;
}

/** What the solve reads of one sheet before it searches anything, with each solved param as a search
 *  reads it. */
export interface OpenSheet extends Solving {
  unknowns: readonly Unknown[];
  calculated: readonly Unknown[];
}

/** The solve of a circuit as it goes: where each solved param of the tree stands, by its path (see
 *  Standing). Each trial calculates the circuit with these values. */
export interface SolveContext extends Standing {
  /** The range read for each solved param, by path (rangesOfTree). */
  readonly ranges: ReadonlyMap<string, FoundRange>;
  readonly run: Run;
  readonly sheets: ReadonlyMap<string, OpenSheet>;
  calc: Calculation;
  /** The last calculation, which the next one starts from. Shared by the copies of one solve. */
  readonly last: {
    pass?: Pass;
    /** What the first calculation that had several transistors for a line gave of the others, by its level. */
    others?: Map<string, NonNullable<Sized['others']>>;
  };
  /** The evaluations left: one for each calculation of the circuit. */
  readonly budget: { left: number };
  /** Every param of the tree that is searched. */
  readonly unknowns: ReadonlyMap<string, Unknown>;
  readonly at: Record<string, number>;
  /** The params not found, and the failures that say why: empty until one fails. */
  readonly unfound: Map<string, Origin>;
  /** The transistors that values known before any search put beyond their tables, by path. */
  beyond: ReadonlySet<string>;
  readonly failed: Failed[];
  /** The slope of each param's relation at its root, as its search read it: what the tolerance of
   *  that relation is taken from where it is read again (tolOf). */
  readonly slope: Record<string, number>;
  /** The narrow range of each voltage that follows from known sizes (findFromSizes). It holds the only value
   *  that the voltage can have. */
  readonly fromSizes: Map<string, Range>;
  /** Every operating point that the known sizes give, where there are several (Solution.points). */
  points?: readonly PointVoltages[];
  /** The sets of values that solve some params which depend on one another, by the last of these params, with the one
   *  that the solve landed on (findGroup, findFromSizes). */
  readonly several: Map<string, FoundOfGroup>;
  /** The regions that are missed at the operating point that was asked for (Solution.missedRegions). */
  missedRegions?: readonly RegionMiss[];
  /** The voltages of known sizes, or the values that sizes follow from, for which not every value could be tried. */
  untried?: Untried;
  /** Why the operating point that was found is not the design (Standing.oneOf). */
  readonly oneOf?: readonly Failed[];
  /** Those of them that are searched alone, because Kirchhoff's current law does not give them. Such a search tries
   *  its other solutions itself (otherParts). */
  retried?: ReadonlySet<string>;
  /** Whether the current of each source keeps its direction with the error of the tables (isDirectionKnown).
   *  Without it, each current has the direction that the tables give. */
  readonly directions?: Map<string, boolean>;
  /** Of each node voltage that has no solution by itself: what shows it, and the required voltages that it has to agree
   *  with. */
  readonly none: Map<string, NoneAlone>;
  /** The most repetitions a set of the top sheet's own params took to settle (settle); 0 where it
   *  has none. */
  sweeps: number;
  /** The two ends each search read, by its param, kept so that a later search's proof can ask
   *  whether a param it reads has only one root (see proofOf). */
  readonly searchedEnds: Map<string, SearchedEnds>;
  /** The params still at the simplified circuit's value they started from (Run.start): none
   *  has landed on this circuit yet. */
  readonly seeded: Set<string>;
  /** The params that searches in turn looked for from the values of the simplified circuit (settle). */
  readonly inTurn: Set<string>;
}

/** The circuit of a run ready to be calculated: what the run holds, what the structure gate withholds
 *  and the params not found. */
export function calculationOf(
  { asked, circuit, gates, imposed, options }: Run,
  unfound: Iterable<string>,
): Calculation {
  const { near, parts } = options;
  const middles = [...(parts ?? [])].map(([id, [low, high]]) => [id, (low + high) / 2] as const);
  const unresolved = asked.resolveDevice?.ownDevice;
  return new Calculation(circuit, {
    withheld: new Set([...gates.withheld.keys(), ...[...unfound].map((id) => `p:${id}`)]),
    loops: gates.loops,
    exchanged: gates.exchanged,
    ...(imposed ? { imposed } : {}),
    gates: { ...near, ...Object.fromEntries(middles) },
    ...(unresolved ? { unresolved } : {}),
  });
}

/** The circuit calculated once with each solved param at `at`, and those not found left without a
 *  value. */
export function evaluate(ctx: SolveContext, at: Readonly<Record<string, number>> = ctx.at): Pass {
  ctx.budget.left--;
  const trial: Record<string, number> = {};
  for (const [id, x] of Object.entries(at)) if (!ctx.unfound.has(id)) trial[id] = x;
  const pass = (ctx.last.pass = ctx.calc.run(trial, ctx.last.pass));
  for (const [level, { others }] of pass.sized) {
    if (!others) continue;
    const seen = (ctx.last.others ??= new Map());
    if (!seen.has(level)) seen.set(level, others);
  }
  return pass;
}

/** `lhs - rhs` of an unknown's relation in a calculation; undefined when either side gives no finite
 *  number. */
export function relationAt(pass: Pass, u: Unknown): number | undefined {
  const { lhs, rhs } = relationSides(pass, u);
  return lhs === undefined || rhs === undefined ? undefined : lhs - rhs;
}

/** Each side of an unknown's relation in a calculation, where it gives a finite number. */
export function relationSides(pass: Pass, u: Pick<Unknown, 'id'>): { lhs?: number; rhs?: number } {
  const sides = pass.of.order.sides.get(u.id);
  const read = (side: Reading | undefined): number | undefined => {
    const v = side && valueOf(side, pass);
    return v !== undefined && Number.isFinite(v) ? v : undefined;
  };
  return { lhs: read(sides?.lhs), rhs: read(sides?.rhs) };
}

/**
 * How close a solved param at `x` must be to its root, in the param's own units: `tolRel`
 * (Settings.solveTolRel) of `|x|`, so a root resolves to the same number of digits wherever it
 * sits in a range that stays clear of zero. A current searched from 1 nA to 1 mA resolves a root
 * at 5 nA to about 5 fA.
 *
 * Two limits hold it. It is never coarser than `tolRel` of the span of the range, because that
 * fraction is all a root of the size of the range needs. It is never finer than `tolRel` of the
 * smallest magnitude in the range (Unknown.least). A range that reaches zero has no such
 * magnitude, so its tolerance is `tolRel` of its span wherever the root lies. That range is
 * usually a node voltage, which a microvolt resolves, and the engine treats two biases within a
 * nanovolt as one (HULL_SNAP_V).
 */
export function tolAt(u: Unknown, x: number, tolRel: number): number {
  return tolRel * Math.min(u.span, Math.max(Math.abs(x), u.least));
}

/** The largest part of an unknown's relation: the larger one of its sides or, for a sum that has to be zero,
 *  the largest of its terms. */
export function largestIn(pass: Pass, u: Pick<Unknown, 'id'>): number {
  const { lhs = 0, rhs = 0 } = relationSides(pass, u);
  const at = pass.of.order.sides.get(u.id);
  const terms = rhs === 0 && at ? [...at.lhs.cells.values()].map((c) => pass.values[c] ?? 0) : [];
  return Math.max(...[lhs, rhs, ...terms].map(Math.abs));
}

/** Whether the two sides of an unknown's relation agree, up to the part `tolRel` of the largest thing in it. */
export function agreesAt(pass: Pass, u: Pick<Unknown, 'id'>, tolRel: number): boolean {
  const { lhs = NaN, rhs = NaN } = relationSides(pass, u);
  return Math.abs(lhs - rhs) <= tolRel * largestIn(pass, u);
}

/**
 * How far apart the two sides of the target of a length can be at a length that a table stores, where nothing is left to
 * adjust: the part REACHED of the largest thing in it. A gate voltage that follows from a current moves far less than
 * that current, by gm/ID, so its two sides can be as far apart as changes the current by this part. In a transistor
 * without a current, the same holds for its gds. Undefined where such a transistor has neither.
 */
export function toleranceAtLength(pass: Pass, u: Pick<Unknown, 'id'>): number | undefined {
  const { tree } = pass.of.circuit;
  const law = tree.lawOf(`p:${u.id}`);
  const gates =
    law?.kind === 'gate' ? [law.part + PATH_SEP] : (tree.targets.get(`p:${u.id}`)?.gates ?? []);
  if (!gates.length) return REACHED * largestIn(pass, u);
  const perVolt = gates.map((path) => {
    const { quantities, gdsPerVolt } = pass.sized.get(path) ?? {};
    return Math.abs(quantities?.gm_id ?? gdsPerVolt ?? NaN);
  });
  const most = Math.max(...perVolt);
  return most > 0 ? REACHED / most : undefined;
}

/** Whether the two sides of the target of a length are as close as a stored length lets them be (toleranceAtLength). */
export function agreesAtLength(pass: Pass, u: Pick<Unknown, 'id'>): boolean {
  const { lhs = NaN, rhs = NaN } = relationSides(pass, u);
  return Math.abs(lhs - rhs) <= (toleranceAtLength(pass, u) ?? NaN);
}

/** The sheet of a run with each length typed that is found by now. The params `open` are still to be found. */
export function knownLengths(
  { run, at, unfound }: Pick<SolveContext, 'run' | 'at' | 'unfound'>,
  open: Iterable<string> = [],
): KnownLengths {
  const { circuit, asked } = run;
  const waits = new Set([...open, ...unfound.keys()]);
  const lengths = new Map(
    [...circuit.tree.targets.keys()].flatMap((id) => {
      const name = id.slice('p:'.length);
      return waits.has(name) || at[name] === undefined ? [] : [[name, at[name]] as const];
    }),
  );
  if (!lengths.size) return { sheet: circuit.top.at as LinedSheet, circuit: () => circuit };
  let known = TYPED.get(circuit);
  if (!known) TYPED.set(circuit, (known = new Map()));
  const key = [...lengths].join();
  let typed = known.get(key);
  if (!typed) known.set(key, (typed = withLengths(asked, lengths)));
  return typed;
}

const TYPED = new WeakMap<Circuit, Map<string, KnownLengths>>();

/** Whether the range of an unknown is a single value: the voltage of a node between two others at one voltage. */
export const isOneValue = ({ lo, hi }: Pick<Unknown, 'lo' | 'hi'>): boolean => lo === hi;

/** Whether a relation compares currents that are all zero, at the node between transistors that all have V_DS = 0.
 *  Examples are two closed switches between sources at one voltage. The balance of a node is a ratio of currents
 *  (balanceOf in plan.ts), which has no value there. It holds all the same, but a search can't come near it from a
 *  side. A node that no current can reach needs no search, because it is `idle` (nodeRules). */
export function isWithoutCurrent(pass: Pass, { id }: Pick<Unknown, 'id'>): boolean {
  const { lhs } = pass.of.order.sides.get(id) ?? {};
  return !!lhs && Number.isNaN(valueOf(lhs, pass));
}

/** Whether an unknown's relation holds to the tolerance (Searcher.isMet). */
export const isMetAt = (
  { settings }: Pick<SolveContext, 'settings'>,
  u: Unknown,
  pass: Pass,
): boolean => isWithoutCurrent(pass, u) || agreesAt(pass, u, settings.solveTolRel);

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

/** Whether the relation of a param reads one of some others, directly or through other values. */
export function readsSome(ctx: SolveContext, id: string, others: Iterable<string>): boolean {
  const { graph } = ctx.run.circuit;
  const relation = relationsOf(graph).get(`p:${id}`);
  const all = relation && restsOn(graph, relation);
  return !!all && [...others].some((other) => all.has(`p:${other}`));
}

/** Which range a search's stretch is (SearchData.stage). */
function stageOf(u: Unknown): SearchData['stage'] {
  if (u.range.from === 'table') return 'table';
  const w = u.range.wiring?.range;
  return u.range.from === 'wiring' && w && u.lo === w[0] && u.hi === w[1] ? 'physical' : 'sheet';
}

/** Whether an expression reads only values the designer types and constants: it is the same at
 *  every value of a solved param. */
const fixedIn = (tree: SheetTree, { path }: Unknown, expr: string): boolean =>
  [...tree.meanings(expr, path).values()].every(isTyped);

/** The path of `other` as the sheet that holds both of two params names it. */
function nameBeside(u: Unknown, other: Unknown): string {
  let from = 0;
  const [a, b] = [u.path, other.path];
  for (let i = 0; i < a.length && a[i] === b[i]; i++) if (a[i] === PATH_SEP) from = i + 1;
  return other.id.slice(from);
}

/** One unknown as a failed search reports it (SearchData): its relation, its range, the stretch
 *  searched, and where each other member of its set stood (`also`, at `ctx.at`). */
export function searchDataOf(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): SearchData {
  const unit = unitOfRelation(u.doc, u.lhs, u.rhs);
  const { tree } = ctx.run.circuit;
  const { wires } = u.range;
  const level = tree.levels.get(u.path);
  const node = ctx.run.options.cornerCheck ? nodeOfName(u.p.name) : undefined;
  const needsFeedback =
    level && node && isDrainsOnly(flatCircuit(tree.levels.values()), wireAt(level, node));
  return {
    path: [],
    unknown: u.p.name,
    ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
    relation: {
      law: lawIn(ctx.run.circuit, u.path, u.p.name) as Law,
      lhs: u.lhs,
      rhs: u.rhs,
      reads: { lhs: [...namesOf(u.lhs)], rhs: [...namesOf(u.rhs)] },
      ...(unit !== undefined ? { unit } : {}),
      ...(fixedIn(tree, u, u.rhs) ? { rhsFixed: true as const } : {}),
    },
    range:
      wires && level ? { ...u.range, wires: wires.map((w) => namesAt(level).node(w)) } : u.range,
    searched: [u.lo, u.hi],
    stage: stageOf(u),
    ...(ctx.run.asked.circuit ? { circuit: ctx.run.asked.circuit } : {}),
    ...(needsFeedback ? { needsFeedback } : {}),
    ...(also.length
      ? {
          given: also.map((o) => ({
            name: nameBeside(u, o),
            value: ctx.at[o.id],
            ...(o.p.unit !== undefined ? { unit: o.p.unit } : {}),
            ...(ctx.seeded.has(o.id) ? { start: 'simplified' as const } : {}),
          })),
        }
      : {}),
  };
}

type NotSettled = Extract<SolveFailure, { kind: 'not-settled' }>;

/** The one cause of a failure of some params together. */
export type CauseOf = (
  members: readonly SearchData[],
  levels: readonly string[],
  blockOf: (path: string) => string[],
) => Cause;

/** Fails some params together, with one cause. Each sheet that has some of them fails. */
export function failAll(ctx: SolveContext, names: readonly string[], causeOf: CauseOf): void {
  leaveOpen(ctx, names, failuresOf(ctx, names, causeOf));
}

/** Leaves some params without a value, with the failures that say why. */
export function leaveOpen(
  ctx: SolveContext,
  names: readonly string[],
  failed: readonly Failed[],
): void {
  for (const name of names) {
    const { id, path, p } = ctx.unknowns.get(name)!;
    ctx.unfound.set(id, { level: path, name: p.name });
  }
  ctx.failed.push(...failed);
}

/** The failure of some params together, for each sheet that has some of them. */
const failuresOf = (ctx: SolveContext, names: readonly string[], causeOf: CauseOf): Failed[] =>
  failuresIn(names, (levels, blockOf) => {
    const all = names.map((name) => ctx.unknowns.get(name)!);
    const members = all.map((u) => ({ ...searchDataOf(ctx, u, []), path: blockOf(u.path) }));
    return causeOf(members, levels, blockOf);
  });

/** One failure about some values, by their paths, for each sheet that has some of them. */
function failuresIn(
  names: readonly string[],
  causeOf: (levels: readonly string[], blockOf: (path: string) => string[]) => Cause,
): Failed[] {
  const levels = [...new Set(names.map(sheetOf))];
  const { cause, failure } = failOn(causeOf(levels, blockFor(levels)));
  return levels.map((path) => {
    const own = names.filter((name) => sheetOf(name) === path);
    const unknowns = own.map((name) => name.slice(path.length));
    return { path, cause, failure: { ...(failure as NotSettled), unknowns } };
  });
}

/** How the operating points of a circuit stand (SeveralPointsData), with each voltage by its path. */
export interface PointsFound
  extends
    Omit<PointsStanding, 'isUntried'>,
    Pick<SeveralPointsData, 'points' | 'hasNumbers' | 'onlyAt'> {
  readonly untried?: Untried;
}

/** That a circuit can have several values of the voltages `names`. Some of these need no search. */
export const severalValues = (
  names: readonly string[],
  { untried: { names: open, ...outside } = { names: [] }, ...of }: PointsFound,
): Failed[] =>
  failuresIn(names, (_, blockOf) => {
    const placeOf = (name: string): { path: string[]; unknown: string } => {
      const path = sheetOf(name);
      return { path: blockOf(path), unknown: name.slice(path.length) };
    };
    const others = open.length
      ? { isUntried: true as const, untried: open.map(placeOf), ...outside }
      : {};
    return { kind: 'several-points', data: { members: names.map(placeOf), ...of, ...others } };
  });

/** The block that a name is in, for a reader of the sheets at `levels`. */
export const blockFor =
  (levels: readonly string[]) =>
  (path: string): string[] =>
    levels.length === 1 && path === levels[0] ? [] : path.split(PATH_SEP).slice(0, -1);
