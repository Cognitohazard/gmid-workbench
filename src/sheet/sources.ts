// The one limit of an ideal current source: it needs at least 0 V across it, in the direction of its
// current. So it keeps a node on one side of another one, as a transistor does. Pure; zero DOM.

import { isSupply } from '@gmid/circuit-drawing';
import { freeNodes, nodeRules, type DirectionOf, type FreeFrom } from './balances';
import { VOLTAGE_ROUNDING } from './checks';
import type { Circuit } from './circuit';
import { componentId } from './currents';
import { largestIn, type Range } from './currentspan';
import { sizedAt, transistorsOf, voltagesJoined, type FlatCircuit, type FlatElement } from './flat';
import { reach } from './graph';
import { constantOf, constPoly, normalize, parseExpr } from './linear';
import { isLine } from './lines';
import type { Level } from './meaning';
import { GROUND, nodesOn, type SetsGate } from './types';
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
 * highest supply. In a sheet without a supply above ground, nothing limits a node that such a source pulls up.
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
  if (load.node === high) return [high, load.lowest];
  return load.highest === undefined ? undefined : [load.highest, low];
}

/** Whether a current source can pull a node up without a limit, because it stands for a part outside a circuit that
 *  has no supply (sourceNodes). A source whose current is not known can have either sign. */
const canPullUp = (
  flat: FlatCircuit,
  source: FlatElement,
  current: number | undefined,
  voltageOf: (wire: string) => number | undefined,
): boolean =>
  (current === undefined ? [1, -1] : [current]).some(
    (amps) => amps !== 0 && !sourceNodes(flat, source, amps, voltageOf),
  );

/** The two nodes of each source that can pull a node up without a limit (canPullUp). */
export const pulledUp = (
  flat: FlatCircuit,
  currentOf: (source: FlatElement) => number | undefined,
  voltageOf: (wire: string) => number | undefined,
): string[] =>
  flat.elements.flatMap((e) =>
    e.element.kind === 'I' && canPullUp(flat, e, currentOf(e), voltageOf) ? [e.from, e.to] : [],
  );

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

/** For a source that stands for a part outside the circuit (sourceNodes), the node of the circuit that it is
 *  on, and the lowest and the highest supply, between which this node has to stay. */
export function loadOn(
  flat: FlatCircuit,
  source: FlatElement,
  current: number,
  voltageOf: (wire: string) => number | undefined,
): { readonly node: string; readonly lowest: string; readonly highest?: string } | undefined {
  const { element, sheet } = source;
  if (!sheet.doc.testbench?.includes(element.name)) return undefined;
  const [high, low] = inDirection(source, current);
  const typed = flat.levels.map(({ wire }) => wire);
  const end = [low, high].find((w) => w === GROUND || typed.includes(w));
  if (end === undefined) return undefined;
  const transistors = transistorsOf(flat);
  const at = (w: string): number => voltageOf(w) ?? 0;
  const supplies = [GROUND, ...typed.filter((w) => w === end || isSupply(w, transistors))];
  supplies.sort((a, b) => at(a) - at(b));
  const [lowest, highest] = [supplies[0], supplies.at(-1) as string];
  const node = end === low ? high : low;
  return { node, lowest, ...(at(highest) > 0 ? { highest } : {}) };
}

/** What the line of a transistor can state so that a larger value of it gives a smaller V_GS. */
const VGS_BY = ['gm_id', 'W', 'gm'] as const;

/** The typed quantity that sets the V_GS of the transistor `part`, whose level is `lv`. A transistor that
 *  takes its sizes from another one names that one as `first`. */
export function vgsBy(part: string, lv: Level | undefined): SetsGate[] {
  const sized = lv && sizedAt(lv);
  const line = sized?.at;
  const quantity = line && isLine(line) ? VGS_BY.find((q) => line.states[q]) : undefined;
  if (!sized || !quantity) return [];
  return [{ part, quantity, ...(sized === lv ? {} : { first: sized.path.slice(0, -1) }) }];
}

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
 * it can be a source too. A current source of the test bench can do so where the sheet has no supply. The other nodes
 * that currents join to such a node can follow it. The range then ends the largest voltage of a table higher.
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
    ...pulledUp(flat, currentOf, voltageOf),
  ];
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
      [...above, ...flat.unsupported.flatMap(({ currentAt }) => currentAt)],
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
