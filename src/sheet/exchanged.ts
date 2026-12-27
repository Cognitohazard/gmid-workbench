// The transistors whose current is known to flow against their line. A table is read only in the direction that the
// line draws, so nothing gives such a transistor an operating point.
// Pure; zero DOM.

import { turnedAt } from './against';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import { boundsIn } from './directions';
import { searchedBehind } from './graph';
import { isLine } from './lines';
import { PATH_SEP, type AgainstPath } from './types';

/** Transistors, each by its level, with the nodes that its current flows between. */
export type Exchanged = ReadonlyMap<string, AgainstPath>;

/** Those that are not sized at a solution. */
export const exchangedIn = (circuit: Circuit, { sized }: Pick<Pass, 'sized'>): Exchanged =>
  new Map(
    [...knownExchanged(circuit)].filter(([path]) => {
      const sizing = sized.get(path)?.report;
      // Its line states the current with a minus sign, so the sign or the mark is what to change.
      const { quantity, isStated } = sizing?.notPositive ?? {};
      return !sizing?.ok && !(isStated && quantity === 'id');
    }),
  );

/** The same before anything is searched, where each such transistor has a V_DS that a search gives. No search finds
 *  one for a current against the line, and to try the whole range of several nodes takes long. */
export function exchangedBefore(circuit: Circuit): Exchanged {
  const known = knownExchanged(circuit);
  const waits = (path: string): boolean =>
    !circuit.levels.get(path)?.line?.states.id &&
    searchedBehind(circuit.graph, [`d:${path}vds`]).length > 0;
  return [...known.keys()].every(waits) ? known : new Map();
}

/** All of them, sized or not. A line that the reader left out can say that its current flows both ways. */
function knownExchanged(circuit: Circuit): Exchanged {
  const { top, tree } = circuit;
  if (isLine(top.at) || top.at.leftOut) return new Map();
  return new Map(
    [...boundsIn(circuit).exchanged.keys()].flatMap((path) => {
      const { flows } = turnedAt(tree, path.slice(0, -PATH_SEP.length));
      return flows ? [[path, flows] as const] : [];
    }),
  );
}
