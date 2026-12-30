// What the tests of the engine read of a circuit with its transistors as lines (lines.ts).

import { currentTermOf, nodeRules } from './balances';
import { typedBounds } from './bounds';
import { asStated, type Circuit } from './circuit';
import { componentId } from './currents';
import { flatCircuit, sizedAt, type FlatElement } from './flat';
import { axesOf, signsOf } from './forms';
import { add, atomPoly, constantOf, replaced, scale, type Poly } from './linear';
import type { LinedSheet } from './lines';
import { atMostOnePoint, type OnePoint, type SizedCircuit } from './onepoint';
import { currentId, ENDS, relationsIn } from './relations';
import { GROUND, nodesOn } from './types';
import { nodeId } from './voltages';

/** Whether a sheet with fixed sizes has at most one operating point. */
export const onePointOf = (circuit: Circuit): OnePoint => atMostOnePoint(sizedCircuitOf(circuit));

/** A sheet with fixed sizes as a circuit, with each statement about its voltages and its currents. */
function sizedCircuitOf({ top, tree, levels }: Circuit): SizedCircuit {
  const all = relationsIn(asStated(top.at as LinedSheet));
  const { of, said, rowOf } = typedBounds(all, { rounding: 0, directions: new Map() });
  const numberOf = (id: string): number | undefined => {
    const [least, most] = of(id);
    return least === most ? least : undefined;
  };
  const flat = flatCircuit(tree.levels.values());
  const currentOf = (e: FlatElement): number | undefined => numberOf(componentId(e));
  const voltageOf = (w: string): number | undefined => (w === GROUND ? 0 : numberOf(nodeId(w)));
  const volt = (w: string): Poly => (w === GROUND ? new Map() : atomPoly(w));

  // Each unknown of the sheet that the circuit has, in voltages of nodes and in currents.
  const rules = nodeRules(flat, currentOf);
  const wires = new Set([
    ...flat.devices.flatMap(({ on }) => nodesOn(on)),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  const forms = new Map([...wires].map((w) => [nodeId(w), volt(w)]));
  for (const { currents } of rules.values())
    for (const c of currents) forms.set(currentId(c), atomPoly(currentTermOf(c)));
  for (const { at, line, on } of flat.devices) {
    const signs = signsOf(line.polarity, axesOf(levels.get(at.path)?.table));
    if (typeof signs === 'string') continue;
    for (const [q, [a, b]] of Object.entries(ENDS))
      forms.set(
        `d:${at.path}${q}`,
        scale(add(volt(on[a]), volt(on[b]), -1), q === 'vsb' ? signs.k : signs.m),
      );
  }
  const rows = all.statements
    .map(rowOf)
    .filter((row) => [...row.keys()].every((id) => id === '' || forms.has(id)));
  return {
    flat,
    // No current balances where a source holds a node, or where only gates connect to a node with a known voltage.
    held: new Set([
      ...[...flat.levels, ...flat.toFind].map(({ wire }) => wire),
      ...[...wires].filter((w) => !rules.has(w) && voltageOf(w) !== undefined),
    ]),
    lines: rows
      .map((row) => replaced(row, (id) => forms.get(id)))
      .filter((line) => constantOf(line) === undefined),
    currentOf,
    sizedOn: ({ at }) => ({
      table: levels.get(at.path)?.table,
      L: numberOf(`d:${sizedAt(at).path}L`) ?? NaN,
    }),
    ohmsOrVolts: ({ element, sheet: { statedAt } }) => {
      const expr = String(element.value);
      return constantOf(said({ expr, binds: tree.reads(expr, statedAt.path).binds }));
    },
    reach: (w) => {
      const v = voltageOf(w);
      return v === undefined ? undefined : [v, v];
    },
  };
}
