// The searched voltages of a sheet that follow from known sizes. Each one is the voltage of a node around
// which every transistor has a known width and length. They are found together, as the operating points of
// that circuit, and not one after another. Kirchhoff's current law and the tables are the conditions on them
// (conditions.ts), and the ranges of the node voltages are cut until only the solutions are left (cut.ts).
//
// What a search finds besides a voltage, such as a current or a resistance, stays out, and so does each
// voltage that waits for such a value. Pure; zero DOM.

import type { OutsideTable } from '../types';
import { Calculation } from './calculate';
import { isSimplified, type Circuit } from './circuit';
import {
  conditionsOf,
  countedAs,
  CUT,
  LEFT,
  SOME,
  type ConditionDevice,
  type Conditions,
} from './conditions';
import { isVoltageIn, type Known } from './unknowns';
import { componentId } from './currents';
import {
  farthestOf,
  farthestOutside,
  isAgainst,
  lackingAxis,
  waysOf,
  type LimitsBy,
  type Range,
  type SizedTransistor,
} from './currentspan';
import { VOLTAGES } from './devicespan';
import { partsLeft, solutionsOf, type Box, type Solutions } from './cut';
import { drivenPorts, flatCircuit, polarityOf, type FlatCircuit, type FlatElement } from './flat';
import { givenBy, reach, readersIn, solvedReadBy } from './graph';
import { insteadOf } from './halves';
import type { LinedSheet } from './lines';
import { partsOf } from './meaning';
import type { ProofGap, TableErrorReason } from './proof';
import { apartAt, inOrder, type PointVoltage, type PointVoltages } from './severalpoints';
import { sourceNodes, sourceRange, valueOfComponent, type SourceRange } from './sources';
import type { NoPointDirection } from './states';
import { statedCircuit } from './statedcircuit';
import { foundInputs } from './supplies';
import { shiftsOfSized, type SizedLength } from './tableshift';
import { GROUND, nodesOn, type DeviceNodes } from './types';
import { nodeId } from './voltages';

type Carries = NonNullable<Known['carries']>;

/** The limits of the currents on the tables as they are. */
type TableLimits = Exclude<LimitsBy, 'with-error'>;

/** The operating points of a sheet with the searched voltages that they give. */
export interface SizedVoltages {
  /** For each operating point, the value of each of these voltages, by its path. */
  readonly points: readonly PointVoltages[];
  /** Every range was tried. If not, there can be more points. */
  readonly isAll: boolean;
  /** At some place the currents of a table jump over their balance. One of them is not zero at V_DS = 0. */
  readonly isJump: boolean;
}

/** The operating point of a sheet that has exactly one. Undefined too where not every range was tried, because
 *  there can be others. */
export const onlyPoint = (found: SizedVoltages | undefined): PointVoltages | undefined =>
  found?.isAll && found.points.length === 1 ? found.points[0] : undefined;

/** Every operating point as far as the searched values `among` need it, or undefined where none of them is a
 *  voltage that follows from known sizes. With the limits `in-table`, only those at which each transistor is inside
 *  its table, also beyond the sources. */
export function sizedVoltages(
  circuit: Circuit,
  among: readonly string[],
  limitsBy?: TableLimits,
): SizedVoltages | undefined {
  const of = openedFor(circuit, among, limitsBy);
  return of?.partFor(of.names).solutions();
}

/**
 * The searched node voltages for which nothing looks for every operating point (sizedVoltages), although each
 * transistor has a known width and length.
 *
 * A voltage that waits for another kind of value to find is not among them. Neither is one of a simplified circuit,
 * which gives no verdict.
 */
export function uncheckedIn(circuit: Circuit, among: readonly string[]): readonly string[] {
  if (!among.length || isSimplified(circuit)) return [];
  const checked = new Set(openedFor(circuit, among)?.names);
  const waitsOnlyForVoltages = (name: string): boolean =>
    [...reach([name], (x) => solvedReadBy(circuit.graph, x))].every((x) => isVoltageIn(circuit, x));
  const left = among.filter((name) => !checked.has(name) && waitsOnlyForVoltages(name));
  if (!left.length) return [];
  return isSized(circuit) ? left : [];
}

/** Whether several solutions are designs, and no operating points of one circuit. They are where a voltage that differs
 *  between them gives a size, the value of a component or an input, because this then differs too. */
export function areDesigns(circuit: Circuit, points: readonly PointVoltages[]): boolean {
  if (points.length < 2) return false;
  const { choices, readBy } = fixedOf(circuit);
  return [...readBy(apartAt(points).map((name) => `p:${name}`))].some((id) => choices.has(id));
}

/** Whether each transistor has a known width and length before any search. */
export function isSized(circuit: Circuit): boolean {
  const { flat, numberOf } = fixedOf(circuit);
  return flat.devices.every(({ at: { path } }) =>
    ['L', 'W'].every((q) => numberOf(`d:${path}${q}`) !== undefined),
  );
}

/** The only operating point where a node can lie beyond the sources too, and an ideal current source that would have
 *  less than 0 V across it there. */
export function pointBeyond(circuit: Circuit, among: readonly string[]) {
  const of = openedFor(circuit, among, 'in-table');
  if (!of) return undefined;
  const { conditions, solutions } = of.partFor(of.names);
  const values = onlyPoint(solutions());
  if (!values) return undefined;
  const place = solutions().places.get(values)!;
  const { flat, numberOf } = fixedOf(circuit);
  const voltageOf = (w: string): number | undefined =>
    w === GROUND ? 0 : conditions.valueAt(nodeId(w), place);
  const source = flat.elements.find((e) => {
    if (e.element.kind !== 'I') return false;
    const ends = sourceNodes(flat, e, numberOf(componentId(e)), voltageOf) ?? [];
    const [high = NaN, low = NaN] = ends.map(voltageOf);
    return high < low;
  });
  return { values, source };
}

/** A part of a circuit that has no operating point, with all that it depends on. */
export interface NonePart {
  /** The names of its values. */
  readonly names: readonly string[];
  readonly devices: readonly NamedDevice[];
  /** The nodes at them. */
  readonly nodes: ReadonlySet<string>;
  /** The part has none where each transistor is inside its table. This voltage of a transistor lies outside its
   *  table at a place where a solution is not ruled out. */
  readonly outside?: OutsideTable;
}

/** The parts of a circuit that has no operating point, each by itself. */
export interface SizedParts {
  /** The values that have exactly one solution without the others. */
  readonly found: PointVoltages;
  /** Each part that has no solution, although every part that it depends on has one. */
  readonly none: readonly NonePart[];
  /** The range that every voltage was looked for in. */
  readonly range: Range;
}

/** Which parts of a circuit have no operating point, where the whole has none or not every range was tried
 *  (sizedVoltages). */
export function sizedParts(circuit: Circuit, among: readonly string[]): SizedParts | undefined {
  const of = openedFor(circuit, among);
  if (!of) return undefined;
  const found = new Map<string, PointVoltage>();
  const none: (NonePart & { readonly values: readonly string[] })[] = [];
  const add = ({ names, conditions, devices, solutions }: Part, carries: Carries): void => {
    const values = conditions.names;
    if (none.some((other) => other.values.every((x) => values.includes(x)))) return;
    const { points, isAll } = solutions();
    const only = onlyPoint(solutions());
    for (const [name, value] of only ?? []) found.set(name, value);
    const outside = isAll ? undefined : outsideOf(circuit, among, names, carries);
    if (!outside && !(isAll && !points.length)) return;
    // Without the voltage at the end of the table, some of the others can still follow.
    if (outside) {
      const alone = names.flatMap((name) => [
        ...(onlyPoint(of.partFor([name], 'none').solutions()) ?? []),
      ]);
      if (alone.length < names.length) for (const [name, value] of alone) found.set(name, value);
    }
    let left = names.filter((name) => !found.has(name));
    // Where all of them follow, the voltage that has none is not among them. They are then no part of any solution.
    if (!left.length) {
      left = [...names];
      for (const name of names) found.delete(name);
    }
    const nodes = new Set(devices.flatMap(({ on }) => nodesOn(on)));
    none.push({ names: left, values, devices, nodes, ...(outside ? { outside } : {}) });
  };
  // Where a part has a solution by itself, a transistor beside it can still have none that carries its current.
  for (const carries of ['own', 'all'] as const) {
    const parts = new Map<string, string[]>();
    for (const name of of.names) {
      const { conditions, devices } = of.partFor([name], carries);
      const key = [...conditions.names, ...devices.map(({ path }) => path)].sort().join(' ');
      parts.set(key, [...(parts.get(key) ?? []), name]);
    }
    const inOrder = [...parts.values()]
      .map((names) => of.partFor(names, carries))
      .sort((a, b) => a.conditions.names.length - b.conditions.names.length);
    for (const part of inOrder) add(part, carries);
  }
  return { found, none, range: of.range };
}

/** The voltage of a transistor that is outside its table at a place where a part can have a solution, if the part has
 *  none where each transistor is inside its table. */
function outsideOf(
  circuit: Circuit,
  among: readonly string[],
  names: readonly string[],
  carries: Carries,
): OutsideTable | undefined {
  const partBy = (limitsBy: TableLimits): Part | undefined =>
    openedFor(circuit, among, limitsBy)?.partFor(names, carries);
  const inTable = partBy('in-table')?.solutions();
  return inTable?.isAll && !inTable.points.length ? outsideLeft(partBy('table')!) : undefined;
}

/** The voltage of a transistor that is outside its table at a place where the circuit can have an operating point
 *  besides those at which each transistor is inside its table. */
export function beyondTables(
  circuit: Circuit,
  among: readonly string[],
): { readonly outside?: OutsideTable } {
  const of = openedFor(circuit, among)!;
  const outside = outsideLeft(of.partFor(of.names));
  return outside ? { outside } : {};
}

/** The voltage of a transistor that lies the farthest outside its table at some places that can't be removed. */
const outsideLeft = ({ conditions: { problem }, devices }: Part): OutsideTable | undefined =>
  outsideAt(devices, partsLeft(problem, LEFT, SOME).parts.map(middleOf));

/**
 * Why a sheet has no numbers at one of the operating points that sizedVoltages gives: the voltage of a transistor that
 * is outside its table there, and the searched voltages that depend on this transistor. Undefined where there is no
 * such transistor. One that conducts backward does not count, because the search of one voltage after another can prove
 * that the sheet has no design then.
 */
export function outsideAtPoint(
  circuit: Circuit,
  among: readonly string[],
  point: PointVoltages,
):
  | { readonly names: readonly string[]; readonly outside: OutsideTable; readonly range: Range }
  | undefined {
  const of = openedFor(circuit, among);
  if (!of) return undefined;
  const { solutions, devices } = of.partFor(of.names);
  const isPoint = (p: PointVoltages): boolean =>
    [...p].every(([name, { at }]) => at === point.get(name)?.at);
  const place = [...solutions().places].find(([p]) => isPoint(p))?.[1];
  if (!place) return undefined;
  const past = of.names.flatMap((name) => {
    const own = new Set(of.partFor([name], 'own').devices.map(({ device }) => device));
    const outside = outsideAt(
      devices.filter(({ device }) => own.has(device)),
      [place],
    );
    return outside ? [{ name, outside }] : [];
  });
  const farthest = farthestOf(past.map(({ outside }) => outside));
  return farthest && { names: past.map(({ name }) => name), outside: farthest, range: of.range };
}

/** A transistor whose table some conditions read, as it stands in the circuit. */
export interface NamedDevice
  extends
    ConditionDevice,
    Pick<SizedTransistor, 'polarity' | 'bodyOnSource' | 'switch' | 'bothWays'> {
  readonly device: string;
  readonly on: DeviceNodes;
  /** Its width, where the sheet gives one before the search. */
  readonly W?: number;
}

/** The transistors whose tables some conditions read. Where one half of a circuit stands for the other one too, they
 *  are those of both halves. */
export function namedDevices(
  { tree }: Circuit,
  { devices }: FlatCircuit,
  conditions: Conditions,
  widthOf: (path: string) => number | undefined = () => undefined,
): readonly NamedDevice[] {
  return devices.flatMap(({ name: device, at, on, line, ...rest }) => {
    const id = `d:${at.path}id`;
    const own = insteadOf(tree.same, id)?.id ?? id;
    const read = conditions.devices.find(({ path }) => `d:${path}id` === own);
    const W = read && widthOf(read.path);
    return read
      ? [
          {
            ...{ ...read, device, on, bodyOnSource: on.b === on.s, ...waysOf(line) },
            polarity: polarityOf({ name: device, at, on, line, ...rest }),
            ...(W === undefined ? {} : { W }),
          },
        ]
      : [];
  });
}

/** The nodes of a transistor at a solution, from its source. */
function nodesAt({ polarity, voltsAt }: NamedDevice, at: Float64Array) {
  const way = polarity === 'p' ? -1 : 1;
  const [vds, vsb, vgs] = voltsAt(at).map((v) => way * v);
  return { d: vds, g: vgs, s: 0, b: -vsb };
}

/** The voltage of a transistor that lies the farthest outside its table at one of the `places`. */
export const outsideAt = (
  devices: readonly NamedDevice[],
  places: readonly Float64Array[],
): OutsideTable | undefined =>
  farthestOf(
    places.flatMap((at) =>
      devices.flatMap((of): OutsideTable[] => {
        const read = farthestOutside({ W: 1, ...of }, nodesAt(of, at));
        return read ? [{ device: of.device, ...read }] : [];
      }),
    ),
  );

/** A transistor that conducts against its drawing at one of the `places`, with more than `least` volts across it. */
export const againstAt = (
  devices: readonly NamedDevice[],
  places: readonly Float64Array[],
  least: number,
): string | undefined =>
  places
    .flatMap((at) => devices.filter((of) => isAgainst({ W: 1, ...of }, nodesAt(of, at), least)))
    .at(0)?.device;

/** The middle of some ranges. */
export const middleOf = ({ low, high }: Box): Float64Array => low.map((x, i) => (x + high[i]) / 2);

/**
 * What the error of the tables says of a part that has no operating point on the tables as they are (sizedParts):
 * it still has none with the error, or the error can give it one.
 */
export function noneWithError(circuit: Circuit, { devices, nodes }: NonePart): NoPointDirection {
  const { required, unsized, isSized, isOpenAt, canHaveOne } = statedCircuit(circuit);
  // A width that follows from a table can be off with it.
  const [byTable] = [...unsized].find(([, at]) => at.some((w) => nodes.has(w))) ?? [];
  return directionBy(devices, {
    isOpen: isOpenAt(nodes),
    isSized,
    allows: () => canHaveOne(required, nodes),
    gap: () => (byTable === undefined ? undefined : { why: 'size', device: byTable }),
  });
}

/**
 * What the error of the tables says of values that have no solution on the tables as they are. `allows` tells whether
 * they can have one with the error. It is not asked where the circuit is open (`isOpen`), or where a table does not
 * show its error. After it, another `gap` can leave the answer open where they can have one.
 */
export function directionBy(
  devices: readonly Pick<NonePart['devices'][number], 'device' | 'table' | 'L' | 'bodyOnSource'>[],
  of: {
    readonly isOpen: boolean;
    readonly isSized: boolean;
    readonly allows: () => boolean | undefined;
    readonly gap: () => ProofGap | undefined;
  },
): NoPointDirection {
  const [noLimits = gapIn(devices, of.isOpen)] = shiftsOfSized(devices).gaps.verdict;
  const allows = noLimits ? undefined : of.allows();
  if (allows === false) return { shown: true };
  const gap = noLimits ?? of.gap() ?? (allows ? undefined : ({ why: 'limit' } as const));
  // A design can be simulated where no search is left for a size.
  return openByError(devices, gap ? { gap } : of.isSized ? { source: { simulate: 'design' } } : {});
}

/** That the error of the tables leaves open whether these transistors have an operating point. */
export const openByError = (
  devices: readonly SizedLength[],
  by: Pick<TableErrorReason, 'gap' | 'source'>,
): NoPointDirection => {
  const lengths = shiftsOfSized(devices).reads.filter(({ axis }) => axis === 'l');
  return { shown: false, reason: { kind: 'table-error', lengths, ...by } };
};

/** Why a circuit of known sizes can't be compared with the error of its tables. */
function gapIn(
  devices: readonly Pick<NonePart['devices'][number], 'device' | 'table' | 'bodyOnSource'>[],
  isOpen: boolean,
): ProofGap | undefined {
  for (const { device, table, bodyOnSource } of devices) {
    const axis = lackingAxis({ table, bodyOnSource });
    if (axis) return { why: 'no-axis', axis, device };
  }
  return isOpen ? { why: 'source' } : undefined;
}

/** The circuit in which some searched voltages are to be found. */
interface Opened {
  /** The voltages among them that follow from known sizes. */
  readonly names: readonly string[];
  readonly range: SourceRange;
  /** Some of them with only what they depend on. Another voltage can have no solution then. */
  readonly partFor: (names: readonly string[], carries?: Carries) => Part;
}

/** The conditions on some voltages. */
interface Part {
  readonly names: readonly string[];
  readonly conditions: Conditions;
  readonly devices: readonly NamedDevice[];
  /** The solutions, with the values to find at each point. They are found at the first call. */
  readonly solutions: () => SizedVoltages & {
    readonly places: ReadonlyMap<PointVoltages, Float64Array>;
  };
}

/** Whether two sets of conditions of a sheet are the same, although each was asked for other values of the sheet. */
const isAlike = (a: Conditions, b: Conditions): boolean =>
  a.problem.sums.length === b.problem.sums.length &&
  a.problem.terms.length === b.problem.terms.length &&
  a.names.length === b.names.length &&
  a.names.every((name) => b.names.includes(name));

const OPENED = new WeakMap<Circuit, Map<string, Opened | undefined>>();

/** The same circuit is asked for its points first, and then why some of its parts have none. */
function openedFor(
  circuit: Circuit,
  among: readonly string[],
  limitsBy: TableLimits = 'table',
): Opened | undefined {
  let known = OPENED.get(circuit);
  if (!known) OPENED.set(circuit, (known = new Map()));
  const key = [limitsBy, ...among].join(' ');
  if (!known.has(key)) {
    // The same voltages follow from the sizes within each kind of limits.
    const names = limitsBy === 'in-table' ? (openedFor(circuit, among)?.names ?? []) : among;
    known.set(key, opened(circuit, names, limitsBy));
  }
  return known.get(key);
}

/** A sheet before any of its searches. */
interface Fixed {
  readonly flat: FlatCircuit;
  /** The unknowns that the searches find. */
  readonly searched: readonly string[];
  /** Some of them, with everything that is calculated from them. */
  readonly readBy: (ids: readonly string[]) => ReadonlySet<string>;
  /** The number of an unknown that no search moves. The width that a table gives is one, so nothing is proved with these
   *  numbers. */
  readonly numberOf: (id: string) => number | undefined;
  /** What a design has besides its voltages and that waits for a search: the size of a transistor, the current of a
   *  component without a value, and the voltage of an input that no feedback loop holds. */
  readonly choices: ReadonlySet<string>;
}

const FIXED = new WeakMap<Circuit, Fixed>();

function fixedOf(circuit: Circuit): Fixed {
  let fixed = FIXED.get(circuit);
  if (!fixed) FIXED.set(circuit, (fixed = fixedIn(circuit)));
  return fixed;
}

/** The same where some typed values are open too, by their ids. */
export function fixedIn(circuit: Circuit, opened: readonly string[] = []): Fixed {
  const { graph, tree } = circuit;
  const readers = readersIn(graph);
  const searched = graph.relations.filter((r) => r.determines === null).map(givenBy);
  const readBy: Fixed['readBy'] = (ids) =>
    reach([...ids, ...ids.map((id) => countedAs(circuit, id.slice('p:'.length)))], (id) =>
      readers.get(id),
    );
  const moves = readBy([...searched, ...opened]);
  const calculation = new Calculation(circuit, { withheld: new Set(searched) });
  const numbers = calculation.numbersIn(calculation.run({}));
  const numberOf = (id: string): number | undefined => (moves.has(id) ? undefined : numbers(id));
  const flat = flatCircuit(tree.levels.values());
  const isUnvalued = (e: FlatElement): boolean =>
    e.element.kind !== 'V' && valueOfComponent(circuit, e, numberOf) === undefined;
  const sizes = flat.devices.flatMap(({ at: { path } }) => [`d:${path}W`, `d:${path}L`]);
  const driven = drivenPorts(flat);
  const inputs = foundInputs(circuit.top.at as LinedSheet).filter(({ wire }) => !driven.has(wire));
  const choices = new Set([
    ...sizes.filter((id) => numberOf(id) === undefined),
    ...flat.elements.filter(isUnvalued).map(componentId),
    ...inputs.map(({ wire }) => nodeId(wire)),
  ]);
  return { flat, searched, readBy, numberOf, choices };
}

function opened(
  circuit: Circuit,
  among: readonly string[],
  limitsBy: TableLimits,
): Opened | undefined {
  let names = isSimplified(circuit) ? [] : among.filter((name) => isVoltageIn(circuit, name));
  if (!names.length) return undefined;
  const { flat, searched, readBy, numberOf } = fixedOf(circuit);
  const range = flat.devices.length ? sourceRange(circuit, flat, numberOf) : undefined;
  if (!range) return undefined;
  const idOf = (name: string): string => countedAs(circuit, name);
  const widthOf = (path: string): number | undefined => numberOf(`d:${path}W`);
  /** Whether Kirchhoff's current law in a circuit of known sizes reads an unknown. Another quantity of a transistor
   *  stands for a target, such as a gm that the sheet asks for, and a later search goes for that. */
  const isOfCircuit = (id: string): boolean => {
    const { kind, path, name } = partsOf(id);
    if (kind === 'device') return VOLTAGES.has(name) || (name === 'id' && widthOf(path)! > 0);
    return kind !== 'capacitance';
  };
  /** The conditions on some voltages, where nothing is known of what waits for a value besides `left`. */
  const conditionsWith = (left: readonly string[]) => {
    const waits = readBy(searched.filter((id) => !left.includes(id.slice('p:'.length))));
    const { low, high, past } = range;
    return (names: readonly string[], carries: Carries = 'all') =>
      conditionsOf(circuit, names.map(idOf), {
        numberOf,
        isOut: (id) => waits.has(id),
        rangeOf: () => undefined,
        carries,
        nodeRange: (isGate) => {
          const by = (limitsBy === 'in-table' ? past : 0) + (isGate ? past : 0);
          return [low - by, high + by];
        },
        ...(limitsBy === 'in-table' ? {} : { proof: { hasOutside: true, hasError: false } }),
      });
  };
  const solvedBy = new Map<Conditions, Solutions>();
  while (names.length) {
    const conditionsFor = conditionsWith(names);
    const all = conditionsFor(names);
    /** Whether a voltage follows from other voltages and from the currents of transistors of known width alone. */
    const isGiven = (name: string): boolean => {
      const by = 'why' in all ? conditionsFor([name]) : all;
      if ('why' in by) return false;
      const { unknowns, values, devices, isStraight } = by.behind([idOf(name)]);
      return (
        isStraight &&
        values.every((id) => partsOf(id).kind === 'node') &&
        [...unknowns].every(isOfCircuit) &&
        [...devices].every((x) => widthOf(x)! > 0)
      );
    };
    const given = names.filter(isGiven);
    if (given.length === names.length) {
      if ('why' in all) return undefined;
      const keyOf = (of: readonly string[], carries: Carries): string =>
        [carries, ...[...of].sort()].join(' ');
      const parts = new Map([[keyOf(names, 'all'), partOf(all, names)]]);
      const known = [all];
      const partFor: Opened['partFor'] = (of, carries = 'all') => {
        const key = keyOf(of, carries);
        let part = parts.get(key);
        if (!part) {
          const own = conditionsFor(of, carries);
          const conditions = 'why' in own ? all : (known.find((x) => isAlike(own, x)) ?? own);
          if (conditions === own) known.push(own);
          part = partOf(conditions, of);
          parts.set(key, part);
        }
        return part;
      };
      return { names, range, partFor };
    }
    // What waits for a value that is left out is left out too.
    names = given;
  }
  return undefined;

  function partOf(conditions: Conditions, names: readonly string[]): Part {
    let solutions: ReturnType<Part['solutions']> | undefined;
    const solved = (): ReturnType<Part['solutions']> => {
      let all = solvedBy.get(conditions);
      if (!all) solvedBy.set(conditions, (all = solutionsOf(conditions.problem, CUT)));
      const { found, isAll, isJump } = all;
      const places = new Map(
        found.map(({ values, around }): [PointVoltages, Float64Array] => {
          const valueOf = (name: string): PointVoltage => {
            const [low, high] = conditions.rangeIn(idOf(name), around);
            return { at: conditions.valueAt(idOf(name), values)!, low, high };
          };
          return [new Map(names.map((name) => [name, valueOf(name)])), values];
        }),
      );
      return { points: inOrder([...places.keys()]), isAll, isJump, places };
    };
    return {
      names,
      conditions,
      devices: namedDevices(circuit, flat, conditions, widthOf),
      solutions: () => (solutions ??= solved()),
    };
  }
}
