// Finds values of a sheet that depend on one another, all at once. It reads what is known of the circuit from its
// last calculation, writes the conditions on the values (conditions.ts), and lists every set of values that meets
// all of them (cut.ts). Pure; zero DOM.

import { nodeOfName } from '../expr';
import { reachOf } from '../lookup';
import type { OutsideTable } from '../types';
import { turnedAt } from './against';
import { asStated, type Circuit } from './circuit';
import { conditionsOf, WIDTHS, type ConditionDevice, type NoConditions } from './conditions';
import {
  farthestOf,
  farthestOutside,
  firstVdsOf,
  largestIn,
  waysOf,
  type SizedTransistor,
} from './currentspan';
import { partsLeft, solutionsOf, type Box, type CutOptions } from './cut';
import { boundsIn } from './directions';
import { flatCircuit, polarityOf, wireAt } from './flat';
import { readersIn } from './graph';
import { isLine, type LinedSheet } from './lines';
import { partsOf } from './meaning';
import type { ProofGap, UntriedReason } from './proof';
import type { PointVoltages } from './severalpoints';
import { directionBy } from './sizedvoltages';
import { evaluate, readsSome, type SolveContext, type Unknown } from './solvecontext';
import type { Range } from './span';
import { statedCircuit } from './statedcircuit';
import type { NoPointData } from './states';
import { blockPath, type Limits } from './types';
import { nodeId } from './voltages';

/** A node voltage is narrow at 20 µV, and a W at the same part of its logarithm (conditions.ts). The search stops at
 *  a number of readings and never after a time, so every computer gives the same answer. */
const CUT: CutOptions = { narrow: 20e-6, finest: 1e-8, most: 400_000 };

/** How far around a value its range goes, as a part of the value, or in volts for a voltage. Rounding moves a value
 *  by less. */
const AROUND = 1e-9;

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
}

/** What was found on each circuit, by everything that the search reads beside the circuit. A run that calculates each
 *  of several designs reads the same again. */
const SEARCHED = new WeakMap<Circuit, Map<string, FoundTogether>>();

/** The unknown of the count that a param stands for. A param without a range is in no search, and it has one too. */
function countedAs({ run }: SolveContext, id: string): string {
  const { path, name } = partsOf(`p:${id}`);
  const level = run.circuit.tree.levels.get(path);
  const node = nodeOfName(name);
  return node !== undefined && level ? nodeId(wireAt(level, node)) : `p:${id}`;
}

/** Some params that are found together, by the unknowns of the count that they stand for. */
interface Group {
  readonly members: ReadonlyMap<string, Unknown>;
  /** The unknowns that move with them. */
  readonly moves: ReadonlySet<string>;
  /** The others that wait for a param that is still to be found. */
  readonly waits: ReadonlySet<string>;
}

function groupOf(ctx: SolveContext, names: readonly string[], later: readonly string[]): Group {
  const readers = readersIn(ctx.run.circuit.graph);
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
    names.map((name) => [countedAs(ctx, name), ctx.unknowns.get(name)!] as const),
  );
  const asParams = (of: readonly string[]): string[] => of.map((name) => `p:${name}`);
  const moves = behind([...asParams(names), ...members.keys()]);
  const waits = behind(asParams(later));
  for (const id of moves) waits.delete(id);
  for (const name of later) waits.add(countedAs(ctx, name));
  return { members, moves, waits };
}

/** The ranges that a search runs over. */
export interface SearchRanges {
  readonly of: (u: Unknown) => Range;
  /** The typed ranges of the params that are calculated from the ones to find, where they count too. */
  readonly calculated?: ReadonlyMap<string, Range>;
  /** Other unknowns of the count that have to be in a range at the same time. Without an end, the range goes on as far
   *  as the tables. */
  readonly also?: ReadonlyMap<string, Limits>;
}

/** The values that the designer accepts for the params `names` and for what is calculated from them. */
export const acceptedWith = (ctx: SolveContext, names: readonly string[]): SearchRanges => ({
  of: ({ lo, hi }) => [lo, hi],
  calculated: typedWith(ctx, names),
});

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
): FoundTogether | NoConditions {
  const { circuit } = ctx.run;
  const pass = evaluate(ctx);
  const { cell } = pass.of.order;
  const { members, moves, waits } = groupOf(ctx, names, later);
  const numberOf = (id: string): number | undefined => {
    if (moves.has(id) || waits.has(id)) return undefined;
    // What a line states has its number also where its transistor has none yet.
    for (const key of [id, id.replace(/^d:/, 's:')]) {
      const x = pass.values[cell.get(key) ?? -1];
      if (x !== undefined) return x;
    }
    return undefined;
  };
  const numbers = [...circuit.graph.unknowns].map(({ id }) => [id, numberOf(id)] as const);
  let before = SEARCHED.get(circuit);
  if (!before) SEARCHED.set(circuit, (before = new Map()));
  const searched = [...[...members.values()].map(ranges.of), ...(ranges.calculated ?? [])];
  const key = [names, later, [...(without ?? [])], searched, numbers.map(([, x]) => x)].join('|');
  const known = before.get(key);
  if (known) return known;
  const voltages = numbers.flatMap(([id, x]) => (id.startsWith('n:') ? (x ?? []) : []));
  const [low, high] = [Math.min(0, ...voltages), Math.max(0, ...voltages)];
  const past = pastSources(circuit);
  const conditions = conditionsOf(circuit, [...members.keys()], {
    numberOf,
    isOut: (id) => waits.has(id),
    rangeOf: (id) => {
      const u = members.get(id);
      return u ? ranges.of(u) : ranges.calculated?.get(id);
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
          const at = conditions.valueAt(id, values);
          const by = AROUND * (nodeOfName(p.name) === undefined ? Math.abs(at) : 1);
          return [name, { at, low: at - by, high: at + by }];
        }),
      ),
  );
  const order = [...names].sort();
  points.sort((a, b) => {
    const name = order.find((x) => a.get(x)!.at !== b.get(x)!.at);
    return name === undefined ? 0 : a.get(name)!.at - b.get(name)!.at;
  });
  const out = { points, isAll };
  before.set(key, out);
  return out;
}

/** A transistor in the conditions, with its name and its channel. */
interface NamedDevice extends ConditionDevice, Pick<SizedTransistor, 'switch' | 'bothWays'> {
  readonly device: string;
  readonly polarity: 'n' | 'p';
}

/** The width to which the ranges are cut for a proof. The error of a table moves a voltage by about as much. */
const PROOF: Pick<CutOptions, 'narrow' | 'most'> = { narrow: 1e-3, most: 400_000 };

/** The most places that a proof reads. The first ones can be on the end of a table. */
const SOME = 8;
/** The same where one place of another kind among them counts. */
const MANY = 64;

/**
 * What a failed search for params together (valuesTogether) shows. They have no values with the error of the tables
 * either, or this error can give them some, or they can have some where a transistor is outside its table or conducts
 * against its drawing.
 *
 * Everything that a table gave is open again here, with its error. So the voltages that were found before are among
 * the values to find. The direction of a current counts only where the typed values show it. Empty where a param is no
 * node voltage, because only its typed range was tried. With `ranges`, it is the same about these ranges. `most` limits
 * the readings of each of its searches.
 */
export function noneTogether(
  ctx: SolveContext,
  names: readonly string[],
  later: readonly string[],
  ranges?: SearchRanges,
  { most = PROOF.most }: Partial<Pick<CutOptions, 'most'>> = {},
): Pick<NoPointData, 'direction' | 'outside' | 'untried' | 'widths' | 'unreached'> {
  const proof = { ...PROOF, most };
  const { circuit } = ctx.run;
  const { members, waits } = groupOf(ctx, names, later);
  if (!ranges && [...members.values()].some(({ p }) => nodeOfName(p.name) === undefined)) return {};
  const { isSized, isOpenAt, range } = statedCircuit(circuit);
  const past = pastSources(circuit);
  const bounds = boundsIn(circuit);
  const problemWith = (hasOutside: boolean, hasError = true) =>
    conditionsOf(circuit, [...members.keys(), ...(ranges?.also?.keys() ?? [])], {
      numberOf: (id) => {
        const [least, most] = bounds.of(id);
        return least === most ? least : undefined;
      },
      isOut: (id) => waits.has(id),
      rangeOf: (id) => {
        const u = members.get(id);
        const also = ranges?.also?.get(id);
        if (also) return [also.min ?? range[0] - past, also.max ?? range[1] + past];
        if (ranges) return u ? ranges.of(u) : ranges.calculated?.get(id);
        return u && (u.beyond ?? range);
      },
      nodeRange: (isGate) => (isGate ? [range[0] - past, range[1] + past] : range),
      currentIn: bounds.of,
      proof: { hasOutside, hasError },
    });
  const conditions = problemWith(true);
  if ('why' in conditions) return {};
  const devices = flatCircuit(circuit.tree.levels.values()).devices.flatMap((device) => {
    const read = conditions.devices.find(({ path }) => path === device.at.path);
    const { name, on } = device;
    return read
      ? [
          {
            ...{ ...read, device: name, polarity: polarityOf(device), bodyOnSource: on.b === on.s },
            ...waysOf(device.line),
          },
        ]
      : [];
  });
  const nodes = conditions.names.flatMap((id) => (id.startsWith('n:') ? [id.slice(2)] : []));
  let outside: OutsideTable | undefined;
  let untried: UntriedReason | undefined;
  let gap: ProofGap | undefined;
  const direction = directionBy(devices, {
    isOpen: isOpenAt(new Set(nodes)),
    isSized,
    gap: () => gap,
    allows: () => {
      const all = partsLeft(conditions.problem, proof, SOME);
      if (!all.parts.length) return all.isAll ? false : undefined;
      // The search showed that the tables as they are hold nothing where each transistor is inside its table and conducts
      // as it is drawn. They can already hold a solution elsewhere.
      const asTheyAre = problemWith(true, false);
      if ('why' in asTheyAre) return undefined;
      const now = partsLeft(asTheyAre.problem, proof, MANY);
      // A value that was searched for alone can have another solution, which gives a voltage inside.
      if (ranges?.also && now.parts.length && !isAtEnd(ctx, ranges.also)) return undefined;
      outside = outsideAt(devices, now.parts);
      const turned = turnedIn(devices, now.parts);
      if (turned !== undefined) untried = { kind: 'turned', ...turnedAt(circuit.tree, turned) };
      if (outside || untried) return undefined;
      const inside = problemWith(false);
      if ('why' in inside) return undefined;
      const { parts, isAll } = partsLeft(inside.problem, proof, SOME);
      if (!parts.length && isAll) outside = outsideAt(devices, all.parts);
      gap = belowFirstStep(devices, parts);
      return parts.length ? true : undefined;
    },
  });
  const unreached = unreachedIn(circuit, devices, bounds.of);
  if (unreached && !direction?.shown) return { unreached };
  if (outside) return { outside };
  if (untried) return { untried };
  const widths = conditions.names.flatMap((id) => {
    const { kind, path, name } = partsOf(id);
    return kind === 'device' && name === 'W' ? [blockPath(path)] : [];
  });
  return { direction, ...(widths.length ? { widths: { devices: widths, range: WIDTHS } } : {}) };
}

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

/** Whether each of some unknowns is so close to an end of its range that a proof still holds it for one inside. */
function isAtEnd(ctx: SolveContext, ranges: ReadonlyMap<string, Limits>): boolean {
  const { values, of } = evaluate(ctx);
  return [...ranges].every(([id, { min = -Infinity, max = Infinity }]) => {
    const x = values[of.order.cell.get(id)!] ?? NaN;
    return Math.min(Math.abs(x - min), Math.abs(x - max)) < 2 * PROOF.narrow;
  });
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

/** A transistor that conducts against its drawing at one of the `places`, by its path. */
const turnedIn = (devices: readonly NamedDevice[], places: readonly Box[]): string | undefined => {
  for (const at of places.map(middleOf))
    for (const { device, polarity, voltsAt, bothWays, ...of } of devices) {
      const vds = (polarity === 'p' ? -1 : 1) * voltsAt(at)[0];
      if (!bothWays && !of.switch && vds < -PROOF.narrow) return device;
    }
  return undefined;
};

const middleOf = ({ low, high }: Box): Float64Array => low.map((x, i) => (x + high[i]) / 2);

/** The voltage of a transistor that lies the farthest outside its table in the middle of one of the `places`. */
const outsideAt = (
  devices: readonly NamedDevice[],
  places: readonly Box[],
): OutsideTable | undefined =>
  farthestOf(
    places.flatMap((place) => {
      const at = middleOf(place);
      return devices.flatMap(({ device, voltsAt, ...of }): OutsideTable[] => {
        const way = of.polarity === 'p' ? -1 : 1;
        const [vds, vsb, vgs] = voltsAt(at).map((v) => way * v);
        const read = farthestOutside({ ...of, W: 1 }, { d: vds, g: vgs, s: 0, b: -vsb });
        return read ? [{ device, ...read }] : [];
      });
    }),
  );
