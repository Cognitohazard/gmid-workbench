// The parts of an opened circuit and the nodes that they join. A current probe is a wire, and a part that
// does nothing is left out. A sheet and a drawing of one netlist both start here, so they have the same
// parts on the same nodes. Pure; zero DOM.

import { isGlobalNode } from './circuit';
import { isProbe } from './probes';
import type {
  CircuitElement,
  CircuitOther,
  CircuitTransistor,
  SpiceCircuit,
  SpiceFile,
  Statement,
} from './types';

/** What the designer has to know about a part. */
export type Note = (part: Statement, reason: string) => void;

/** The names of the terminals of a part that is no transistor and no element, in the order of a SPICE line.
 *  A terminal without a name has its place in the line, from 1. */
const TERMINALS_OF: Readonly<Record<string, readonly string[]>> = {
  D: ['anode', 'cathode'],
  Q: ['c', 'b', 'e', 's'],
  J: ['d', 'g', 's'],
  Z: ['d', 'g', 's'],
};
export const terminalName = (kind: string, i: number): string =>
  TERMINALS_OF[kind]?.[i] ?? String(i + 1);

/** The keys of the global nodes that a circuit has. */
export const globalNodes = (circuit: SpiceCircuit, file: SpiceFile): string[] =>
  circuit.nodes.map((n) => n.key).filter((k) => isGlobalNode(k, file));

/** The nodes that others can reach, without ground, where `at` gives the node that a key stands for. A
 *  global node is one of them, because another circuit reaches it by its name. */
export function outerNodes(
  circuit: SpiceCircuit,
  file: SpiceFile,
  at: (key: string) => string,
): string[] {
  const all = [...circuit.ports, ...globalNodes(circuit, file)];
  return [...new Set(all.map(at))].filter((k) => k !== '0');
}

/** Whether a part does nothing because one node joins these terminals: the two ends of a component, or
 *  the drain, the gate and the source of a transistor. */
export const onOneNode = (terminals: readonly string[]): boolean =>
  terminals.every((n) => n === terminals[0]);

/** The parts of a circuit on the nodes that `at` gives. */
export function connectedParts(
  { transistors, elements, others }: Pick<SpiceCircuit, 'transistors' | 'elements' | 'others'>,
  at: (key: string) => string,
  note: Note,
): { transistors: CircuitTransistor[]; elements: CircuitElement[]; others: CircuitOther[] } {
  const isAbsent = (p: CircuitTransistor | CircuitElement | CircuitOther): boolean => {
    if (p.copies.value !== 0) return false;
    note(p, `${p.name} has zero copies, so it is left out.`);
    return true;
  };
  return {
    transistors: transistors.flatMap((t): CircuitTransistor[] => {
      const { name } = t;
      const [d, g, s, b] = [at(t.nodes.d), at(t.nodes.g), at(t.nodes.s), at(t.nodes.b)];
      if (isAbsent(t)) return [];
      if (onOneNode([d, g, s])) {
        note(t, `${name} has its drain, gate and source on one node, so it is left out.`);
        return [];
      }
      if (d === s)
        note(t, `${name} has its drain and its source on one node, so it is a capacitor.`);
      else if (d === b) {
        note(t, `${name} has its drain at its body, so its drain and its source are exchanged.`);
        return [{ ...t, nodes: { d: s, g, s: d, b } }];
      }
      return [{ ...t, nodes: { d, g, s, b } }];
    }),
    elements: elements.flatMap((e): CircuitElement[] => {
      const [a, b] = [at(e.between[0]), at(e.between[1])];
      if (isProbe(e) || isAbsent(e)) return [];
      if (onOneNode([a, b])) {
        note(e, `${e.name} has both ends on one node, so it is left out.`);
        return [];
      }
      return [{ ...e, between: [a, b] }];
    }),
    others: others.filter((o) => !isAbsent(o)).map((o) => ({ ...o, nodes: o.nodes.map(at) })),
  };
}

/** A voltage as a sum of sources, each with its sign. */
export type Terms<S> = readonly { sign: 1 | -1; source: S }[];

/** The voltage of every node that a chain of voltage sources joins to one of the `references`, and the
 *  sources that no such chain uses. `follows` tells whether a chain goes through a source, from one of
 *  its nodes to the other. */
export function heldBySources<S extends Pick<CircuitElement, 'kind' | 'between'>>(
  elements: readonly S[],
  references: readonly string[],
  follows: (source: S, from: string, to: string) => boolean,
): { held: Map<string, Terms<S>>; rest: Set<S> } {
  const sources = elements.filter((e) => e.kind === 'V');
  const rest = new Set(sources);
  const held = new Map<string, Terms<S>>(references.map((key) => [key, []]));
  // The map grows while the loop runs, so a chain is followed to its end.
  for (const [node, terms] of held)
    for (const source of sources) {
      const [from, to] = source.between;
      const [next, sign] = from === node ? ([to, -1] as const) : ([from, 1] as const);
      if ((from !== node && to !== node) || held.has(next)) continue;
      if (!follows(source, node, next)) continue;
      held.set(next, [...terms, { sign, source }]);
      rest.delete(source);
    }
  return { held, rest };
}

/** Whether a source of a circuit only sets a voltage of the circuit itself. Another circuit sets the
 *  voltages of the `ports`, so a source at a port stays a part. No other circuit uses the top level. */
export const setsVoltage =
  ({ top }: SpiceCircuit, ports: readonly string[]) =>
  (from: string, to: string): boolean =>
    top === true || !(ports.includes(from) || ports.includes(to));
