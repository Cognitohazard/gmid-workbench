// The nodes of a circuit that take a bias current: the input of a mirror, and the common source of a pair.
// The connections tell them. What the screen calls a source outside the circuit follows from this, and so
// does what a sized design keeps when a supply or a load moves.
//
// Pure; zero DOM.

import { halvesOf, railsIn, shareTail, type PlacedTransistor } from '@gmid/circuit-drawing';
import { circuitOfSheet, flatCircuit, supplyTest, transistorsOf } from './flat';
import type { LinedSheet } from './lines';
import { treeOf } from './structure';

/**
 * Whether a current into a node sets the gate voltage of the transistor that carries it, as at the input of
 * a mirror. The gate and the drain of one transistor are on the node, or the gate is that of a transistor
 * in series below, as in a wide-swing mirror with cascodes. The output of a cascode stage can be fed back
 * to its input, so a node with the drains of both types on it takes only the first form.
 */
export function isMirrorInput(
  node: string,
  transistors: readonly PlacedTransistor[],
  isSupply: (node: string) => boolean,
): boolean {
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
      if (!isSupply(s)) reached.add(s);
    }
  return false;
}

/**
 * The transistors of a sheet with those of its blocks. With them come the two gate nodes of each differential
 * pair, and the nodes that take a tail current. Any two transistors with one tail current are a pair. This also
 * holds where three inputs meet or where the widths differ. Two transistors with a gate node each can also be a
 * pair where they swap between two halves of the circuit. A branch then joins their sources, or a resistor each
 * does. With a branch between them, each of the two sources takes a current. A voltage from outside holds its
 * node, so no current into that node sets a bias.
 */
export function pairsIn(lines: LinedSheet) {
  const flat = flatCircuit(treeOf(lines).levels.values());
  const transistors = transistorsOf(flat);
  const circuit = circuitOfSheet(flat);
  const { parts } = circuit;
  const imposed = new Set([...flat.levels, ...flat.toFind].map(({ wire }) => wire));
  const isHeld = supplyTest(flat);
  const inputs: [string, string][] = [];
  const tails = new Set<string>();
  for (const [i, a] of transistors.entries())
    for (const b of transistors.slice(i + 1).filter((b) => shareTail(a, b, isHeld))) {
      inputs.push([a.nodes.g, b.nodes.g]);
      tails.add(a.nodes.s);
    }
  for (const { mates, joined } of halvesOf(parts, railsIn(circuit)))
    for (const [a, b] of mates) {
      const [p, q] = [parts[a], parts[b]];
      if (!('g' in p && 'g' in q) || p.g === q.g || p.s === q.s) continue;
      const own = joined.filter(({ between }) => between.includes(p.s) && between.includes(q.s));
      if (own.length) inputs.push([p.g, q.g]);
      for (const { nodes } of own) for (const node of nodes) tails.add(node);
    }
  const isTail = (node: string): boolean => tails.has(node) && !imposed.has(node);
  return { transistors, isHeld, isTail, inputs };
}

/** Whether a current into one of some nodes of the top sheet sets the bias of the circuit. It does at the
 *  input of a mirror, and as the tail current of a pair. */
export function takesBias(lines: LinedSheet): (nodes: readonly string[]) => boolean {
  const { transistors, isHeld, isTail } = pairsIn(lines);
  return (nodes) =>
    nodes.some(
      (node) => !isHeld(node) && (isMirrorInput(node, transistors, isHeld) || isTail(node)),
    );
}
