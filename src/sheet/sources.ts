// The one limit of an ideal current source: it needs at least 0 V across it, in the direction of its
// current. So it keeps a node on one side of another one, as a transistor does. Pure; zero DOM.

import { freeNodes, type DirectionOf, type FreeFrom } from './balances';
import { VOLTAGE_ROUNDING } from './checks';
import { sizedAt, type FlatCircuit, type FlatElement } from './flat';
import { reach } from './graph';
import { isLine } from './lines';
import type { SheetNames } from './meaning';
import { GROUND, PATH_SEP, sizedFrom, type SetsGate } from './types';

/** The two nodes of a current source: the one that it takes its current from, and the one that it brings it
 *  to. The voltage of the first one can't be below the voltage of the second one. */
export type SourceNodes = readonly [from: string, to: string];

/** The voltage from the node `low` to the node `high`, as a sheet file writes it. */
export const differenceText = (high: string, low: string): string =>
  low === GROUND ? `V(${high})` : `${high === GROUND ? '0' : `V(${high})`} - V(${low})`;

/**
 * The nodes that the limit of a source compares, at the current that it has. Undefined where that current is
 * zero or not known. A source of the test bench with one end at ground or at a typed voltage stands for a
 * part outside the circuit, such as a load, so its other node only has to stay between the lowest and the
 * highest supply. Nothing limits that node in a sheet that names no supply, and nothing limits one that such a
 * source pulls up in a sheet that says that it has none.
 */
export function sourceNodes(
  flat: FlatCircuit,
  source: FlatElement,
  current: number | undefined,
  voltageOf: (wire: string) => number | undefined,
): SourceNodes | undefined {
  if (!current) return undefined;
  const [high, low] = inDirection(source, current);
  const load = loadOn(flat, source, current, voltageOf);
  if (!load) return [high, low];
  const limit = limitOf(load);
  if (limit === undefined) return undefined;
  return load.way === 'down' ? [high, limit] : [limit, low];
}

/** The two nodes of each source that can pull a node up, or down, without a limit, because it stands for a part
 *  outside a circuit whose supplies are not known (sourceNodes). A source whose current is not known can have
 *  either sign. */
export const pulledPast = (
  way: 'up' | 'down',
  flat: FlatCircuit,
  currentOf: (source: FlatElement) => number | undefined,
  voltageOf: (wire: string) => number | undefined,
): string[] =>
  flat.elements.flatMap((e) => {
    if (e.element.kind !== 'I') return [];
    const current = currentOf(e);
    const isPast = (current === undefined ? [1, -1] : [current]).some((amps) => {
      const load = amps ? loadOn(flat, e, amps, voltageOf) : undefined;
      return load?.way === way && limitOf(load) === undefined;
    });
    return isPast ? [e.from, e.to] : [];
  });

/** Some nodes, with each node that currents join to one of them. No current moves a node that a source holds, so
 *  none follows another one across it. */
export function followersOf(
  { devices, elements, unsupported }: FlatCircuit,
  nodes: readonly string[],
  isHeld: (wire: string) => boolean,
): Set<string> {
  const joined = [
    ...devices.map(({ on }) => [on.d, on.s]),
    ...elements.map(({ from, to }) => [from, to]),
    ...unsupported.map(({ currentAt }) => currentAt),
  ].map((of) => of.filter((w) => !isHeld(w)));
  return reach(
    nodes.filter((w) => !isHeld(w)),
    (w) => joined.flatMap((of) => (of.includes(w) ? of : [])),
  );
}

/** The two ends of a source, with the one first that its current leaves the circuit at. */
const inDirection = ({ from, to }: FlatElement, current: number): SourceNodes =>
  current > 0 ? [from, to] : [to, from];

/** The node of the circuit that a source outside it loads, and which way the source pulls it. */
export interface LoadedNode {
  readonly node: string;
  readonly way: 'up' | 'down';
  /** The lowest and the highest supply, between which the node has to stay. Undefined where the sheet doesn't say
   *  which it is. */
  readonly lowest?: string;
  readonly highest?: string;
}

/** The supply that a loaded node can't pass. */
const limitOf = ({ way, lowest, highest }: LoadedNode): string | undefined =>
  way === 'down' ? lowest : highest;

/** What a source that stands for a part outside the circuit loads (sourceNodes). */
export function loadOn(
  flat: FlatCircuit,
  source: FlatElement,
  current: number,
  voltageOf: (wire: string) => number | undefined,
): LoadedNode | undefined {
  const { element, sheet } = source;
  if (!sheet.doc.testbench?.includes(element.name)) return undefined;
  const [high, low] = inDirection(source, current);
  const isTyped = (w: string): boolean =>
    w === GROUND || flat.levels.some(({ wire }) => wire === w);
  const end = [low, high].find(isTyped);
  if (end === undefined) return undefined;
  const loaded = { node: end === low ? high : low, way: end === low ? 'down' : 'up' } as const;
  if (!flat.supplies) return loaded;
  const at = (w: string): number => voltageOf(w) ?? 0;
  const supplies = [GROUND, end, ...flat.supplies].sort((a, b) => at(a) - at(b));
  const [lowest, highest] = [supplies[0], supplies.at(-1) as string];
  return { ...loaded, lowest, ...(at(highest) > 0 ? { highest } : {}) };
}

/** A quantity, and what may set the transistor beside it so that the sign of its effect is known. Absent for anything. */
type Setter = readonly [quantity: string, beside?: readonly string[]];

/** The first quantity of `among` that sets the transistor `part`. A transistor that takes its sizes from another one
 *  names that one as `first`. */
function setterAmong(
  part: string,
  levels: SheetNames['levels'],
  among: readonly Setter[],
): SetsGate[] {
  const lv = levels.get(`${part}${PATH_SEP}`);
  const sized = lv && sizedAt(lv);
  const line = sized?.at;
  const setting = line && isLine(line) ? sizedFrom(Object.keys(line.states)) : [];
  const [quantity] =
    among.find(
      ([q, beside]) =>
        setting.includes(q) && (!beside || setting.every((x) => x === q || beside.includes(x))),
    ) ?? [];
  if (!sized || !quantity) return [];
  return [{ part, quantity, ...(sized === lv ? {} : { first: sized.path.slice(0, -1) }) }];
}

/** The typed quantity that sets the V_GS of the transistor `part`, so that a larger value of it gives a smaller V_GS.
 *  A design with fixed sizes gives the quantity that sets the width in the design that they come from. */
export function vgsBy(
  part: string,
  { top, levels }: Pick<SheetNames, 'top' | 'levels'>,
): SetsGate[] {
  const changes = isLine(top.at) ? undefined : top.at.sized?.changes;
  if (changes) return changes.flatMap(({ by }) => (by?.part === part ? [by] : []));
  return setterAmong(part, levels, [['gm_id'], ['W', ['id']], ['gm', ['id']]]);
}

/** The typed quantity that sets the width of the transistor `part`, so that a larger value of it gives a wider one. */
export const widthBy = (part: string, levels: SheetNames['levels']): SetsGate[] =>
  setterAmong(part, levels, [['W'], ['gm_id', ['id']], ['gm', ['id']]]);

/** Finds the node that a circuit does not keep on one side of other nodes (freeNodes), where each current
 *  source keeps its nodes apart as a transistor does. `voltageOf` gives the voltages that are known. */
export function freeNodesWithSources(
  flat: FlatCircuit,
  currentOf: (source: FlatElement) => number | undefined,
  voltageOf: (wire: string) => number | undefined,
  directionOf: DirectionOf,
): FreeFrom {
  return freeNodes(flat, currentOf, directionOf, (e, w) =>
    sourceNodes(flat, e, currentOf(e), voltageOf)?.find((end) => end !== w),
  );
}

/** One end of the range that the circuit leaves a node. */
interface NodeLimit {
  readonly volts: number;
  /** The nodes that keep it there together. One of them has this voltage, and it is the furthest one out. */
  readonly by: readonly string[];
}

/** A node whose voltage lies `above` or `below` the range that the circuit leaves it. */
export interface BeyondNode {
  readonly wire: string;
  readonly volts: number;
  readonly side: 'above' | 'below';
  /** The end that it lies beyond. */
  readonly limit: NodeLimit;
  /** The two ends of the range. An end that nothing gives is absent. */
  readonly least?: NodeLimit;
  readonly most?: NodeLimit;
}

/**
 * The nodes with a voltage in `known` that the circuit cannot take, with the furthest one out first. A
 * transistor passes its current from its higher node to its lower one, and a current source needs at least
 * 0 V across it. So each of them keeps a node on one side of the next one, up to a node with a known voltage
 * (freeNodes).
 * A typed voltage is that of an ideal source, which holds its node anywhere. The nodes of a current source
 * that is itself below 0 V are left out, because the check of that source tells them.
 */
export function nodesBeyond(
  flat: FlatCircuit,
  currentOf: (source: FlatElement) => number | undefined,
  known: ReadonlyMap<string, number>,
  directionOf: DirectionOf,
): BeyondNode[] {
  const voltageOf = (w: string): number | undefined => known.get(w);
  const skipped = new Set([GROUND, ...flat.levels.map(({ wire }) => wire)]);
  for (const e of flat.elements) {
    const ends = e.element.kind === 'I' ? sourceNodes(flat, e, currentOf(e), voltageOf) : undefined;
    const [high = NaN, low = NaN] = (ends ?? []).map(voltageOf);
    if (high - low < -VOLTAGE_ROUNDING) ends?.forEach((w) => skipped.add(w));
  }
  const freeFrom = freeNodesWithSources(flat, currentOf, voltageOf, directionOf);
  /** The nodes at `limit` or beyond it that keep a node below it, or above it. Undefined where the circuit does
   *  not keep the node there. */
  const keptBy = (
    wire: string,
    side: 'above' | 'below',
    limit: number,
  ): readonly string[] | undefined => {
    const by = new Set<string>();
    const free = freeFrom(wire, side, (w) => {
      const volts = w === wire ? undefined : known.get(w);
      if (volts === undefined) return undefined;
      const isBeyond = side === 'above' ? volts <= limit : volts >= limit;
      if (isBeyond) by.add(w);
      return isBeyond;
    });
    return free ? undefined : [...by];
  };
  const nodes = [...known].map(([wire, volts]) => ({ wire, volts }));
  nodes.sort((a, b) => a.volts - b.volts);
  /** The nearest voltage of another node that the circuit keeps a node below, or above. */
  const limitOf = (wire: string, side: 'above' | 'below'): NodeLimit | undefined => {
    for (const { wire: other, volts } of side === 'above' ? nodes : [...nodes].reverse()) {
      const by = other === wire ? undefined : keptBy(wire, side, volts);
      if (by) return { volts, by };
    }
    return undefined;
  };
  const beyond = nodes.flatMap(({ wire, volts }): BeyondNode[] => {
    if (skipped.has(wire)) return [];
    const side = keptBy(wire, 'above', volts - VOLTAGE_ROUNDING)
      ? 'above'
      : keptBy(wire, 'below', volts + VOLTAGE_ROUNDING)
        ? 'below'
        : undefined;
    if (!side) return [];
    const [least, most] = [limitOf(wire, 'below'), limitOf(wire, 'above')];
    const limit = side === 'above' ? most : least;
    return limit ? [{ wire, volts, side, limit, least, most }] : [];
  });
  const missOf = ({ volts, limit }: BeyondNode): number => Math.abs(volts - limit.volts);
  return beyond.sort((a, b) => missOf(b) - missOf(a));
}
