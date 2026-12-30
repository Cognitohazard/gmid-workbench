// The one limit of an ideal current source: it needs at least 0 V across it, in the direction of its
// current. So it keeps a node on one side of another one, as a transistor does. Pure; zero DOM.

import { freeNodes, nodeRules, type DirectionOf, type FreeFrom } from './balances';
import { VOLTAGE_ROUNDING } from './checks';
import type { Circuit } from './circuit';
import { componentId } from './currents';
import { largestIn, type Range } from './currentspan';
import { sizedAt, voltagesJoined, type FlatCircuit, type FlatElement } from './flat';
import { reach } from './graph';
import { constantOf, constPoly, normalize, parseExpr } from './linear';
import { isLine } from './lines';
import type { SheetNames } from './meaning';
import { GROUND, nodesOn, PATH_SEP, sizedFrom, type SetsGate } from './types';
import { nodeId } from './voltages';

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

/** The value of a component, where it follows from the numbers that are known. */
export function valueOfComponent(
  { tree, levels }: Circuit,
  { element, sheet: { statedAt } }: FlatElement,
  numberOf: (id: string) => number | undefined,
): number | undefined {
  const expr = String(element.value);
  const node = parseExpr(expr);
  const { binds } = tree.reads(expr, statedAt.path);
  return (
    node &&
    constantOf(
      normalize(node, (name) => {
        const v = Object.hasOwn(binds, name)
          ? numberOf(binds[name])
          : levels.get(statedAt.path)?.scalars[name];
        return v === undefined ? undefined : constPoly(v);
      }),
    )
  );
}

/** The range that the sources of a circuit leave its nodes. */
export interface SourceRange extends Range {
  /** The nodes that can lie outside it. */
  readonly open: ReadonlySet<string>;
  /** How far past it a node can lie that only gates connect to, because no current keeps it inside [V]. It is the
   *  largest voltage of the tables. */
  readonly past: number;
}

/**
 * The lowest and the highest voltage that the sources of a circuit give. The current of each part flows from a higher
 * node to a lower one, so every other node lies between the two. That no voltage in this range fits proves something
 * only where no node can lie outside it. So each source counts, also one that no part is on. Undefined where the value
 * of a voltage source is not known.
 *
 * A source without a value can take a node outside the range, and so can a part whose currents are not known, because
 * it can be a source too. A current source of the test bench can do so where the sheet doesn't name its supplies. The
 * other nodes that currents join to such a node can follow it. The range ends the largest voltage of a table higher
 * where one of them can lie above it.
 */
export function sourceRange(
  circuit: Circuit,
  flat: FlatCircuit,
  numberOf: (id: string) => number | undefined,
): SourceRange | undefined {
  const sources = [...flat.levels, ...flat.toFind].map(({ wire }) => wire);
  const wires = new Set([
    ...flat.devices.flatMap(({ on }) => nodesOn(on)),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
    ...sources,
  ]);
  const known = new Map([[GROUND, 0]]);
  for (const w of wires) {
    const v = w === GROUND ? 0 : numberOf(nodeId(w));
    if (v !== undefined) known.set(w, v);
  }
  const voltageOf = (w: string): number | undefined => known.get(w);
  const currentOf = (e: FlatElement): number | undefined => numberOf(componentId(e));
  const above = [
    ...[...nodeRules(flat, currentOf)].flatMap(([w, { rule }]) =>
      (rule === 'fed' || sources.includes(w)) && !known.has(w) ? [w] : [],
    ),
    ...pulledPast('up', flat, currentOf, voltageOf),
  ];
  const below = pulledPast('down', flat, currentOf, voltageOf);
  // Two nodes that a voltage source or a part without a current joins follow from each other.
  const joins = voltagesJoined(flat).map(({ between: [from, to] }) => ({ from, to, volts: 0 }));
  for (const e of flat.elements) {
    if (e.element.kind !== 'V') continue;
    const volts = valueOfComponent(circuit, e, numberOf);
    if (volts === undefined) return undefined;
    joins.push({ from: e.from, to: e.to, volts });
  }
  for (let before = -1; before < known.size;) {
    before = known.size;
    for (const { from, to, volts } of joins) {
      const [a, b] = [from, to].map(voltageOf);
      if (a === undefined && b !== undefined) known.set(from, b + volts);
      if (b === undefined && a !== undefined) known.set(to, a - volts);
    }
  }
  const volts = [...known.values()];
  // A voltage source between two nodes that no other source gives takes one of them beyond the other sources.
  const beyond = joins.reduce(
    (sum, { from, volts }) => sum + (known.has(from) ? 0 : Math.abs(volts)),
    0,
  );
  const past = Math.max(
    0,
    ...flat.devices.map(({ at }) => largestIn(circuit.levels.get(at.path)?.table)),
  );
  return {
    low: Math.min(...volts) - beyond,
    high: Math.max(...volts) + beyond + (above.length ? past : 0),
    open: followersOf(
      flat,
      [...above, ...below, ...flat.unsupported.flatMap(({ currentAt }) => currentAt)],
      (w) => known.has(w),
    ),
    past,
  };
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
