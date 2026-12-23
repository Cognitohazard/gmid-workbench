// What the circuit of an old sheet says about its node voltages, for the converter: which typed value
// is the voltage of a node, and which typed node voltage a source has to hold. It reads names and
// signs, and it calculates no design. Pure; zero DOM.

import { scalarScope } from '../../expr';
import { currentsAt, portsFedFromOutside } from '../balances';
import { flatCircuit, REF, type FlatElement } from '../flat';
import { valueIn } from '../forms';
import { add, type Poly } from '../linear';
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
  for (const s of [...givers.flatMap(({ by }) => (by ? [by] : [])), ...plan.left])
    say(s.a, s.b, s.form);
  for (const x of givers)
    for (const y of givers) if (x.root === y.root) say(x.wire, y.wire, add(x.form, y.form, -1));
  return found;
}

/**
 * The nodes among `typed` whose voltage a source has to hold, because the parts there can only bring
 * current or only take it. A supply that feeds nothing but resistors is one of them. At any other node
 * the circuit itself has to reach the voltage.
 */
export function heldBySource(tree: SheetTree, typed: readonly string[]): Set<string> {
  const flat = flatCircuit(tree.levels.values());
  const [top, ...below] = flat.sheets;
  const values = scalarScope(Object.fromEntries(tree.top.params.map((p) => [p.name, p.value])));
  // A source whose value needs a calculation counts as positive, which is how a sheet draws it.
  const currentOf = ({ element, sheet }: FlatElement): number =>
    (sheet === top ? valueIn(element.value, values) : undefined) ?? 1;
  const asked = { ...flat, sheets: [{ ...top, doc: { ...top.doc, ports: [...typed] } }, ...below] };
  const held = portsFedFromOutside(asked, currentOf);
  const currents = currentsAt(flat);
  for (const node of typed)
    if (currents.get(node)?.every((c) => 'element' in c && c.element.element.kind === 'R'))
      held.add(node);
  return held;
}

/** Whether one part alone brings current to a node, or takes it from there. */
export const hasOneCurrent = (tree: SheetTree, node: string): boolean =>
  currentsAt(flatCircuit(tree.levels.values())).get(node)?.length === 1;
