// Circuits for the tests of the small-signal solution, and the questions that they ask. Outside the vitest
// glob, and not exported from the package.

import { DRAIN_SHARES, withoutColumns } from '../demo';
import { table } from '../sheet/library.fixtures';
import type { DeviceTable } from '../types';
import {
  currentOf,
  shareOf,
  solveAt,
  type Complex,
  type Drive,
  type NodeValues,
  type NoSolution,
  type SmallSignalCircuit,
} from './solve';
import {
  capacitancesOf,
  componentTerms,
  transistorTerms,
  type Quantities,
  type Term,
} from './terms';
import { columnOf } from '../read';

/** The demo device with these capacitances beside its gate capacitance, as shares of it, and no other. */
export const withShares = (shares: Readonly<Record<string, number>>): DeviceTable => {
  const { grid } = withoutColumns(table, Object.keys(DRAIN_SHARES));
  const cgg = columnOf(grid, 'cgg')!;
  const more = Object.entries(shares).map(([k, x]) => [k, cgg.map((c) => c * x)] as const);
  return { ...table, grid: { ...grid, quantities: new Map([...grid.quantities, ...more]) } };
};
/** The capacitances as a simulator exports them for a transistor in saturation: two terminals have the
 *  negative of the capacitance between them. */
export const TO_GATE = { cdd: 0.2, css: 0.8, cgd: -0.05, cgs: -0.85 };
export const ALL_SHARES = { ...TO_GATE, cdg: -0.35, csg: -0.5, cds: 0.4, csd: 0.001 };

/** A circuit from one entry for each part, and the nodes that a source holds beside ground. A transistor is
 *  its drain, gate, source and body nodes with its quantities. A component is its kind and its two nodes
 *  with its value. */
export function circuitOf(
  parts: Readonly<Record<string, readonly [string, Quantities | number]>>,
  held: readonly string[],
  follows: Readonly<Record<string, string>> = {},
): SmallSignalCircuit {
  const terms: Term[] = [];
  const uncharged: { part: string; quantity: string }[] = [];
  for (const [part, [nodes, value]] of Object.entries(parts)) {
    if (typeof value === 'number') {
      const [kind, from, to] = nodes.split(' ');
      terms.push(...componentTerms(part, kind as 'R' | 'C', [from, to], value));
      continue;
    }
    const [d, g, s, b] = nodes.split(' ');
    const caps = capacitancesOf(value);
    if ('missing' in caps) uncharged.push({ part, quantity: caps.missing });
    const between = 'missing' in caps ? undefined : caps.between;
    terms.push(...transistorTerms(part, { d, g, s, b }, value, between));
  }
  return {
    terms,
    held: new Set(['gnd', ...held]),
    follows: new Map(Object.entries(follows)),
    uncharged,
  };
}

/** What a function gives where the circuit has an answer. */
export function answer<T extends object>(result: T | NoSolution): T {
  if ('kind' in result) throw new Error(`no answer: ${JSON.stringify(result)}`);
  return result;
}

export const moving = (moves: Readonly<Record<string, number>>): Drive => ({
  moves: new Map(Object.entries(moves)),
});
export const into = (node: string): Drive => ({ currents: new Map([[node, [1, 0]]]) });
export const at = (nodes: Readonly<Record<string, number>>): ReadonlyMap<string, number> =>
  new Map(Object.entries(nodes));

/** The voltage of every node of a circuit for a question. */
export const voltagesAt = (circuit: SmallSignalCircuit, f: number, drive: Drive): NodeValues =>
  answer(answer(solveAt(circuit, f)).voltages(drive));

/** The voltage of one node. */
export const voltageAt = (
  circuit: SmallSignalCircuit,
  f: number,
  drive: Drive,
  node: string,
): Complex => voltagesAt(circuit, f, drive).get(node)!;

/** How far two numbers are apart, relative to the second one. */
export const apart = (a: Complex, b: Complex): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.hypot(b[0], b[1]);

/** The change of an output when held nodes move, from what a current into each node adds to the output:
 *  each term that a held node drives puts its current into the circuit. */
export function fromCurrents(
  circuit: SmallSignalCircuit,
  f: number,
  moves: Readonly<Record<string, number>>,
  out: Readonly<Record<string, number>>,
): Complex {
  const z = answer(answer(solveAt(circuit, f)).toOutput(at(out)));
  const v: NodeValues = new Map(Object.entries(moves).map(([node, move]) => [node, [move, 0]]));
  let [re, im] = [0, 0];
  for (const term of circuit.terms) {
    const [a, b] = currentOf(term, v, f);
    const [to, from] = [z.get(term.into)!, z.get(term.outOf)!];
    const [c, d] = [to[0] - from[0], to[1] - from[1]];
    re += a * c - b * d;
    im += a * d + b * c;
  }
  return [re, im];
}

/** The sum of the shares of every term in one output, for one question. */
export function sharesOf(
  circuit: SmallSignalCircuit,
  f: number,
  drive: Drive,
  node: string,
): Complex {
  const solved = answer(solveAt(circuit, f));
  const v = answer(solved.voltages(drive));
  const z = answer(solved.toOutput(at({ [node]: 1 })));
  let [re, im] = [0, 0];
  for (const term of circuit.terms) {
    const [a, b] = shareOf(term, v, z, v.get(node)!, f)!;
    re += a;
    im += b;
  }
  return [re, im];
}

/** The largest sum of currents at a free node, relative to the largest current of a term there. `v` has the
 *  voltages, and no current enters from outside. A node whose largest current is below 1e-12 of the largest
 *  in the circuit carries no signal, such as a node of a bias block, and only rounding remains there. */
export function imbalanceOf(circuit: SmallSignalCircuit, v: NodeValues, f: number): number {
  const sums = new Map<string, { sum: [number, number]; most: number }>();
  for (const term of circuit.terms) {
    const [re, im] = currentOf(term, v, f);
    for (const [node, sign] of [
      [term.outOf, 1],
      [term.into, -1],
    ] as const) {
      if (circuit.held.has(node)) continue;
      const at = sums.get(node) ?? { sum: [0, 0], most: 0 };
      at.sum[0] += sign * re;
      at.sum[1] += sign * im;
      at.most = Math.max(at.most, Math.hypot(re, im));
      sums.set(node, at);
    }
  }
  const nodes = [...sums.values()];
  const largest = Math.max(...nodes.map(({ most }) => most));
  const carrying = nodes.filter(({ most }) => most > 1e-12 * largest);
  return Math.max(0, ...carrying.map(({ sum, most }) => Math.hypot(...sum) / most));
}
