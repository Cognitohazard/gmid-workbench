// Current probes. A schematic measures a current with a 0 V source in the wire, so the two nodes of
// such a source are one node of the circuit.

import { unionFind } from '../sheet/nodes';
import type { CircuitElement, SpiceCircuit } from './types';

/** Whether a source is a current probe: 0 V at DC, and nothing else. */
export const isProbe = (e: CircuitElement): boolean =>
  e.kind === 'V' && e.value?.value === 0 && !e.varies;

/** The nodes of a circuit with the two nodes of every current probe as one. `keyOf` gives the key
 *  that stands for a node: ground, then a port, then the first in the file, which is the order that
 *  `rank` counts. */
export function probesJoined(circuit: SpiceCircuit): {
  keyOf: (key: string) => string;
  rank: (key: string) => number;
} {
  const order = new Map(circuit.nodes.map((n, i) => [n.key, i]));
  const ports = new Set(circuit.ports);
  const rank = (k: string): number =>
    k === '0' ? -1 : (order.get(k) ?? Infinity) + (ports.has(k) ? 0 : circuit.nodes.length);
  const { find, union } = unionFind();
  for (const e of circuit.elements.filter(isProbe)) {
    const [a, b] = e.between.map(find);
    if (rank(a) < rank(b)) union(a, b);
    else union(b, a);
  }
  return { keyOf: find, rank };
}
