// What a sheet has to make small, where several designs meet every target. By default it is the supply current
// times the gate area. Pure; zero DOM.

import { nodeRules, type NodeCurrent } from './balances';
import { flatCircuit, joinedTo, supplyTest, type FlatElement } from './flat';
import { typedNumber } from './forms';
import { transistorsIn, type LinedSheet } from './lines';
import { currentId, type Said } from './relations';
import { evalBound } from './scalar';
import { treeOf } from './structure';
import { GROUND, sizedDevices, type DesignCost, type SheetResult } from './types';

/** A quantity of a design that its goal makes small, as an expression with the unknown that each name stands for. */
type Measure = Pick<Said, 'expr' | 'binds'>;

/** What the goal of a sheet makes small, as expressions of the sizes and the currents of its parts. */
export interface Measures {
  /** W times L of every transistor, together. Absent where the sheet has no transistor, and where a block is not
   *  resolved, because its transistors are not known. */
  readonly area?: Measure;
  /** The current that the supplies deliver together. Absent where the sheet has no supply. */
  readonly supply?: Measure;
  /** The current that the parts bring to ground, also through a voltage source. */
  readonly ground?: Measure;
}

function areaOf(doc: LinedSheet): Measure | undefined {
  const all = transistorsIn(doc);
  if (!all.length || !all.every(({ line }) => line)) return undefined;
  const sizes = all.flatMap(({ device }, i) => ['W', 'L'].map((q) => [q + i, `d:${device}.${q}`]));
  return {
    expr: all.map((_, i) => `W${i}*L${i}`).join(' + '),
    binds: Object.fromEntries(sizes) as Measure['binds'],
  };
}

/** The nodes whose currents pass the sources of a circuit, in one list for each source. */
interface SourceNodes {
  /** One list for each supply of the circuit without ground. */
  readonly supplies: readonly (readonly string[])[];
  /** Ground itself, and each node that a source holds against it. */
  readonly grounds: readonly (readonly string[])[];
  /** The direct currents at a node, those of the parts between them left out. Undefined where one of them is not known. */
  readonly currentsAt: (node: string) => readonly NodeCurrent[] | undefined;
}

/** Whether a part only passes current on, whatever the current is: a voltage source, and a resistor of 0 Ω. */
const passesOn = ({ element: { kind, value }, sheet }: FlatElement): boolean =>
  kind === 'V' || (kind === 'R' && typedNumber(value, sheet.at) === 0);

/** Where the current of a circuit comes from, and where it goes. A voltage source between two nodes passes on what
 *  reaches it, so the two count as one node. An example is a source of 0 V that measures the current of a branch. */
function sourceNodes(doc: LinedSheet): SourceNodes {
  const flat = flatCircuit(treeOf(doc).levels.values());
  const rules = nodeRules(flat, () => undefined);
  const isSupply = supplyTest(flat);
  const currentsAt = (node: string): readonly NodeCurrent[] | undefined => {
    const { rule, currents = [] } = rules.get(node) ?? {};
    if (rule === 'fed' || rule === 'part') return undefined;
    return currents.filter((c) => !('element' in c && passesOn(c.element)));
  };
  const withCurrent = (nodes: Iterable<string>): string[] =>
    [...nodes].filter((node) => currentsAt(node)?.length !== 0);

  const sources = flat.elements
    .filter(passesOn)
    .map((part) => ({ part, between: [part.from, part.to] as const }));
  const grounded = sources.flatMap(({ between }) => (between.includes(GROUND) ? between : []));
  const joining = sources.filter(({ between }) => !between.includes(GROUND));
  /** The groups of nodes that these nodes are in, each one time. */
  const groupsOf = (nodes: readonly string[]): ReadonlySet<string>[] => {
    const groups: ReadonlySet<string>[] = [];
    for (const node of nodes)
      if (node !== GROUND && !groups.some((g) => g.has(node))) groups.push(joinedTo(node, joining));
    return groups;
  };
  const isFeeding = (nodes: ReadonlySet<string>): boolean => [...nodes].some(isSupply);
  const { levels = {}, toFind = [] } = doc;
  const held = groupsOf([...Object.keys(levels), ...toFind, ...grounded]);
  return {
    supplies: held.filter(isFeeding).map(withCurrent),
    grounds: [[GROUND], ...groupsOf(grounded)].map(withCurrent).filter((nodes) => nodes.length),
    currentsAt,
  };
}

/** A current with its sign, by the unknown that gives it. */
type Term = Pick<NodeCurrent, 'into'> & { readonly id: string };

/** The current that some sources deliver together, or that they take, from what the parts bring to the nodes of each
 *  one. What the parts take from a node is what its source delivers. A source that only takes current back adds nothing
 *  to what is delivered. Undefined where the currents at a node are not known. */
function currentOf(
  way: 'delivered' | 'taken',
  sources: readonly (readonly string[])[],
  termsAt: (node: string) => readonly Term[],
): Measure | undefined {
  const isKnown = (nodes: readonly string[]): boolean =>
    nodes.length > 0 && nodes.every((node) => termsAt(node).length);
  if (!sources.length || !sources.every(isKnown)) return undefined;
  const binds: Record<string, string> = {};
  const parts = sources.map((nodes, i) => {
    const terms = nodes.flatMap(termsAt).map(({ into, id }, k) => {
      const name = `I${i}_${k}`;
      binds[name] = id;
      return `${into > 0 === (way === 'taken') ? '+' : '-'}${name}`;
    });
    return `max(0, ${terms.join(' ')})`;
  });
  return { expr: parts.join(' + '), binds: binds as Measure['binds'] };
}

/** The measures of a design of a sheet with its blocks resolved. */
export function measuresOf(doc: LinedSheet): Measures {
  const { supplies, grounds, currentsAt } = sourceNodes(doc);
  const termsAt = (node: string): Term[] =>
    (currentsAt(node) ?? []).map((c) => ({ into: c.into, id: currentId(c) }));
  const area = areaOf(doc);
  const supply = currentOf('delivered', supplies, termsAt);
  const ground = currentOf('taken', grounds, termsAt);
  return {
    ...(area ? { area } : {}),
    ...(supply ? { supply } : {}),
    ...(ground ? { ground } : {}),
  };
}

/** W times L of every transistor of the design that `result` is a run of, together [m²].
 *  Undefined where the design has no transistor, or where one of them has no size. `doc` has its blocks
 *  resolved. A block that is not resolved also leaves no area, because its transistors are not known. */
export function gateArea(doc: LinedSheet, result: SheetResult): number | undefined {
  const sizes = new Map(
    sizedDevices(result).flatMap(({ device, W, L }) => [
      [`d:${device}.W`, W],
      [`d:${device}.L`, L],
    ]),
  );
  const measure = areaOf(doc);
  const area = measure && evalBound(measure, (id) => sizes.get(id));
  return area !== undefined && area > 0 ? area : undefined;
}

/** The current that the supplies of a circuit deliver together [A], or the current that goes to ground. The result has
 *  the sum of the currents at each node. Undefined where the currents at one of the nodes are not known. */
function currentIn(
  doc: LinedSheet,
  { nodes }: SheetResult,
  way: 'delivered' | 'taken',
): number | undefined {
  const { supplies, grounds } = sourceNodes(doc);
  const of = way === 'delivered' ? supplies : grounds;
  const sum = currentOf(way, of, (id) => [{ into: 1, id }]);
  return sum && evalBound(sum, (node) => nodes?.balance.find((b) => b.wire === node)?.residual);
}

/** The current that the supplies of a circuit deliver together [A], with the currents of its loads.
 *  Undefined where the sheet has no supply, or where the currents at one of them are not known. */
export const supplyCurrent = (doc: LinedSheet, result: SheetResult): number | undefined =>
  currentIn(doc, result, 'delivered');

/** The current that goes to ground [A]. It stands for the supply current of a sheet without a supply. */
const groundCurrent = (doc: LinedSheet, result: SheetResult): number | undefined =>
  currentIn(doc, result, 'taken');

/** What a design costs. Without a supply that delivers current, its current is the one into ground. */
export function costOf(doc: LinedSheet, result: SheetResult): DesignCost {
  const current = supplyCurrent(doc, result) || groundCurrent(doc, result);
  const area = gateArea(doc, result);
  return {
    ...(current ? { current } : {}),
    ...(area === undefined ? {} : { area }),
  };
}

/** The cost of a design as one number: its current times its gate area [A·m²], or the area alone [m²] where no current
 *  is known. */
export const costValue = ({ current, area }: DesignCost): number | undefined =>
  area === undefined || current === undefined ? area : current * area;

/** Two designs whose costs are closer than this, as a part of a whole, cost the same. A search ends within about
 *  1 µV of a gate voltage, and this moves W by up to 0.003 % in weak inversion. */
const SAME_COST = 1e-4;

/** The places of the designs that the goal of a sheet prefers, among several designs of it: those that cost the
 *  least. The cost is the supply current times the gate area. Without a supply, the current into ground counts, and
 *  without a current the gate area alone. All of them are equal where the sheet has no goal, and where one has no
 *  known area, because nothing says then which is smaller. */
export function preferredOf(doc: LinedSheet, designs: readonly SheetResult[]): number[] {
  const all = designs.map((_, i) => i);
  if (doc.goal === 'none') return all;
  const currents = [supplyCurrent, groundCurrent]
    .map((of) => designs.map((res) => of(doc, res) ?? NaN))
    .find((of) => of.every((i) => i > 0));
  const costs = designs.map((res, i) => (gateArea(doc, res) ?? NaN) * (currents?.[i] ?? 1));
  const least = Math.min(...costs);
  return all.filter((i) => !(costs[i] > least * (1 + SAME_COST)));
}
