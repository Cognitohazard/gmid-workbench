// What stands on a node with a capacitance: the terminals of each transistor, and each capacitor with one
// end there. The count of the statements, the calculation and the report of a sheet read this one list, so
// an expression that reads `C(out)` leaves no part of the circuit out. It holds the wiring, and no table
// and no value. Pure; zero DOM.

import { isSignedByCgs, type TerminalCapacitance } from '../smallsignal/terms';
import { blocksWithoutSheet, flatCircuit, type FlatCircuit } from './flat';
import { originOfPart, originOfTransistor, STRUCTURE, type Origin } from './gate';
import { isLine } from './lines';
import { expressionSites } from './sites';
import type { CircuitGraph } from './graph';
import { partsOf, type Level, type SheetNames } from './meaning';
import { hasOneSign, magnitude, minus, NoSpan, pointSpan, product, sum, type Tilted } from './span';
import { PATH_SEP, TERMINALS, childPath, type Terminal } from './types';

/** A part that adds to the capacitance of a node. Its name is its path from the top of the circuit. */
export type NodePart =
  | {
      readonly kind: 'transistor';
      readonly name: string;
      /** The path of the level that sizes it. */
      readonly at: string;
      /** Its terminals on the node. */
      readonly on: readonly Terminal[];
    }
  | {
      readonly kind: 'capacitor';
      readonly name: string;
      /** The path of the level that its value is read at. */
      readonly at: string;
      readonly value: string;
    };

/** The parts that add to the capacitance of a node of the flat circuit, in the order of the file. One with
 *  every terminal on the node adds nothing. */
export function partsOn(flat: FlatCircuit, node: string): NodePart[] {
  const transistors = flat.devices.flatMap(({ name, at, on: nodes }): NodePart[] => {
    const on = TERMINALS.filter((t) => nodes[t] === node);
    return on.length && on.length < TERMINALS.length
      ? [{ kind: 'transistor', name, at: at.path, on }]
      : [];
  });
  const capacitors = flat.elements.flatMap(({ element, sheet, from, to }): NodePart[] =>
    element.kind === 'C' && (from === node) !== (to === node)
      ? [
          {
            kind: 'capacitor',
            name: childPath(sheet.inst, element.name),
            at: sheet.statedAt.path,
            value: String(element.value),
          },
        ]
      : [],
  );
  return [...transistors, ...capacitors];
}

/** The capacitance of some terminals of a transistor over a range (capacitanceOn), from what gives each of its columns
 *  there. Throws NoSpan where the sign of `cgs` is not known, and it is needed. */
export function capacitanceOver<T extends Tilted>(
  { terms }: TerminalCapacitance,
  column: (name: string) => T,
): T {
  const signed = (name: string): T => {
    const cgs = column('cgs').value;
    if (!hasOneSign(cgs)) throw new NoSpan({ kind: 'sign', expr: 'cgs', values: cgs });
    return cgs[0] < 0 ? minus(column(name)) : column(name);
  };
  return terms
    .map(([name, times]) =>
      product(
        pointSpan(times) as Tilted as T,
        isSignedByCgs(name) ? signed(name) : magnitude(column(name)),
      ),
    )
    .reduce(sum);
}

/** The capacitances of nodes that the expressions of one sheet of a tree read: each name there, with the
 *  node that it means in the flat circuit. */
export function capacitancesIn(
  tree: SheetNames,
  { at, path }: Pick<Level, 'at' | 'path'>,
): ReadonlyMap<string, string> {
  if (isLine(at)) return NONE;
  let known = READ.get(tree);
  if (!known) READ.set(tree, (known = new Map()));
  let nodes = known.get(path);
  if (!nodes) {
    const read = expressionSites(at).flatMap(({ exprs }) =>
      exprs.flatMap((expr) => [...tree.meanings(expr, path)]),
    );
    nodes = new Map(
      read.flatMap(([name, m]) => (m.kind === 'capacitance' ? [[name, m.name]] : [])),
    );
    known.set(path, nodes);
  }
  return nodes;
}
const NONE: ReadonlyMap<string, string> = new Map();
const READ = new WeakMap<SheetNames, Map<string, ReadonlyMap<string, string>>>();

/** The capacitances of nodes that the wiring leaves open, by their unknowns, each with what it waits on: a
 *  part on the node that is not supported or that is left out for a mistake, a block there without a sheet,
 *  or a transistor that does not name its four nodes, which can stand on any of them. */
export function openCapacitances(
  { unknowns }: CircuitGraph,
  { levels }: SheetNames,
): Map<string, Origin> {
  const nodes = unknowns.filter(({ kind }) => kind === 'capacitance');
  if (!nodes.length) return new Map();
  const { unsupported, unwired, halfWired } = flatCircuit(levels.values());
  const loose = [...unwired, ...halfWired].map((name) => originOfTransistor(name + PATH_SEP));
  const placed = [
    ...unsupported.map(({ name, nodes, leftOut }) => ({
      from: leftOut ? { level: '', name: STRUCTURE } : originOfPart(name),
      nodes,
    })),
    ...blocksWithoutSheet(levels.values()).map(({ path, nodes }) => ({
      from: { level: path, name: STRUCTURE },
      nodes,
    })),
  ];
  return new Map(
    nodes.flatMap(({ id }) => {
      const on = placed.filter(({ nodes }) => nodes.includes(partsOf(id).name));
      const [from] = [...on.map((x) => x.from), ...loose];
      return from ? [[id, from] as const] : [];
    }),
  );
}
