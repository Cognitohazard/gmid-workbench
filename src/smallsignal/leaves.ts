// What the conductances at an operating point tell: whether the circuit leaves the point by itself, and how far a
// small current moves its nodes. A small disturbance grows where the determinant of the conductances is negative,
// whatever the capacitances are. A positive one shows nothing, because a ring oscillator has a positive one too.
// Pure; zero DOM.

import { Calculation } from '../sheet/calculate';
import type { Circuit } from '../sheet/circuit';
import type { LinedSheet } from '../sheet/lines';
import { circuitOfSheet } from './sheet';
import { solveAt, type SmallSignalCircuit, type Solved } from './solve';

/** The most times that the effect of the errors is repeated (isAlwaysNegative). */
const MOST_REPEATS = 100;

/** The small-signal circuit of a sheet at the values that its searches found, without the transistors `without`
 *  that count as open circuits. Undefined where a conductance is not known. */
export function conductancesAt(
  circuit: Circuit,
  found: Readonly<Record<string, number>>,
  without?: ReadonlySet<string>,
): SmallSignalCircuit | undefined {
  const of = circuitOfSheet(new Calculation(circuit, { imposed: found }).run({}), without);
  return 'kind' in of ? undefined : of;
}

/** The node that a direct current [A] from one node to another one moves the most, with the change of its voltage
 *  [V]. Undefined where nothing gives a node its voltage. */
export function movedMost(
  circuit: SmallSignalCircuit,
  [from, to]: readonly [string, string],
  amps: number,
): { readonly node: string; readonly by: number } | undefined {
  const solved = solveAt(circuit, 0);
  const currents = new Map([
    [from, [-amps, 0]],
    [to, [amps, 0]],
  ] as const);
  const moved = 'kind' in solved ? solved : solved.voltages({ currents });
  if ('kind' in moved) return undefined;
  const [most] = [...moved].sort(([, [a]], [, [b]]) => Math.abs(b) - Math.abs(a));
  return most && { node: most[0], by: Math.abs(most[1][0]) };
}

/** The solution at DC of a circuit whose conductances have a negative determinant, and undefined for every other
 *  circuit. */
function negativeAt(circuit: SmallSignalCircuit | undefined): Solved | undefined {
  const solved = circuit && solveAt(circuit, 0);
  return solved && !('kind' in solved) && solved.isNegative ? solved : undefined;
}

/**
 * Whether the conductances of a sheet show that its circuit leaves the operating point that its searches
 * found, with the reads of the tables as they are.
 *
 * They never show it where a feedback loop outside the sheet holds a node. The loop can keep the circuit at the
 * point, and the sheet gives neither its gain nor the way that it moves its port.
 */
export function leavesPoint(circuit: Circuit, found: Readonly<Record<string, number>>): boolean {
  const { top } = circuit.tree;
  const hasLoop = Object.keys((top.at as LinedSheet).feedback ?? {}).length > 0;
  return !hasLoop && !!negativeAt(conductancesAt(circuit, found));
}

/**
 * Whether the determinant stays negative however far each conductance is off, up to its own error. `errors` has one
 * for each term of the circuit.
 *
 * The determinant is a straight line in each single conductance. So it keeps its sign if no such move makes the matrix
 * singular. A current at conductance l changes the voltage across the input of conductance k, and the error of k
 * turns this voltage into a current again. Where these currents shrink each time around, for all of them
 * together, no move within the errors makes the matrix singular.
 */
export function isAlwaysNegative(
  circuit: SmallSignalCircuit | undefined,
  errors: readonly number[],
): boolean {
  const solved = negativeAt(circuit);
  if (!circuit || !solved) return false;
  const moved = circuit.terms.flatMap((term, k) =>
    errors[k] > 0 ? [{ term, by: errors[k] }] : [],
  );
  const around = moved.map(({ term: from }) => {
    const v = solved.voltages({
      currents: new Map([
        [from.outOf, [-1, 0]],
        [from.into, [1, 0]],
      ]),
    });
    if ('kind' in v) return undefined;
    const at = (node: string): number => v.get(node)?.[0] ?? 0;
    return moved.map(({ term, by }) => by * Math.abs(at(term.plus) - at(term.minus)));
  });
  if (around.includes(undefined)) return false;
  let sizes = moved.map(() => 1);
  for (let i = 0; i < MOST_REPEATS && sizes.some((x) => x >= 1); i++)
    sizes = moved.map((_, k) => sizes.reduce((sum, x, l) => sum + around[l]![k] * x, 0));
  return sizes.every((x) => x < 1);
}
