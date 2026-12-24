// The ports of a sheet that wait for a bias current. The connections tell them, because a designer brings a
// current to the input of a mirror, and not a voltage.
//
// Pure; zero DOM.

import { isSupply, type PlacedTransistor } from '@gmid/circuit-drawing';
import { nodeRules } from '../balances';
import { flatCircuit, wireOk, type FlatCircuit } from '../flat';
import type { LinedSheet } from '../lines';
import { treeOf } from '../structure';
import { GROUND } from '../types';
import { namesIn } from './entries';
import type { FileElement, FileSheet } from './form';
import { freeName } from './typed';

/** The transistors of a circuit whose type is known, each placement of one apart. */
export const transistorsOf = ({ devices }: FlatCircuit): PlacedTransistor[] =>
  devices.flatMap(({ line: { polarity }, wires }) =>
    polarity ? wires.map((nodes) => ({ polarity, nodes })) : [],
  );

/** The nodes of the parts that have no law here. Such a part can bring a current. */
const nodesOfUnsupported = ({ sheets }: FlatCircuit): Set<string> =>
  new Set(
    sheets.flatMap(({ doc: { unsupported = [] }, rename }) =>
      unsupported.flatMap(({ nodes }) => Object.values(nodes).filter(wireOk).map(rename)),
    ),
  );

/**
 * Whether a current into a node sets the gate voltage of the transistor that carries it, as at the input of
 * a mirror. The gate and the drain of one transistor are on the node, or the gate is that of a transistor
 * in series below, as in a wide-swing mirror with cascodes. The output of a cascode stage can be fed back
 * to its input, so a node with the drains of both types on it takes only the first form.
 */
export function isMirrorInput(node: string, transistors: readonly PlacedTransistor[]): boolean {
  const on = transistors.filter(({ nodes: { d, s } }) => d === node && s !== node);
  if (on.some(({ nodes: { g } }) => g === node)) return true;
  const [type, ...others] = new Set(on.map((t) => t.polarity));
  if (others.length) return false;
  // The set grows while the loop runs, so the stack is followed to its end.
  const reached = new Set([node]);
  for (const drain of reached)
    for (const { polarity, nodes } of transistors) {
      const { d, g, s } = nodes;
      if (polarity !== type || d !== drain || s === d || s === node) continue;
      if (g === node) return true;
      if (!isSupply(s, transistors)) reached.add(s);
    }
  return false;
}

/**
 * The current source for each port that waits for a bias current, ready for `add`, without a value. Such a
 * port is the input of a mirror, and it is no supply. Only transistors carry its currents, and all of them
 * flow one way. `lines` are those of `file`.
 */
export function biasSources(file: FileSheet, lines: LinedSheet): Omit<FileElement, 'value'>[] {
  const flat = flatCircuit(treeOf(lines).levels.values());
  const transistors = transistorsOf(flat);
  const unknown = nodesOfUnsupported(flat);
  const taken = new Set([...namesIn(file, 'part'), ...namesIn(file, 'value')].map(String));
  return [...nodeRules(flat, () => 1)].flatMap(([node, { currents, rule }]) => {
    if (rule !== 'fed' || unknown.has(node) || isSupply(node, transistors)) return [];
    if (!currents.every((c) => 'device' in c) || !isMirrorInput(node, transistors)) return [];
    const name = freeName(`I_${node}`, taken);
    taken.add(name);
    const between: FileElement['between'] = currents[0].into < 0 ? [GROUND, node] : [node, GROUND];
    return [{ name, kind: 'I', between, testbench: true }];
  });
}
