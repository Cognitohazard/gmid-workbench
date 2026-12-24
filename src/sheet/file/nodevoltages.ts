// What the circuit of an old sheet says about its node voltages, for the converter: which typed value
// is the voltage of a node, which typed node voltage a source has to hold, and which port a feedback
// loop drives to keep one. It reads names and signs, and it calculates no design. Pure; zero DOM.

import { scalarScope } from '../../expr';
import { currentsAt, type NodeCurrent } from '../balances';
import { flatCircuit, portsOf, REF, type FlatElement } from '../flat';
import { valueIn } from '../forms';
import { add, type Poly } from '../linear';
import { isVoltage } from '../plan';
import type { SheetTree } from '../structure';
import { GROUND, PROVIDE_SEP } from '../types';
import { nodeVoltage } from './names';

/** V(a) - V(b), without a node that is at zero. */
function difference(a: string, b: string): string {
  const zero = (node: string): boolean => node === REF || node === GROUND;
  if (zero(a)) return `-${nodeVoltage(b)}`;
  return zero(b) ? nodeVoltage(a) : nodeVoltage(a, b);
}

/**
 * The values of a sheet that are the voltage of one of its nodes, or of one above another, each with
 * the expression that reads it from the nodes. An old sheet types such a value, or searches for it,
 * and states the voltages of its transistors with it.
 */
export function nodeValues(tree: SheetTree, names: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  const plan = tree.nodes;
  if (!plan || !names.length) return found;
  const wanted = new Set(names);
  const say = (a: string, b: string, form: Poly): void => {
    if (form.size !== 1 || a === b || [a, b].some((node) => node.includes(PROVIDE_SEP))) return;
    const [[name, sign]] = form;
    if (!wanted.has(name) || found.has(name) || plan.ids.get(name) !== `p:${name}`) return;
    if (sign === 1) found.set(name, difference(a, b));
    else if (sign === -1) found.set(name, difference(b, a));
  };
  const givers = [...plan.givers.values()];
  for (const { wire, root, form } of givers) say(wire, root, form);
  for (const s of [...givers.flatMap(({ by }) => (by ? [by] : [])), ...plan.left.filter(isVoltage)])
    say(s.a, s.b, s.form);
  for (const x of givers)
    for (const y of givers) if (x.root === y.root) say(x.wire, y.wire, add(x.form, y.form, -1));
  return found;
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
  // A resistor and a voltage source can carry a current either way.
  const ways = (c: NodeCurrent): readonly number[] => {
    if ('device' in c) return [c.into];
    if (c.element.element.kind !== 'I') return [1, -1];
    return [c.into * Math.sign(currentOf(c.element))];
  };
  const isOneWay = (parts: readonly NodeCurrent[]): boolean => {
    const all = parts.flatMap(ways);
    return !(all.includes(1) && all.includes(-1));
  };
  const feedsOnly = (c: NodeCurrent): boolean =>
    'element' in c &&
    c.element.element.kind === 'R' &&
    c.element.from !== GROUND &&
    c.element.to !== GROUND;
  return new Set(
    typed.filter((node) => {
      const parts = currents.get(node) ?? [];
      return isOneWay(parts) || parts.every(feedsOnly);
    }),
  );
}

/** How many parts bring direct current to a node or take it from there. A node of gates has none. */
export const currentCount = (tree: SheetTree, node: string): number =>
  currentsAt(flatCircuit(tree.levels.values())).get(node)?.length ?? 0;

/**
 * The port that a feedback loop outside the sheet drives to keep the voltage of each of `nodes`:
 * the nearest gate whose rise lowers the node, which is the inverting input of an amplifier. A rise of
 * the gate of a transistor lowers its drain and raises its source, and a rise of its source raises its
 * drain. `imposed` has the nodes that a source holds, and `stated` the ports that the sheet names.
 *
 * Each loop needs a port of its own. Where the nodes don't get one each, the result has only the
 * stated ones, because two outputs that share an input need a loop that the circuit doesn't show.
 */
export function loopPorts(
  tree: SheetTree,
  nodes: readonly string[],
  imposed: ReadonlyMap<string, unknown>,
  stated: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const flat = flatCircuit(tree.levels.values());
  const placed = flat.devices.flatMap(({ wires }) => wires);
  const currents = currentsAt(flat);
  const open = new Set(
    portsOf(flat.sheets[0]).filter((node) => !imposed.has(node) && !currents.has(node)),
  );
  const nearest = (start: string): string | undefined => {
    const steps = [{ node: start, rises: true }];
    const step = (node: string, rises: boolean): void => {
      const isEnd = node === GROUND || imposed.has(node);
      if (!isEnd && !steps.some((x) => x.node === node && x.rises === rises))
        steps.push({ node, rises });
    };
    for (const { node, rises } of steps) {
      if (open.has(node)) {
        if (!rises) return node;
        continue;
      }
      for (const { d, g, s } of placed) {
        if (d === g) continue;
        if (node === d) {
          step(g, !rises);
          if (!open.has(g)) step(s, rises);
        } else if (node === s) step(g, rises);
      }
    }
    return undefined;
  };
  const stands = new Map(Object.entries(stated));
  const found = nodes.map((node) => [node, stands.get(node) ?? nearest(node)] as const);
  const ports = new Set([...stands.values(), ...found.map(([, port]) => port)]);
  const isWhole =
    !ports.has(undefined) && ports.size === new Set([...stands.keys(), ...nodes]).size;
  return { ...(isWhole ? Object.fromEntries(found) : {}), ...stated } as Record<string, string>;
}
