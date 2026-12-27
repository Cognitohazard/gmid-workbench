// The feedback loops of an exported netlist. A sheet says that feedback outside it holds a node through
// a gate (`feedback`), and it doesn't say which way the gate has to move. The sized circuit does: its
// small-signal solution at DC gives how far the node goes when the gate moves. Pure; zero DOM.

import { grouped } from '@gmid/circuit-drawing';
import { solveAt, withTies } from '../smallsignal/solve';
import { componentTerms, given, transistorTerms } from '../smallsignal/terms';
import { whyUnknown } from './flat';
import type { NetlistElement, SizedNetlist } from './spice';
import { GROUND } from './types';

/** The gain of a loop, from the departure of the nodes to the gate [V/V]. */
export const LOOP_GAIN = 1000;

/** A loop that holds the voltage of a node, or the mean voltage of several, through one gate. */
export interface SpiceLoop {
  readonly wires: readonly string[];
  readonly input: string;
  /** The mean change of the nodes when the gate rises by 1 V [V/V], or why it is not known. */
  readonly move: number | { readonly unknown: string };
}

/**
 * The loops of a sized netlist, one for each gate that its sheet names. `still` has the nodes that a
 * source of the netlist holds. The gate of every loop stands still too, except the one that moves, so
 * each loop is found with the others open.
 */
export function loopsOf(net: SizedNetlist, still: Iterable<string>): SpiceLoop[] {
  const loops = [...grouped(net.feedback, ({ input }) => input)].map(([input, entries]) => ({
    input,
    wires: entries.map(({ wire }) => wire),
  }));
  if (!loops.length) return [];
  const moveAt = movesIn(net, new Set([GROUND, ...still, ...loops.map(({ input }) => input)]));
  return loops.map((loop) => ({ ...loop, move: moveAt(loop.input, loop.wires) }));
}

/** How far the mean voltage of nodes goes when a gate rises by 1 V, with the nodes `still` held. */
function movesIn(
  net: SizedNetlist,
  still: ReadonlySet<string>,
): (input: string, wires: readonly string[]) => SpiceLoop['move'] {
  const [part] = net.unsupported;
  if (part) return () => ({ unknown: whyUnknown(part) });
  for (const { path, quantities } of net.devices)
    for (const quantity of ['gm', 'gds'])
      if (given(quantities, quantity) === undefined) {
        const unknown = `the result has no ${quantity} of ${path || 'the transistor'}`;
        return () => ({ unknown });
      }
  // A resistor of 0 Ω joins its two nodes, as a source does.
  const joins = ({ kind, value }: NetlistElement): boolean =>
    kind === 'V' || (kind === 'R' && value === 0);
  // The body of a transistor only adds to what its source does, so a table without gmb gives the same
  // direction.
  const terms = [
    ...net.devices.flatMap(({ path, on, quantities, isExchanged }) =>
      transistorTerms(path, on, { gmb: 0, ...quantities }, undefined, isExchanged),
    ),
    ...net.elements.flatMap((element) => {
      const { name, kind, between, value } = element;
      return kind === 'R' && !joins(element)
        ? componentTerms(name, kind, between, value ?? NaN)
        : [];
    }),
  ];
  const ties = net.elements.filter(joins).map(({ between }) => between);
  const solved = solveAt({ terms, uncharged: [], ...withTies(ties, still) }, 0);
  const unsolved = { unknown: 'the small-signal circuit at DC has no solution' };
  if ('kind' in solved) return () => unsolved;
  return (input, wires) => {
    const v = solved.voltages({ moves: new Map([[input, 1]]) });
    if ('kind' in v) return unsolved;
    const mean = wires.reduce((sum, w) => sum + (v.get(w)?.[0] ?? NaN), 0) / wires.length;
    return Number.isFinite(mean) ? mean : unsolved;
  };
}
