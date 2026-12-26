// The searched voltages of a sheet that follow from known sizes. Each one is the voltage of a node around
// which every transistor has a known width and length. They are found together, as the operating points of
// that circuit (operatingpoints.ts), and not one after another.
//
// What a search finds besides a voltage, such as a current or a resistance, stays out, and so does each
// voltage that waits for such a value. Pure; zero DOM.

import type { Circuit } from './circuit';
import { circuitOfVoltages, type FromNode } from './driven';
import { farthestOutside, lackingAxis, type LimitsBy, type Range } from './currentspan';
import type { OutsideTable } from '../types';
import {
  openVoltages,
  type CircuitPart,
  type OpenVoltages,
  type OperatingPoints,
  type PointVoltage,
} from './operatingpoints';
import type { SizedCircuit } from './onepoint';
import type { ProofGap } from './proof';
import type { NoPointDirection, OpenLoop } from './states';
import { sourceNodes } from './sources';
import { solvedReadBy } from './graph';
import { shiftsOfSized } from './tableshift';
import { nodesOn } from './types';

/** The operating points of a sheet with the searched voltages that they give. */
export interface SizedVoltages extends Pick<OperatingPoints, 'isAll' | 'isJump'> {
  /** For each operating point, the value of each of these voltages, by its path. */
  readonly points: readonly ReadonlyMap<string, PointVoltage>[];
}

/** The operating point of a sheet that has exactly one. Undefined too where not every range was tried, because
 *  there can be others. */
export const onlyPoint = (
  found: SizedVoltages | undefined,
): ReadonlyMap<string, PointVoltage> | undefined =>
  found?.isAll && found.points.length === 1 ? found.points[0] : undefined;

/** Every operating point as far as the searched values `among` need it, or undefined where none of them is a
 *  voltage that follows from known sizes. With the limits `in-table`, only those at which each transistor is inside
 *  its table, also beyond the sources. */
export function sizedVoltages(
  circuit: Circuit,
  among: readonly string[],
  limitsBy?: LimitsBy,
): SizedVoltages | undefined {
  const of = openedFor(circuit, among, limitsBy);
  if (!of) return undefined;
  const found = of.open.pointsFor([...of.ways.values()].map(({ node }) => node));
  return { ...found, points: found.points.map((point) => valuesAt(of.ways, point)) };
}

/**
 * The searched node voltages for which nothing looks for every operating point (sizedVoltages), although each
 * transistor has a known width and length. An example is the voltages of a differential pair where a required gm
 * sets the voltage of the gate of the tail transistor.
 *
 * A voltage that waits for another kind of value to find is not among them. Neither is one of a simplified circuit,
 * which gives no verdict.
 */
export function uncheckedIn(circuit: Circuit, among: readonly string[]): readonly string[] {
  if (!among.length || isSimplified(circuit)) return [];
  const checked = openedFor(circuit, among)?.ways;
  const others = among.filter((name) => !checked?.has(name));
  if (!others.length) return [];
  const { fromNode } = circuitOfVoltages(circuit, others, true);
  // A voltage that has a typed range has a name of its own, and only its node tells what it is.
  const waitsOnlyForVoltages = (name: string): boolean => {
    const all = new Set([name]);
    for (const x of all) for (const other of solvedReadBy(circuit.graph, x)) all.add(other);
    return [...all].every((x) => fromNode(`p:${x}`) !== undefined);
  };
  const left = others.filter(waitsOnlyForVoltages);
  if (!left.length) return [];
  const { flat, sizedOn } = circuitOfVoltages(circuit, left, true);
  const isSized = flat.devices.every((device) => {
    const { W, L } = sizedOn(device);
    return W !== undefined && L !== undefined;
  });
  return isSized ? left : [];
}

/** The only operating point where a node can lie beyond the sources too, and an ideal current source that would have
 *  less than 0 V across it there. */
export function pointBeyond(circuit: Circuit, among: readonly string[]) {
  const of = openedFor(circuit, among, 'in-table');
  const nodes = [...(of?.ways.values() ?? [])].map(({ node }) => node);
  const point = onlyPoint(of?.open.pointsFor(nodes));
  if (!of || !point) return undefined;
  const { flat, currentOf } = of.sized;
  const voltageOf = (w: string): number | undefined => point.get(w)?.at;
  const source = flat.elements.find((e) => {
    if (e.element.kind !== 'I') return false;
    const ends = sourceNodes(flat, e, currentOf(e), voltageOf) ?? [];
    const [high = NaN, low = NaN] = ends.map(voltageOf);
    return high < low;
  });
  return { values: valuesAt(of.ways, point), source };
}

/** A part of a circuit that has no operating point. */
export interface NonePart extends CircuitPart {
  /** The names of its values. */
  readonly names: readonly string[];
  /** The part has none where each transistor is inside its table. This voltage of a transistor lies outside its
   *  table at a place where a solution is not ruled out. */
  readonly outside?: OutsideTable;
}

/** The parts of a circuit that has no operating point, each by itself. */
export interface SizedParts {
  /** The values that have exactly one solution without the others. */
  readonly found: ReadonlyMap<string, PointVoltage>;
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
  const { open, ways } = of;
  const parts = new Map<string, CircuitPart & { names: string[] }>();
  for (const [name, { node }] of ways) {
    const part = open.partOf(node);
    const key = [...part.values].sort().join(' ');
    if (parts.has(key)) parts.get(key)!.names.push(name);
    else parts.set(key, { ...part, names: [name] });
  }
  const found = new Map<string, PointVoltage>();
  const none: NonePart[] = [];
  for (const part of [...parts.values()].sort((a, b) => a.values.size - b.values.size)) {
    if (none.some(({ values }) => [...values].every((x) => part.values.has(x)))) continue;
    const own = new Map(part.names.map((name) => [name, ways.get(name)!]));
    const nodes = [...own.values()].map(({ node }) => node);
    const { points, isAll } = open.pointsFor(nodes);
    const outside = isAll ? undefined : outsideOf(circuit, among, part, nodes, open);
    if (outside) {
      // Without the voltage at the end of the table, some of the others can still follow.
      const alone = [...own].flatMap(([name, way]) => {
        const point = onlyPoint(open.pointsAlone([way.node]));
        return point ? [[name, valueOf(way, point)] as const] : [];
      });
      const isSome = alone.length < part.names.length;
      if (isSome) for (const [name, value] of alone) found.set(name, value);
      none.push({ ...part, names: part.names.filter((name) => !found.has(name)), outside });
    }
    if (isAll && !points.length) none.push(part);
    if (isAll && points.length === 1)
      for (const [name, value] of valuesAt(own, points[0])) found.set(name, value);
  }
  return { found, none, range: open.range };
}

/** The voltage of a transistor that is outside its table at a place where the part can have a solution, if it has none
 *  where each transistor is inside its table. */
function outsideOf(
  circuit: Circuit,
  among: readonly string[],
  { devices }: CircuitPart,
  nodes: readonly string[],
  open: OpenVoltages,
): OutsideTable | undefined {
  const inTable = openedFor(circuit, among, 'in-table')?.open.pointsFor(nodes);
  if (!inTable?.isAll || inTable.points.length) return undefined;
  return open.someLeft(nodes).flatMap((at) => outsideAmong(devices, at))[0];
}

/** The voltage of a transistor that is outside its table at a place where the circuit can have an operating point
 *  besides those at which each transistor is inside its table. */
export function beyondTables(
  circuit: Circuit,
  among: readonly string[],
): { readonly outside?: OutsideTable } {
  const { open, ways } = openedFor(circuit, among)!;
  const nodes = [...ways.values()].map(({ node }) => node);
  const devices = nodes.flatMap((node) => open.partOf(node).devices);
  const [outside] = open.someLeft(nodes).flatMap((at) => outsideAmong(devices, at));
  return outside ? { outside } : {};
}

/** The voltages of some transistors that lie outside their tables, with the nodes of the circuit at `at`. */
const outsideAmong = (
  devices: CircuitPart['devices'],
  at: ReadonlyMap<string, number>,
): OutsideTable[] =>
  devices.flatMap(({ device, on, polarity, table }): OutsideTable[] => {
    const [d, g, s, b] = nodesOn(on).map((w) => at.get(w) ?? NaN);
    const read = farthestOutside({ polarity, table }, { d, g, s, b });
    return read ? [{ device, ...read }] : [];
  });

/**
 * Why a sheet has no numbers at one of the operating points that sizedVoltages gives: the voltage of a transistor that
 * is outside its table there, and the searched voltages that depend on this transistor. Undefined where there is no
 * such transistor. One that conducts backward does not count, because the search of one voltage after another can prove
 * that the sheet has no design then.
 */
export function outsideAtPoint(
  circuit: Circuit,
  among: readonly string[],
  point: ReadonlyMap<string, PointVoltage>,
):
  | { readonly names: readonly string[]; readonly outside: OutsideTable; readonly range: Range }
  | undefined {
  const of = openedFor(circuit, among);
  const nodes = [...(of?.ways.values() ?? [])].map(({ node }) => node);
  const found = of?.open
    .pointsFor(nodes)
    .points.find((p) => [...valuesAt(of.ways, p)].every(([x, { at }]) => at === point.get(x)?.at));
  if (!of || !found) return undefined;
  const at = new Map([...found].map(([w, voltage]) => [w, voltage.at]));
  const past = [...of.ways].flatMap(([name, { node }]) => {
    const [outside] = outsideAmong(of.open.partOf(node).devices, at);
    return outside ? [{ name, outside }] : [];
  });
  if (!past.length) return undefined;
  return { names: past.map(({ name }) => name), outside: past[0].outside, range: of.open.range };
}

/**
 * What the error of the tables says of a part that has no operating point on the tables as they are (sizedParts):
 * it still has none with the error, or the error can give it one.
 */
export function noneWithError(
  circuit: Circuit,
  among: readonly string[],
  { names, devices }: NonePart,
): NoPointDirection {
  const of = openedFor(circuit, among, 'with-error');
  const nodes = names.flatMap((name) => of?.ways.get(name)?.node ?? []);
  const isKnown = of !== undefined && nodes.length === names.length;
  const { reads, gaps } = shiftsOfSized(devices);
  const [gap = isKnown ? gapIn(of, devices) : widthOfTable(circuit, names)] = gaps.verdict;
  const allows = isKnown && !gap ? of.open.canHaveOne(nodes) : undefined;
  if (allows === false) return { shown: true };
  // A design can be simulated where no search is left for a size.
  const isSized = among.every((name) => of?.ways.has(name));
  return {
    shown: false,
    reason: {
      kind: 'table-error',
      lengths: reads.filter(({ axis }) => axis === 'l'),
      ...(allows === undefined ? { gap: gap ?? { why: 'limit' } } : {}),
      ...(allows && isSized ? { source: { simulate: 'design' } } : {}),
    },
  };
}

/** Why a circuit of known sizes can't be compared with the error of its tables. */
function gapIn({ open }: Opened, devices: NonePart['devices']): ProofGap | undefined {
  for (const { device, table, bodyOnSource } of devices) {
    const axis = lackingAxis({ table, bodyOnSource });
    if (axis) return { why: 'no-axis', axis, device };
  }
  return open.isOpen ? { why: 'supply' } : undefined;
}

/** The transistor whose width follows from a table, where this keeps a voltage from being found with the error of
 *  the tables. */
function widthOfTable(circuit: Circuit, names: readonly string[]): ProofGap {
  const [asIs, withError] = [true, false].map((has) => circuitOfVoltages(circuit, names, has));
  const by = asIs.flat.devices.find(
    (device) => asIs.sizedOn(device).W !== undefined && withError.sizedOn(device).W === undefined,
  );
  return by ? { why: 'size', device: by.name } : { why: 'no-answer' };
}

/** A circuit without what a sheet requires of the voltages of the nodes `outputs`. */
const withoutRequired = (sized: SizedCircuit, outputs: ReadonlySet<string>): SizedCircuit => ({
  ...sized,
  lines: sized.lines.filter((line) => [...line.keys()].some((x) => x && !outputs.has(x))),
  reach: (w) => (outputs.has(w) ? undefined : sized.reach(w)),
});

/** Whether a part that has no operating point (sizedParts) can have one with other voltages at the nodes `outputs`,
 *  which the sheet requires. An ideal current source can ask for more current than the part carries at any
 *  voltage. */
export function canHaveOther(
  circuit: Circuit,
  among: readonly string[],
  { names }: Pick<NonePart, 'names'>,
  outputs: ReadonlySet<string>,
): boolean {
  const of = openedFor(circuit, among, 'with-error');
  if (!of) return true;
  const nodes = names.flatMap((name) => of.ways.get(name)?.node ?? []);
  const open = openVoltages(withoutRequired(of.sized, outputs), 'with-error');
  return open?.canHaveOne([...nodes, ...outputs]) !== false;
}

/** The node `output` with the node `input` at the lowest and at the highest voltage of the sources. Undefined where
 *  the circuit does not have exactly one operating point at each, and where the voltage to hold lies between the
 *  two, because they then don't show why the input can't give it. */
export function outputAtEnds(
  circuit: Circuit,
  among: readonly string[],
  {
    output,
    input,
    value,
  }: { readonly output: string; readonly input: string; readonly value: number },
): readonly [OpenLoop, OpenLoop] | undefined {
  const of = openedFor(circuit, among);
  if (!of) return undefined;
  // Without the loop, nothing says what the output is.
  const sized = withoutRequired(of.sized, new Set([output]));
  const at = (v: number): OpenLoop[] => {
    const open = openVoltages({ ...sized, reach: (w) => (w === input ? [v, v] : sized.reach(w)) });
    const point = open?.given.has(output) ? onlyPoint(open.pointsFor([output])) : undefined;
    return point ? [{ input: v, output: point.get(output)!.at }] : [];
  };
  const [low, high] = [of.open.range.low, of.open.range.high].flatMap(at);
  if (!low || !high || (value - low.output) * (value - high.output) <= 0) return undefined;
  return [low, high];
}

/** The circuit in which the searched voltages `among` are to be found, with the node that gives each of them. */
interface Opened {
  readonly sized: SizedCircuit;
  readonly open: OpenVoltages;
  readonly ways: ReadonlyMap<string, FromNode>;
}

const isSimplified = ({ levels }: Circuit): boolean =>
  [...levels.values()].some((level) => level.bySimplification);

const OPENED = new WeakMap<Circuit, Map<string, Opened | undefined>>();

/** The same circuit is asked for its points first, and then why some of its parts have none. */
function openedFor(
  circuit: Circuit,
  among: readonly string[],
  limitsBy: LimitsBy = 'table',
): Opened | undefined {
  let known = OPENED.get(circuit);
  if (!known) OPENED.set(circuit, (known = new Map()));
  const key = [limitsBy, ...among].join(' ');
  if (!known.has(key)) known.set(key, opened(circuit, among, limitsBy));
  return known.get(key);
}

function opened(
  circuit: Circuit,
  among: readonly string[],
  limitsBy: LimitsBy,
): Opened | undefined {
  if (isSimplified(circuit)) return undefined;
  const waitsFor = (name: string, left: readonly string[]): boolean =>
    solvedReadBy(circuit.graph, name).some((x) => among.includes(x) && !left.includes(x));
  let names = among;
  while (names.length) {
    const sized = circuitOfVoltages(circuit, names, limitsBy !== 'with-error');
    const ways = new Map(names.map((name) => [name, sized.fromNode(`p:${name}`)]));
    const open = openVoltages(sized, limitsBy);
    const given = names.filter((name) => {
      const way = ways.get(name);
      return way && !waitsFor(name, names) && open?.given.has(way.node);
    });
    if (open && given.length === names.length)
      return { sized, open, ways: ways as ReadonlyMap<string, FromNode> };
    // What waits for a value that is left out is left out too.
    names = given;
  }
  return undefined;
}

/** The values at one operating point. */
const valuesAt = (
  ways: ReadonlyMap<string, FromNode>,
  point: ReadonlyMap<string, PointVoltage>,
): ReadonlyMap<string, PointVoltage> =>
  new Map([...ways].map(([name, way]) => [name, valueOf(way, point)]));

/** A searched value that follows from the voltage of a node. */
function valueOf(
  { node, times, plus }: FromNode,
  point: ReadonlyMap<string, PointVoltage>,
): PointVoltage {
  const { at, low, high } = point.get(node)!;
  const [a, b] = [low, high].map((v) => times * v + plus);
  return { at: times * at + plus, low: Math.min(a, b), high: Math.max(a, b) };
}
