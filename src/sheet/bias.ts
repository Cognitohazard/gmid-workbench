// The nodes of a circuit that take a bias current: the input of a mirror, and the common source of a pair.
// The connections tell them. What the screen calls a source outside the circuit follows from this, and so
// does what a sized design keeps when a supply or a load moves.
//
// Pure; zero DOM.

import { isPair, isSupply, type PlacedTransistor } from '@gmid/circuit-drawing';
import { flatCircuit, transistorsOf } from './flat';
import type { LinedSheet } from './lines';
import { treeOf } from './structure';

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

/** The transistors of a sheet with those of its blocks, the nodes of the two sides of each pair, and
 *  whether a node is the common source of one. */
export function pairsIn(lines: LinedSheet) {
  const transistors = transistorsOf(flatCircuit(treeOf(lines).levels.values()));
  const isHeld = (node: string): boolean => isSupply(node, transistors);
  const pairs = transistors.flatMap((a, i) =>
    transistors.slice(i + 1).flatMap((b) => (isPair(a, b, isHeld) ? [[a.nodes, b.nodes]] : [])),
  );
  const isTail = (node: string): boolean => !isHeld(node) && pairs.some(([{ s }]) => s === node);
  return { transistors, isHeld, isTail, pairs };
}

/** Whether a current into one of some nodes of the top sheet sets the bias of the circuit: at the input of
 *  a mirror, or at the common source of a pair. */
export function takesBias(lines: LinedSheet): (nodes: readonly string[]) => boolean {
  const { transistors, isHeld, isTail } = pairsIn(lines);
  return (nodes) =>
    nodes.some((node) => !isHeld(node) && (isMirrorInput(node, transistors) || isTail(node)));
}
