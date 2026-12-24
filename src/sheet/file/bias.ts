// The ports of a sheet that wait for a bias current. The connections tell them, because a designer brings a
// current to a transistor that has its gate at its drain, and not a voltage.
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
 * The current source for each port that waits for a bias current, ready for `add`, without a value. The
 * gate and the drain of one transistor are on such a port, and it is no supply. Only transistors carry
 * its currents, and all of them flow one way. `lines` are those of `file`.
 */
export function biasSources(file: FileSheet, lines: LinedSheet): Omit<FileElement, 'value'>[] {
  const flat = flatCircuit(treeOf(lines).levels.values());
  const transistors = transistorsOf(flat);
  const unknown = nodesOfUnsupported(flat);
  const taken = new Set([...namesIn(file, 'part'), ...namesIn(file, 'value')].map(String));
  return [...nodeRules(flat, () => 1)].flatMap(([node, { currents, rule }]) => {
    if (rule !== 'fed' || unknown.has(node) || isSupply(node, transistors)) return [];
    if (!currents.every((c) => 'device' in c)) return [];
    const diode = currents.find(({ on, end }) => end === 'd' && on.g === node && on.s !== node);
    if (!diode) return [];
    const name = freeName(`I_${node}`, taken);
    taken.add(name);
    const between: FileElement['between'] = diode.into < 0 ? [GROUND, node] : [node, GROUND];
    return [{ name, kind: 'I', between, testbench: true }];
  });
}
