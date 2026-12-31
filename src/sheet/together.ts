// Finds values of a sheet that depend on one another, all at once. It reads what is known of the circuit from its
// last calculation, writes the conditions on the values (conditions.ts), and lists every set of values that meets
// all of them (cut.ts). Pure; zero DOM.

import { nodeOfName } from '../expr';
import { reachOf } from '../lookup';
import type { OutsideTable } from '../types';
import { turnedAt } from './against';
import { asStated, type Circuit } from './circuit';
import {
  conditionsOf,
  countedAs,
  CUT,
  LEFT,
  PROOF,
  SOME,
  type Conditions,
  type NoConditions,
} from './conditions';
import { WIDTHS } from './unknowns';
import { firstVdsOf, largestIn } from './currentspan';
import { isSomeLeft, partsLeft, solutionsOf, type Box, type Problem } from './cut';
import { boundsIn } from './directions';
import { flatCircuit } from './flat';
import type { PastInput } from './foundinputs';
import { readersIn } from './graph';
import { flowsEitherWay, isLine, isSwitch, type LinedSheet } from './lines';
import { partsOf } from './meaning';
import type { InRegions, OutOfRegion, ProofGap, UntriedReason } from './proof';
import { voltageIn } from './readings';
import { inOrder, type PointVoltages } from './severalpoints';
import {
  againstAt,
  directionBy,
  middleOf,
  namedDevices,
  outsideAt,
  type NamedDevice,
} from './sizedvoltages';
import { evaluate, readsSome, type SolveContext, type Unknown } from './solvecontext';
import { sourceRange, type SourceRange } from './sources';
import type { Range } from './span';
import { statedCircuit, type StatedCircuit } from './statedcircuit';
import type { NoPointData } from './states';
import { blockPath, GROUND, regionRequirement, type Limits, type Region } from './types';
import { nodeId } from './voltages';

/** How far around a value its range goes, as a part of the value, or in volts for a voltage. Rounding moves a value
 *  by less. */
const AROUND = 1e-9;

/** How far inside the sources a voltage lies that the error of a table takes past none of them [V]. */
const INSIDE = 0.05;

/** The proof that reads the stated regions alone (noneTogether). It takes up to about 2,500 readings where it succeeds. */
const IN_REGIONS = { ...PROOF, most: 5_000 };

/** How far past the sources a node can lie that only gates connect to, because no current keeps it between them [V].
 *  Further out, each of its transistors is far outside its table. */
const pastSources = ({ levels }: Circuit): number =>
  1 + Math.max(0, ...[...levels.values()].map(({ table }) => largestIn(table)));

/** Every set of values that was found. */
export interface FoundTogether {
  /** The values of each set by the paths of their params. The set with the lowest values comes first. */
  readonly points: readonly PointVoltages[];
  /** Every value was tried. If not, the search came to its limit, and there can be others. */
  readonly isAll: boolean;
  /** Every value was tried, except where a current jumps over its balance. A table can hold a current at a V_DS of
   *  0 V, and a transistor has no operating point there then. */
  readonly isAllButJumps?: boolean;
}

/** What one search found (valuesTogether). */
type Searched = Required<FoundTogether>;

/** What was found on each circuit, by everything that the search reads beside the circuit. A run that calculates each
 *  of several designs reads the same again. */
const SEARCHED = new WeakMap<Circuit, Map<string, Searched>>();

/** Some params that are found together, by the unknowns of the count that they stand for. */
interface Group {
  readonly members: ReadonlyMap<string, Unknown>;
  /** The unknowns that move with them. */
  readonly moves: ReadonlySet<string>;
  /** The others that wait for a param that is still to be found. */
  readonly waits: ReadonlySet<string>;
}

/** What has no number of the transistors that have no operating point whatever the values of some params are, because
 *  nothing of them is among the unknowns `open` that move with these. */
function unsizedApart(
  ctx: SolveContext,
  ...open: readonly ReadonlySet<string>[]
): readonly string[] {
  const pass = evaluate(ctx);
  const unsized = [...pass.sized].filter(([, { report }]) => !report.ok);
  if (!unsized.length) return [];
  const given = pass.of.numbersIn(pass);
  const ids = [...ctx.run.circuit.graph.unknowns].map(({ id }) => id);
  return unsized.flatMap(([level]) => {
    const own = ids.filter((id) => {
      const { kind, path } = partsOf(id);
      return kind === 'device' && path === level;
    });
    const isOpen = own.some((id) => open.some((of) => of.has(id)));
    return isOpen ? [] : own.filter((id) => given(id) === undefined);
  });
}

function groupOf(ctx: SolveContext, names: readonly string[], later: readonly string[]): Group {
  const { circuit } = ctx.run;
  const readers = readersIn(circuit.graph);
  // A param that is neither found here nor later has its value already, or is held at a trial value.
  const open = new Set([...names, ...later]);
  const isHeld = (id: string): boolean => {
    const name = id.replace(/^p:/, '');
    return id !== name && ctx.unknowns.has(name) && !open.has(name);
  };
  const behind = (from: Iterable<string>): Set<string> => {
    const all = new Set(from);
    for (const id of all)
      for (const reader of readers.get(id) ?? []) if (!isHeld(reader)) all.add(reader);
    return all;
  };
  const members = new Map(
    names.map((name) => [countedAs(circuit, name), ctx.unknowns.get(name)!] as const),
  );
  const asParams = (of: readonly string[]): string[] => of.map((name) => `p:${name}`);
  const moves = behind([...asParams(names), ...members.keys()]);
  const waits = behind([...asParams(later), ...unsizedApart(ctx, moves, behind(asParams(later)))]);
  for (const id of moves) waits.delete(id);
  for (const name of later) waits.add(countedAs(circuit, name));
  return { members, moves, waits };
}

/** The ranges that a search runs over. */
export interface SearchRanges {
  /** Undefined for the voltage of a node that has no typed range and is no input with a limit (aroundOf). */
  readonly of: (u: Unknown) => Range | undefined;
  /** The typed ranges of the params that are calculated from the ones to find, where they count too. */
  readonly calculated?: ReadonlyMap<string, Range>;
}

/** All values that a param can have, also outside its typed range. */
export const WITHOUT_TYPED: SearchRanges = {
  of: ({ beyond, range, p }) =>
    beyond ?? (range.wiring && nodeOfName(p.name) !== undefined ? undefined : range.range),
};

/** The values that the designer accepts for the params `names` and for what is calculated from them. */
export const acceptedWith = (ctx: SolveContext, names: readonly string[]): SearchRanges => ({
  of: (u) => (u.range.author || u.range.wiring?.limit ? [u.lo, u.hi] : WITHOUT_TYPED.of(u)),
  calculated: typedWith(ctx, names),
});

/** The range of one node, from the range `[low, high]` that the sources leave all of them. Another node beside it can have
 *  a typed range that goes past the sources, so this one can lie there too. */
const aroundOf = ({ range: { range } }: Unknown, [low, high]: Range): Range => [
  Math.min(range[0], low),
  Math.max(range[1], high),
];

/** The part of the range of a node in which no transistor to a node with a typed voltage conducts against its drawing. A
 *  proof can't take this from the drawing. Where there is no such part, the typed voltages are at fault, and the range
 *  stays. */
function besideStated(circuit: Circuit, id: string, own: Range): Range {
  const bounds = boundsIn(circuit);
  const statedAt = (wire: string): number | undefined => {
    const [least, most] = wire === GROUND ? [0, 0] : bounds.of(nodeId(wire));
    return least === most ? least : undefined;
  };
  let [low, high] = own;
  for (const { line, on } of flatCircuit(circuit.tree.levels.values()).devices) {
    if (flowsEitherWay(line) || on.d === on.s) continue;
    const [above, below] = line.polarity === 'p' ? [on.s, on.d] : [on.d, on.s];
    if (nodeId(below) === id) high = Math.min(high, statedAt(above) ?? high);
    if (nodeId(above) === id) low = Math.max(low, statedAt(below) ?? low);
  }
  return low < high ? [low, high] : own;
}

/** The typed ranges of the params that are calculated from the params `names`, by the unknown of the count. */
export function typedWith(ctx: SolveContext, names: readonly string[]): ReadonlyMap<string, Range> {
  const { levels, tree } = ctx.run.circuit;
  return new Map(
    [...levels.values()].flatMap(({ path, at }) => {
      if (isLine(at)) return [];
      // The structure says what the file leaves open, also where a line gives the value.
      const { params } = asStated(tree.levels.get(path)?.at as LinedSheet);
      return params.flatMap(({ name, open, range }): [string, Range][] => {
        const id = `${path}${name}`;
        const isCalculated = open && !ctx.unknowns.has(id) && readsSome(ctx, id, names);
        return isCalculated && range?.min !== undefined && range.max !== undefined
          ? [[`p:${id}`, [range.min, range.max]]]
          : [];
      });
    }),
  );
}

/**
 * Every set of values of the params `names` at which the sheet holds, with each param in its range. The params `later`
 * are still to be found, so nothing is known of what depends on them. Gives the reason instead, where a statement of
 * these params can't be written as a condition. The relations `without` (relations.ts) don't have to hold.
 */
export function valuesTogether(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
  ranges: SearchRanges,
  without?: ReadonlySet<string>,
): Searched | NoConditions {
  const { circuit } = ctx.run;
  const pass = evaluate(ctx);
  const given = pass.of.numbersIn(pass);
  const { members, moves, waits } = groupOf(ctx, names, later);
  const numberOf = (id: string): number | undefined =>
    moves.has(id) || waits.has(id) ? undefined : given(id);
  const numbers = [...circuit.graph.unknowns].map(({ id }) => [id, numberOf(id)] as const);
  let before = SEARCHED.get(circuit);
  if (!before) SEARCHED.set(circuit, (before = new Map()));
  const rangesOf = [...members.values()].flatMap((u) => [ranges.of(u), u.range.range]);
  const searched = [...rangesOf, ...(ranges.calculated ?? [])];
  const key = [names, later, [...(without ?? [])], searched, numbers.map(([, x]) => x)].join('|');
  const known = before.get(key);
  if (known) return known;
  const { low, high } = sourcesAround(circuit, numberOf);
  const past = pastSources(circuit);
  const conditions = conditionsOf(circuit, [...members.keys()], {
    numberOf,
    isOut: (id) => waits.has(id),
    rangeOf: (id) => {
      const u = members.get(id);
      if (!u) return ranges.calculated?.get(id);
      return ranges.of(u) ?? besideStated(circuit, id, aroundOf(u, [low, high]));
    },
    nodeRange: (isGate) => (isGate ? [low - past, high + past] : [low, high]),
    ...(without ? { without } : {}),
  });
  if ('why' in conditions) return conditions;
  const { found, ...all } = solutionsOf(conditions.problem, CUT);
  // A jump over zero is no solution, but without another one the search says that it is left.
  const isAll = found.length ? all.isAllButJumps : all.isAll;
  const points = found.map(
    ({ values }): PointVoltages =>
      new Map(
        [...members].map(([id, { id: name, p }]) => {
          const at = conditions.valueAt(id, values)!;
          const by = AROUND * (nodeOfName(p.name) === undefined ? Math.abs(at) : 1);
          return [name, { at, low: at - by, high: at + by }];
        }),
      ),
  );
  const out = { points: inOrder(points), isAll, isAllButJumps: all.isAllButJumps };
  before.set(key, out);
  return out;
}

/** What a failed search for params together shows (noneTogether). */
export interface NoneShown extends Pick<
  NoPointData,
  'direction' | 'outside' | 'notSearched' | 'widths' | 'unreached'
> {
  /** The values of the first of the params where the error of the tables leaves a solution possible. */
  readonly near?: readonly number[];
  /** A param that was found before. With another value of it, the tables as they are leave a solution possible. */
  readonly earlier?: string;
}

/** The most places that a proof reads where one place of another kind among them counts. */
const MANY = 64;

/** The conditions on every value of a table that hangs together with the params `names`, with what is known of the sheet
 *  before any calculation. */
function openedWith(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
  ranges: SearchRanges | undefined,
  limits?: ReadonlyMap<string, Limits>,
) {
  const { circuit } = ctx.run;
  const { members, waits } = groupOf(ctx, names, later);
  const past = pastSources(circuit);
  const bounds = boundsIn(circuit);
  const numberOf = (id: string): number | undefined => {
    const [least, most] = bounds.of(id);
    return least === most ? least : undefined;
  };
  const { range, isOpenAt } = rangeWithCalculated(ctx, numberOf);
  const problemWith = (hasOutside: boolean, hasError = true) =>
    conditionsOf(circuit, [...members.keys(), ...(limits?.keys() ?? [])], {
      numberOf,
      isOut: (id) => waits.has(id),
      rangeOf: (id) => {
        const limit = limits?.get(id);
        if (limit) return [limit.min ?? range[0] - past, limit.max ?? range[1] + past];
        const u = members.get(id);
        if (ranges) return u ? (ranges.of(u) ?? aroundOf(u, range)) : ranges.calculated?.get(id);
        return u && (u.beyond ?? range);
      },
      nodeRange: (isGate) => (isGate ? [range[0] - past, range[1] + past] : range),
      currentIn: bounds.of,
      proof: { hasOutside, hasError },
    });
  return { circuit, members, bounds, numberOf, isOpenAt, problemWith };
}

/** Whether the tables as they are hold no voltage of an input inside its limit, whatever the values are that were found
 *  before. False too where the search comes to its end before it knows. */
export function isNoneInLimit(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
  { wire, volts, limit }: PastInput,
): boolean {
  const id = nodeId(wire);
  const limits = new Map([[id, limit]]);
  const conditions = openedWith(ctx, names, later, acceptedWith(ctx, names), limits).problemWith(
    true,
    false,
  );
  if ('why' in conditions) return false;
  const { parts, isAll } = partsLeft(conditions.problem, LEFT, SOME);
  // The voltage that was found can be so close to the limit that the search can't tell the two apart.
  const isFound = (part: Box): boolean =>
    Math.abs((conditions.valueAt(id, middleOf(part)) ?? NaN) - volts) < 2 * LEFT.narrow;
  return isAll && parts.every(isFound);
}

/**
 * What a failed search for params together (valuesTogether) shows. They have no values with the error of the tables
 * either, or this error can give them some, or they can have some where a transistor is outside its table or conducts
 * against its drawing.
 *
 * Everything that a table gave is open again here, with its error. So the voltages that were found before are among
 * the values to find. The direction of a current counts only where the typed values show it. Empty where a param is no
 * node voltage, because only its typed range was tried. With `ranges`, it is the same about these ranges. After a
 * search that stopped at its limit (`isCutShort`), only the stated regions are asked, because they can rule out
 * everything within a few readings where the tables alone can't.
 */
export function noneTogether(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
  ranges?: SearchRanges,
  isCutShort = false,
): NoneShown {
  const proof = isCutShort ? IN_REGIONS : PROOF;
  const opened = openedWith(ctx, names, later, ranges);
  const { circuit, members, bounds, numberOf, isOpenAt, problemWith } = opened;
  if (!ranges && [...members.values()].some(({ p }) => nodeOfName(p.name) === undefined)) return {};
  const { isSized } = statedCircuit(circuit);
  const conditions = problemWith(true);
  if ('why' in conditions) return {};
  const flat = flatCircuit(circuit.tree.levels.values());
  const devices = namedDevices(circuit, flat, conditions, (path) => numberOf(`d:${path}W`));
  const nodes = conditions.names.flatMap((id) => (id.startsWith('n:') ? [id.slice(2)] : []));
  let outside: OutsideTable | undefined;
  let notSearched: UntriedReason | undefined;
  let gap: ProofGap | undefined;
  let near: readonly number[] = [];
  let inRegions: InRegions | undefined;
  let earlier: string | undefined;
  const direction = directionBy(devices, {
    isOpen: isOpenAt(new Set(nodes)),
    isSized,
    gap: () => gap,
    allows: () => {
      const all = isCutShort ? undefined : partsLeft(conditions.problem, proof, SOME);
      if (all && !all.parts.length) return all.isAll ? false : undefined;
      const [first] = members.keys();
      const regions = members.size === 1 ? regionsIn(circuit) : undefined;
      if (regions?.size && isSomeLeft(conditions.inRegions(regions), proof) === false) {
        const { parts } = all ?? partsLeft(conditions.problem, proof, SOME);
        inRegions = onlyInRegions(conditions, devices, regions, parts, first);
        return false;
      }
      if (!all) return undefined;
      near = all.parts.flatMap((part) => conditions.valueAt(first, middleOf(part)) ?? []);
      // The search showed that the tables as they are hold nothing where each transistor is inside its table and conducts
      // as it is drawn. They can already hold a solution elsewhere.
      const asTheyAre = problemWith(true, false);
      if ('why' in asTheyAre) return undefined;
      const places = partsLeft(asTheyAre.problem, proof, MANY).parts.map(middleOf);
      outside = outsideAt(devices, places);
      const turned = againstAt(devices, places, PROOF.narrow);
      if (turned !== undefined) notSearched = { kind: 'turned', ...turnedAt(circuit.tree, turned) };
      earlier = movedAt(ctx, new Set([...names, ...later]), asTheyAre, places);
      if (outside || notSearched || earlier !== undefined) return undefined;
      const inside = problemWith(false);
      if ('why' in inside) return undefined;
      const { parts, isAll } = partsLeft(inside.problem, proof, SOME);
      if (!parts.length && isAll) outside = outsideAt(devices, all.parts.map(middleOf));
      const past = partsLeft(inside.pastFirstStep(), proof, SOME).parts;
      if (!past.length) gap = belowFirstStep(devices, parts);
      else near = past.flatMap((part) => inside.valueAt(first, middleOf(part)) ?? []);
      return parts.length ? true : undefined;
    },
  });
  const unreached = unreachedIn(circuit, devices, bounds.of);
  if (unreached && !direction?.shown) return { unreached };
  if (outside) return { outside };
  if (notSearched) return { notSearched };
  if (earlier !== undefined) return { earlier };
  const widths = conditions.names.flatMap((id) => {
    const { kind, path, name } = partsOf(id);
    return kind === 'device' && name === 'W' ? [blockPath(path)] : [];
  });
  return {
    direction: direction?.shown && inRegions ? { ...direction, inRegions } : direction,
    ...(near.length ? { near } : {}),
    ...(widths.length ? { widths: { devices: widths, range: WIDTHS } } : {}),
  };
}

/** What the stated `regions` rule out together, where the proof leaves the `parts` without them. Where a transistor can be
 *  in its region in one of the parts, its region alone does not rule out everything, so the proof is not asked again. */
function onlyInRegions(
  conditions: Conditions,
  devices: readonly NamedDevice[],
  regions: ReadonlyMap<string, Region>,
  parts: readonly Box[],
  first: string,
): InRegions {
  const isEnough = (path: string, region: Region): boolean => {
    const problem = conditions.inRegions(new Map([[path, region]]));
    const isNoneIn = (values: Problem['values']): boolean =>
      isSomeLeft({ ...problem, values }, IN_REGIONS) === false;
    const within = ({ low, high }: Box) =>
      problem.values.map((v, i) => ({ ...v, low: low[i], high: high[i] }));
    return parts.every((part) => isNoneIn(within(part))) && isNoneIn(problem.values);
  };
  const enough = new Map([...regions].filter(([path, region]) => isEnough(path, region)));
  // The place is known to this width. So a voltage that is closer to zero is 0 V, and V_DSAT is read across the width.
  const by = PROOF.narrow;
  const knownPart = (volts: number): number => (Math.abs(volts) < by ? 0 : volts);
  const [at] = parts.map(middleOf);
  const outside = devices.flatMap(({ path, device, voltsAt, vdsatIn }): OutOfRegion[] => {
    const region = enough.get(path);
    if (!region) return [];
    if (!at) return [{ device, region }];
    const vds = knownPart(voltsAt(at)[0]);
    const [least, most] = vdsatIn({ low: at.map((x) => x - by), high: at.map((x) => x + by) });
    const vdsat = (least + most) / 2;
    return [{ device, region, vds, ...(Number.isFinite(vdsat) ? { vdsat } : {}) }];
  });
  const x = at && conditions.valueAt(first, at);
  const isNode = partsOf(first).kind === 'node';
  return { outside, ...(x === undefined ? {} : { at: isNode ? knownPart(x) : x }) };
}

/** The range that the sources leave the nodes (StatedCircuit). A node can be held at a voltage that a table gives. Its
 *  value counts as known where it lies inside the other sources by more than any table is off. */
function rangeWithCalculated(
  ctx: SolveContext,
  numberOf: (id: string) => number | undefined,
): Pick<StatedCircuit, 'range' | 'isOpenAt'> {
  const { circuit } = ctx.run;
  const stated = statedCircuit(circuit);
  const flat = flatCircuit(circuit.tree.levels.values());
  const held = new Map<string, number>();
  const pass = evaluate(ctx);
  const known = [0, ...flat.levels.flatMap(({ wire }) => numberOf(nodeId(wire)) ?? [])];
  const [low, high] = [Math.min(...known) + INSIDE, Math.max(...known) - INSIDE];
  for (const { wire } of flat.levels) {
    const v = voltageIn(pass, wire) ?? NaN;
    if (v > low && v < high) held.set(nodeId(wire), v);
  }
  if (!held.size) return stated;
  const range = sourceRange(circuit, flat, (id) => numberOf(id) ?? held.get(id));
  return range
    ? {
        range: [range.low, range.high],
        isOpenAt: (nodes) => !!range.open.size && stated.isOpenAt(nodes),
      }
    : stated;
}

/** The range that the sources leave the nodes where `numberOf` gives what is known. */
function sourcesAround(
  circuit: Circuit,
  numberOf: (id: string) => number | undefined,
): Pick<SourceRange, 'low' | 'high'> {
  const flat = flatCircuit(circuit.tree.levels.values());
  const range = sourceRange(circuit, flat, numberOf);
  if (range) return range;
  const known = [0, ...flat.levels.flatMap(({ wire }) => numberOf(nodeId(wire)) ?? [])];
  return { low: Math.min(...known), high: Math.max(...known) };
}

/** The region that each transistor has to be in, by its path. No region describes a switch that is off. */
const regionsIn = ({ levels }: Circuit): ReadonlyMap<string, Region> =>
  new Map(
    [...levels].flatMap(([path, { line }]): [string, Region][] => {
      const region = line && !line.diode && !isSwitch(line) && regionRequirement(line)?.region;
      return region === 'saturation' || region === 'triode' ? [[path, region]] : [];
    }),
  );

/** The quantity of a transistor that its table does not reach beside another one at any voltage, where the circuit has to
 *  meet two (TransistorLine.met). `of` is between which values each quantity is. */
function unreachedIn(
  { levels }: Circuit,
  devices: readonly NamedDevice[],
  of: (id: string) => Range,
): NoPointData['unreached'] {
  for (const { path, device, table } of devices) {
    const { met = [] } = levels.get(path)?.line ?? {};
    const [L, ...values] = ['L', ...met].map((q) => {
      const [least, most] = of(`d:${path}${q}`);
      return least === most ? least : NaN;
    });
    if (met.length < 2 || ![L, ...values].every(Number.isFinite)) continue;
    const reach = reachOf(
      table,
      L,
      met.map((q, i) => [q, values[i]]),
    );
    if (reach.asked < reach.held[0] || reach.asked > reach.held[1]) return { device, ...reach };
  }
  return undefined;
}

/** A param with a value that has another one at one of the places `at`, apart from the params `open`. */
function movedAt(
  ctx: SolveContext,
  open: ReadonlySet<string>,
  { valueAt }: Pick<Conditions, 'valueAt'>,
  at: readonly Float64Array[],
): string | undefined {
  const isMoved = (name: string): boolean => {
    const id = countedAs(ctx.run.circuit, name);
    const found = ctx.at[name];
    const near = 2 * PROOF.narrow * (nodeOfName(name) === undefined ? Math.abs(found) : 1);
    return at.some((place) => Math.abs((valueAt(id, place) ?? found) - found) > near);
  };
  return [...ctx.unknowns.keys()].find(
    (name) => !open.has(name) && name in ctx.at && isMoved(name),
  );
}

/** That each of the `places` reaches below the first stored V_DS of a transistor, where its table does not show its
 *  error. */
function belowFirstStep(
  devices: readonly NamedDevice[],
  places: readonly Box[],
): ProofGap | undefined {
  const below = places.map((place) => {
    const at = middleOf(place);
    return devices.find(({ table, voltsAt }) => {
      const first = firstVdsOf(table);
      return first > 0 && Math.abs(voltsAt(at)[0]) < first + PROOF.narrow;
    });
  });
  const [first] = below;
  if (!first || below.includes(undefined)) return undefined;
  const { device, table } = first;
  return { why: 'first-step', axis: 'vds', step: firstVdsOf(table), devices: [device] };
}
