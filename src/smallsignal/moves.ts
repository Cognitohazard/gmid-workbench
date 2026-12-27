// How far each node of a circuit moves when the current of one transistor is a little off, with the sizes fixed
// and the stated feedback loops closed. Kirchhoff's current law turns an error in a current into a voltage through
// the conductances. A drain current hardly changes with V_DS, so a node where only drains meet has to move far.
//
// The move alone says how far a node goes, and not why. The share of each conductance in it says why. Near the
// operating point everything here is a straight line, so one factored matrix gives all of it. Pure; zero DOM.

import { Matrix } from './matrix';
import type { DrainCurrent, SheetCircuit } from './sheet';
import { shareOf, solveAt, type Complex, type NodeValues, type Solved } from './solve';

/** How far off the current of one transistor is taken to be, as a share of it. */
export const CURRENT_ERROR = 0.01;
/** The least move [V] of a node that is said to be loose. A transistor in triode is a resistor, and an error of
 *  its current moves its drain by less. */
export const LEAST_MOVE = 0.01;
/** Output conductances hold a node where they have more than this share in its move. */
const MOST_SHARE = 0.5;

/** How far an error in the current of one transistor moves something. */
export interface Move {
  /** The transistor as a message names it. */
  readonly device: string;
  /** The move for an error of CURRENT_ERROR in its current [V]. It has a sign, so that two moves can be compared. */
  readonly by: number;
}

/** What holds a node that no source holds. */
export interface NodeMoves {
  /** The move for each transistor that moves the node, the largest one first. */
  readonly moves: readonly [Move, ...Move[]];
  /** The share of all output conductances in the largest move. The shares of all conductances add up to 1, and one
   *  can be negative: at the output of a cascode, gm has -1 and the output conductances have 2. */
  readonly gds: number;
  /** For a node that shares its loop with others: how far it moves from the one that it moves furthest from. The
   *  loop holds only their mean. */
  readonly apart?: Move & { readonly node: string };
}

/** Two moves count as equal where they are closer than this, such as those of the two halves of an amplifier. */
const SAME = 1e-3;

/** Some things with the largest first. Equal ones (SAME) stand in the order of their names, because the order in
 *  which a sheet lists its parts must not change a result. */
export function largestFirst<T>(
  things: readonly T[],
  sizeOf: (thing: T) => number,
  nameOf: (thing: T) => string,
): T[] {
  const left = [...things].sort((a, b) => sizeOf(b) - sizeOf(a));
  const sorted: T[] = [];
  while (left.length) {
    const least = (1 - SAME) * sizeOf(left[0]);
    const smaller = left.findIndex((thing) => sizeOf(thing) < least);
    const equal = left.splice(0, smaller < 0 ? left.length : smaller);
    sorted.push(...equal.sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1)));
  }
  return sorted;
}
const sizeOf = ({ by }: Pick<Move, 'by'>): number => Math.abs(by);

const at = (values: NodeValues, node: string): number => values.get(node)?.[0] ?? 0;

/**
 * What one ampere into each node adds to the voltage of one node, with the loops closed [V/A].
 *
 * The port of a loop moves so that the mean of the nodes that the loop holds stays. By superposition, this adds
 * the part of each port to the answer without the loops. So the loops take one small set of equations, with one
 * unknown for each port. Undefined where a loop can't hold its nodes.
 */
function closedLoops(
  { held, loops }: SheetCircuit,
  solved: Solved,
): ((node: string) => NodeValues | undefined) | undefined {
  // Nothing is left for a loop at a node that a source holds too.
  const ports = [...loops].flatMap(([port, all]) => {
    const nodes = all.filter((node) => !held.has(node));
    return nodes.length ? [{ port, nodes }] : [];
  });
  const closed = ports.flatMap(({ port, nodes }) => {
    const byPort = solved.voltages({ moves: new Map([[port, 1]]) });
    const ofMean = solved.toOutput(new Map(nodes.map((node) => [node, 1 / nodes.length])));
    return 'kind' in byPort || 'kind' in ofMean ? [] : [{ nodes, byPort, ofMean }];
  });
  if (closed.length < ports.length) return undefined;
  const matrix = new Matrix(closed.length);
  closed.forEach(({ nodes }, i) =>
    closed.forEach(({ byPort }, j) => {
      const mean = nodes.reduce((sum, node) => sum + at(byPort, node), 0) / nodes.length;
      matrix.add(i, j, mean, 0);
    }),
  );
  if (matrix.factor() !== undefined) return undefined;
  return (node) => {
    const open = solved.toOutput(new Map([[node, 1]]));
    if ('kind' in open) return undefined;
    const x = matrix.vector();
    closed.forEach(({ byPort }, j) => (x.re[j] = at(byPort, node)));
    matrix.solveTransposed(x);
    const byLoops = (from: string): number =>
      closed.reduce((sum, { ofMean }, i) => sum + x.re[i] * at(ofMean, from), 0);
    return new Map(
      [...open].map(([from, [v]]): [string, Complex] => [from, [v - byLoops(from), 0]]),
    );
  };
}

/** What holds each node of a circuit that no source holds. Empty where the circuit leaves its operating point by
 *  itself, because a node moves away from any error there. A feedback loop can keep such a circuit at the point,
 *  and the sheet doesn't say how. */
export function nodeMoves(circuit: SheetCircuit): ReadonlyMap<string, NodeMoves> {
  const solved = solveAt(circuit, 0);
  if ('kind' in solved || solved.isNegative) return new Map();
  const transferTo = closedLoops(circuit, solved);
  if (!transferTo) return new Map();
  const { terms, currents, held, follows, loops } = circuit;
  const nodes = new Set([...terms.flatMap(({ outOf, into }) => [outOf, into]), ...follows.keys()]);
  const transfer = new Map(
    [...nodes].flatMap((node) => {
      const z = transferTo(node);
      return z ? [[node, z] as const] : [];
    }),
  );
  const moveOf = (node: string, { outOf, into, id }: DrainCurrent): number => {
    const z = transfer.get(node);
    return z ? CURRENT_ERROR * id * (at(z, into) - at(z, outOf)) : 0;
  };
  /** The moves of a voltage, the largest one first. */
  const sorted = (move: (current: DrainCurrent) => number): Move[] =>
    largestFirst(
      currents
        .map((current) => ({ device: current.part, by: move(current) }))
        .filter(({ by }) => by !== 0),
      sizeOf,
      ({ device }) => device,
    );
  const shareOfGds = (node: string, { device, by }: Move): number => {
    const current = currents.find(({ part }) => part === device)!;
    const v = new Map([...nodes].map((n): [string, Complex] => [n, [moveOf(n, current), 0]]));
    const shares = terms.map((term) =>
      // A larger conductance makes the move smaller.
      term.quantity === 'gds' ? -shareOf(term, v, transfer.get(node)!, [by, 0], 0)![0] : 0,
    );
    return shares.reduce((sum, share) => sum + share, 0);
  };
  const apartIn = (node: string): NodeMoves['apart'] => {
    const others = [...loops.values()].find((all) => all.includes(node)) ?? [];
    const furthest = others.flatMap((other) =>
      sorted((current) => moveOf(node, current) - moveOf(other, current))
        .slice(0, 1)
        .map((move) => ({ ...move, node: other })),
    );
    return largestFirst(furthest, sizeOf, (move) => move.node)[0];
  };
  return new Map(
    [...transfer.keys()].flatMap((node): [string, NodeMoves][] => {
      if (held.has(node)) return [];
      const [first, ...rest] = sorted((current) => moveOf(node, current));
      if (!first) return [];
      const apart = apartIn(node);
      return [
        [node, { moves: [first, ...rest], gds: shareOfGds(node, first), ...(apart && { apart }) }],
      ];
    }),
  );
}

/** Whether only output conductances hold a node. They can hold it well, such as those of a transistor in triode. */
export const isHeldByGds = ({ gds }: NodeMoves): boolean => gds > MOST_SHARE;

/** Whether only output conductances hold a node, and a small error moves it far. */
export const isLoose = (moves: NodeMoves): boolean =>
  isHeldByGds(moves) && Math.abs(moves.moves[0].by) > LEAST_MOVE;

/**
 * The nodes of a circuit that only output conductances hold, one for each cause. The first stage of a two-stage
 * amplifier moves with its output. So a node is left out where the transistor that moves it most moves another node
 * of the list at least as far. A node that a stated loop holds is left out as well.
 */
export function looseNodes(
  { loops }: SheetCircuit,
  moves: ReadonlyMap<string, NodeMoves>,
): string[] {
  const most = (node: string): Move => moves.get(node)!.moves[0];
  const size = (node: string, device: string): number =>
    Math.abs(moves.get(node)!.moves.find((move) => move.device === device)?.by ?? 0);
  const loose = [...moves].flatMap(([node, of]) => (isLoose(of) ? [node] : []));
  const listed: string[] = [];
  for (const node of largestFirst(
    loose,
    (name) => sizeOf(most(name)),
    (name) => name,
  )) {
    const { device, by } = most(node);
    if (!listed.some((other) => size(other, device) >= (1 - SAME) * Math.abs(by)))
      listed.push(node);
  }
  const isHeld = new Set([...loops.values()].flat());
  return listed.filter((node) => !isHeld.has(node));
}
