// The ports of a sheet that wait for a bias current. The connections tell them, because a designer brings a
// current to the input of a mirror, and not a voltage.
//
// Pure; zero DOM.

import { nodeRules } from '../balances';
import { isMirrorInput } from '../bias';
import { flatCircuit, supplyTest, transistorsOf } from '../flat';
import type { LinedSheet } from '../lines';
import { treeOf } from '../structure';
import { GROUND } from '../types';
import { namesIn } from './entries';
import type { FileElement, FileSheet } from './form';
import { freeName } from './typed';

/**
 * The current source for each port that waits for a bias current, ready for `add`, without a value. Such a
 * port is the input of a mirror, and it is no supply. Only transistors carry its currents, and all of them
 * flow one way. `lines` are those of `file`.
 */
export function biasSources(file: FileSheet, lines: LinedSheet): Omit<FileElement, 'value'>[] {
  const flat = flatCircuit(treeOf(lines).levels.values());
  const transistors = transistorsOf(flat);
  const isSupply = supplyTest(flat);
  // A part that is not supported can bring a current.
  const unknown = new Set(flat.unsupported.flatMap(({ currentAt }) => currentAt));
  const taken = new Set([...namesIn(file, 'part'), ...namesIn(file, 'value')].map(String));
  return [...nodeRules(flat, () => 1)].flatMap(([node, { currents, rule }]) => {
    if (rule !== 'fed' || unknown.has(node) || isSupply(node)) return [];
    if (!currents.every((c) => 'device' in c) || !isMirrorInput(node, transistors, isSupply))
      return [];
    const name = freeName(`I_${node}`, taken);
    taken.add(name);
    const between: FileElement['between'] = currents[0].into < 0 ? [GROUND, node] : [node, GROUND];
    return [{ name, kind: 'I', between, testbench: true }];
  });
}
