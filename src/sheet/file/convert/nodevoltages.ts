// What the circuit of an old sheet says about its node voltages, for the converter: which typed value
// is the voltage of a node, which typed node voltage a source has to hold, and which port a feedback
// loop drives to keep one. It reads names and signs, and it calculates no design. Pure; zero DOM.

import { scalarScope } from '../../../expr';
import { currentsAt, flowsOneWay, type NodeCurrent } from '../../balances';
import { flatCircuit, portsOf, REF, type FlatDevice, type FlatElement } from '../../flat';
import { formsOf, signsOf, valueIn } from '../../forms';
import { add, atomPoly, canon, linearForm, rankOf, reducedBy, type Poly } from '../../linear';
import { unionFind } from '../../nodes';
import type { SheetTree } from '../../structure';
import { GROUND, PROVIDE_SEP } from '../../types';
import { nodeId, statementsOf } from '../../voltages';
import { nodeVoltage } from '../names';

const isZero = (node: string): boolean => node === REF || node === GROUND;

/** V(a) - V(b), without a node that is at zero. */
function difference(a: string, b: string): string {
  if (isZero(a)) return `-${nodeVoltage(b)}`;
  return isZero(b) ? nodeVoltage(a) : nodeVoltage(a, b);
}

/**
 * The values of a sheet that are the voltage of one of its nodes, or of one above another, each with
 * the expression that reads it from the nodes. An old sheet types such a value, or searches for it,
 * and states the voltages of its transistors with it. Those statements are linear equations, so a value
 * is such a voltage where that follows from them.
 */
export function nodeValues(tree: SheetTree, names: readonly string[]): Map<string, string> {
  const flat = flatCircuit(tree.levels.values());
  const statements = statementsOf(flat, formsOf(tree), new Map(), ({ line }) => ({
    ...signsOf(line.polarity, { axis: 1 }),
    // The lines state a voltage of a p-channel transistor as a positive number (asFileLines).
    axis: undefined,
  }));
  const volts = (wire: string): Poly => (wire === REF ? new Map() : atomPoly(nodeId(wire)));
  const across = (a: string, b: string): Poly => add(volts(a), volts(b), -1);
  const said = rankOf(statements.map(({ a, b, form }) => add(across(a, b), linearForm(form), -1)));
  const nodes = [...new Set(statements.flatMap(({ a, b }) => [a, b]))].filter(
    (node) => !node.includes(PROVIDE_SEP) && !isZero(node),
  );
  const pairs = [
    ...nodes.map((node) => [node, REF]),
    ...statements
      .map(({ a, b }) => [a, b])
      .filter(([a, b]) => a !== b && nodes.includes(a) && nodes.includes(b)),
    ...nodes.flatMap((a, i) => nodes.slice(i + 1).map((b) => [a, b])),
  ];
  const by = new Map<string, string>();
  for (const [a, b] of pairs)
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const form = canon(reducedBy(across(x, y), said));
      if (!by.has(form)) by.set(form, difference(x, y));
    }
  return new Map(
    names.flatMap((name) => {
      const is = by.get(canon(reducedBy(atomPoly(name), said)));
      return is === undefined ? [] : [[name, is]];
    }),
  );
}

/**
 * The nodes among `typed` whose voltage a source has to hold, because the parts there can only bring
 * current or only take it. A supply that feeds nothing but resistors is one of them, and the middle of
 * a divider is not, because one of its resistors goes to ground. At any other node the circuit itself
 * has to reach the voltage.
 */
export function heldBySource(tree: SheetTree, typed: readonly string[]): Set<string> {
  const flat = flatCircuit(tree.levels.values());
  const [top] = flat.sheets;
  const values = scalarScope(Object.fromEntries(tree.top.params.map((p) => [p.name, p.value])));
  // A source whose value needs a calculation counts as positive, which is how a sheet draws it.
  const currentOf = ({ element, sheet }: FlatElement): number =>
    (sheet === top ? valueIn(element.value, values) : undefined) ?? 1;
  const currents = currentsAt(flat);
  const feedsOnly = (c: NodeCurrent): boolean =>
    'element' in c &&
    c.element.element.kind === 'R' &&
    c.element.from !== GROUND &&
    c.element.to !== GROUND;
  return new Set(
    typed.filter((node) => {
      const parts = currents.get(node) ?? [];
      return flowsOneWay(parts, currentOf) || parts.every(feedsOnly);
    }),
  );
}

/**
 * The nodes among `typed` that only ideal current sources join to ground and to the nodes in `held`, such
 * as the outputs of a pair with ideal loads and an ideal tail. A current source takes any voltage, so no
 * part of the circuit sets the level of these nodes, and no gate can move it. A source outside the sheet
 * has to hold them.
 */
export function heldOutside(
  tree: SheetTree,
  typed: readonly string[],
  held: ReadonlySet<string>,
): Set<string> {
  const flat = flatCircuit(tree.levels.values());
  const { find, union } = unionFind();
  for (const node of held) union(GROUND, node);
  for (const { on } of flat.devices) union(on.d, on.s);
  for (const { element, from, to } of flat.elements)
    if (element.kind === 'R' || element.kind === 'V') union(from, to);
  // The current of a part that is not supported is not known, so it can set a level.
  for (const { currentAt } of flat.unsupported) for (const node of currentAt) union(GROUND, node);
  return new Set(typed.filter((node) => find(node) !== find(GROUND)));
}

/** How many parts bring direct current to a node or take it from there. A node of gates has none. */
export const currentCount = (tree: SheetTree, node: string): number =>
  currentsAt(flatCircuit(tree.levels.values())).get(node)?.length ?? 0;

/**
 * The port that a feedback loop outside the sheet drives, for each node that a loop keeps at its voltage.
 * `loops` has the node of each loop, or the two outputs whose mean it keeps. `imposed` has the nodes that
 * a source holds, and `stated` the ports that the sheet names.
 *
 * - At the source of one transistor, such as a cascode, the loop drives the gate of that transistor. An
 *   amplifier that boosts the gain does this.
 * - At any other node, it is the nearest gate whose rise lowers the node, which is the inverting input of
 *   an amplifier.
 * - For the mean of two outputs, it is the nearest gate that moves both the same way.
 *
 * A rise of the gate of a transistor lowers its drain and raises its source, and a rise of its source
 * raises its drain.
 *
 * Of two gates that are equally near, it is the one of the transistor `own`, which the sheet is about.
 *
 * Each loop needs a port of its own. Where the loops don't get one each, the result has only the stated
 * ones, because two outputs that share an input need a loop that the circuit doesn't show.
 */
export function loopPorts(
  tree: SheetTree,
  loops: readonly (readonly string[])[],
  imposed: ReadonlyMap<string, unknown>,
  own: string,
  stated: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const flat = flatCircuit(tree.levels.values());
  const isOwn = ({ line, inst }: FlatDevice): boolean =>
    inst === '' && (line.placed ?? line.name) === own;
  const others = flat.devices.filter((device) => !isOwn(device));
  const placed = [...flat.devices.filter(isOwn), ...others].map(({ on }) => on);
  const currents = currentsAt(flat);
  const open = new Set(
    portsOf(flat.sheets[0]).filter((node) => !imposed.has(node) && !currents.has(node)),
  );
  /** The open gates that move a node, the nearest first, each with whether the node rises with it. */
  const gatesOf = (start: string): { node: string; rises: boolean }[] => {
    const steps = [{ node: start, rises: true }];
    const step = (node: string, rises: boolean): void => {
      const isEnd = node === GROUND || imposed.has(node);
      if (!isEnd && !steps.some((x) => x.node === node && x.rises === rises))
        steps.push({ node, rises });
    };
    for (const { node, rises } of steps) {
      if (open.has(node)) continue;
      for (const { d, g, s } of placed) {
        if (d === g) continue;
        if (node === d) {
          step(g, !rises);
          if (!open.has(g)) step(s, rises);
        } else if (node === s) step(g, rises);
      }
    }
    return steps.filter(({ node }) => open.has(node));
  };
  const stands = new Map(Object.entries(stated));
  const toFind = loops.filter((nodes) => !nodes.some((node) => stands.has(node)));
  const boosted = new Map(
    toFind.flatMap(([node, second]) => {
      const on = second === undefined ? placed.filter(({ s }) => s === node) : [];
      return on.length === 1 && open.has(on[0].g) ? [[node, on[0].g] as const] : [];
    }),
  );
  // The gate of a cascode with such an amplifier follows its source, so no other loop drives it.
  for (const gate of boosted.values()) open.delete(gate);
  const portOf = ([node, second]: readonly string[]): string | undefined => {
    if (second === undefined) return boosted.get(node) ?? gatesOf(node).find((x) => !x.rises)?.node;
    const ofSecond = gatesOf(second);
    return gatesOf(node).find((x) => ofSecond.some((y) => y.node === x.node && y.rises === x.rises))
      ?.node;
  };
  const found = toFind.map((nodes) => [nodes, portOf(nodes)] as const);
  const ports = new Set([...stands.values(), ...found.map(([, port]) => port)]);
  const isWhole = !ports.has(undefined) && ports.size === stands.size + found.length;
  const all = found.flatMap(([nodes, port]) => nodes.map((node) => [node, port] as const));
  return { ...(isWhole ? Object.fromEntries(all) : {}), ...stated } as Record<string, string>;
}
