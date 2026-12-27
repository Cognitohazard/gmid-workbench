// The nodes of a sized design that only the output resistances of its transistors hold. A small error in a current
// moves such a node far, so it needs feedback in a real circuit. This says how far a node moves, which transistor
// moves it most, and which one leaves saturation first where that comes before. At another condition, it says
// which required voltages have moved away. It changes no verdict. Pure; zero DOM.

import {
  CURRENT_ERROR,
  isHeldByGds,
  LEAST_MOVE,
  looseNodes,
  nodeMoves,
  type NodeMoves,
} from '../smallsignal/moves';
import { circuitOfSheet, type SheetCircuit } from '../smallsignal/sheet';
import type { Pass } from './calculate';
import { headroomAt } from './checks';
import { flatCircuit } from './flat';
import { conductancesOf, foundPoint, missesIn, searchedIn, toleranceOf } from './foundpoint';
import type { HeldDesign } from './held';
import { atRangeEnd } from './sized';
import { slopesAt, stepped } from './step';
import { treeOf } from './structure';
import type { RangeEndReport, SheetResult } from './types';
import { nodeId } from './voltages';

/** A node that only output resistances hold. */
export interface LooseNode {
  readonly node: string;
  /** The transistor that leaves saturation first, and the error in a current that takes it there, as a share. The
   *  current is that of the transistor that moves the node most. Present only where this error is at most
   *  CURRENT_ERROR. */
  readonly leaves?: {
    readonly device: string;
    readonly error: number;
    /** For each transistor that moves the node: the error in its current that takes any transistor out of
     *  saturation, in the order of the moves. */
    readonly errors: readonly { readonly device: string; readonly error: number }[];
  };
}

/** A required voltage that no feedback loop holds, at a point where it is not the one that the design requires. */
export interface MovedNode {
  readonly node: string;
  /** Its voltage at the design point, and here [V]. */
  readonly from: number;
  readonly to: number;
}

/** What holds the nodes of a design. Each node has its name in the circuit, as in NodesReport. */
export interface HeldNodes {
  readonly nodes: Readonly<Record<string, NodeMoves>>;
  /** The nodes that only output resistances hold, one for each cause, the one that moves furthest first. */
  readonly loose: readonly LooseNode[];
}

/** The voltage of a node in a run, by its name in the circuit. */
const voltageIn = ({ nodes }: Pick<SheetResult, 'nodes'>, node: string): number | undefined =>
  nodes?.levels[node]?.level;

/**
 * What holds each node of a design at its design point. The run that sized the design gives every voltage there, so
 * nothing is searched. A search of the held design could fail exactly where a node is loose, because its currents
 * then hardly change with the voltage. The gates of the design have to stay (HoldOptions.gatesStay).
 */
export function heldNodes(design: HeldDesign): HeldNodes | undefined {
  const pass = foundPoint(design);
  const circuit = circuitOfSheet(pass);
  if ('kind' in circuit) return undefined;
  const nodes = nodeMoves(circuit);
  const loose = looseNodes(circuit, nodes).map((node): LooseNode => {
    const leaves = leavesFirst({ pass, circuit, nodes }, node);
    return { node, ...(leaves && { leaves }) };
  });
  return { nodes: Object.fromEntries(nodes), loose };
}

/** The required voltages of a design that have moved at a point because only output resistances hold them there.
 *  A circuit with several operating points, such as a latch, gives none. Its voltages can be those of another state
 *  at the point, and no feedback loop would change that. */
export function movedNodes(
  design: HeldDesign,
  point: Pick<SheetResult, 'nodes' | 'solved' | 'blocks' | 'operatingPoints'> &
    Pick<RangeEndReport, 'set'>,
): MovedNode[] {
  const { set } = point;
  const { written, sized } = design;
  if ([sized, point].some(({ operatingPoints }) => (operatingPoints?.points.length ?? 0) > 1))
    return [];
  const { required = {} } = atRangeEnd(design.sheet, set);
  // A requirement stays where a loop holds the voltage, and at an end of its own range.
  const freed = Object.keys(written.required ?? {}).filter(
    (left) => !Object.hasOwn(required, left),
  );
  const tree = treeOf(written);
  const moved = [...new Set(freed.flatMap((left) => tree.nodesRead(left)))].flatMap((node) => {
    const [from, to] = [voltageIn(sized, node), voltageIn(point, node)];
    if (from === undefined || to === undefined) return [];
    return Math.abs(to - from) > LEAST_MOVE ? [{ node, from, to }] : [];
  });
  const circuit = moved.length ? conductancesOf(design, set, point) : undefined;
  if (!circuit) return [];
  const nodes = nodeMoves(circuit);
  return moved.filter(({ node }) => {
    const moves = nodes.get(node);
    // Where the node has moved so far that a transistor is in triode, a small error hardly moves it any more.
    return moves && isHeldByGds(moves);
  });
}

/** The calculation of a design at its design point, with what holds its nodes. */
interface Calculated {
  readonly pass: Pass;
  readonly circuit: SheetCircuit;
  readonly nodes: ReadonlyMap<string, NodeMoves>;
}

/** The searched value that a node has for its voltage, by its path. Undefined where the voltage follows from
 *  another quantity, such as the V_GS of a transistor. */
function searchedAt({ of: { order } }: Pass, node: string): string | undefined {
  let step = order.givenBy.get(order.cell.get(nodeId(node)) as number);
  while (step?.kind === 'expression') {
    const [cell, ...more] = step.reading.cells;
    if (!cell || more.length || step.reading.src !== cell[0]) return undefined;
    step = order.givenBy.get(cell[1]);
  }
  const id = step?.kind === 'param' ? `${step.level}${step.name}` : '';
  return order.sides.get(id)?.calculated === false ? id : undefined;
}

/** The least headroom of some transistors in one calculation. */
interface Least {
  readonly device: string;
  /** V_DS - V_DSAT [V]. */
  readonly room: number;
  /** The error in a current that gives this calculation, in CURRENT_ERROR. */
  readonly error: number;
}

/** How close to its edge of saturation a transistor is found [V], and the most calculations that this takes. */
const EDGE = 1e-4;
const MOST_RUNS = 20;

/** The calculation at which the least headroom reaches zero. `at` calculates a point, `room` is the headroom at
 *  zero, and `guess` is about where the edge lies. Undefined where an error of CURRENT_ERROR doesn't reach it. */
function edgeOf(
  at: (x: number) => Least | undefined,
  room: number,
  guess: number,
): Least | undefined {
  let inside = { x: 0, room };
  let outside: { x: number; room?: number } | undefined;
  let x = guess;
  for (let i = 0; i < MOST_RUNS; i++) {
    const here = at(x);
    if (here && Math.abs(here.room) <= EDGE) return here.error <= 1 ? here : undefined;
    if (here && here.room > 0) {
      if (here.error > 1) return undefined;
      inside = { x, room: here.room };
    } else outside = { x, room: here?.room };
    if (!outside) x *= 2;
    else {
      const part = outside.room === undefined ? 0.5 : inside.room / (inside.room - outside.room);
      x = inside.x + part * (outside.x - inside.x);
    }
  }
  return undefined;
}

/**
 * The transistor that leaves saturation first when the current of one transistor is off, and the error that takes
 * it there. The current is that of the transistor that moves the node `node` most.
 *
 * The slopes at the design point say which transistors it can be, and about how far the node moves until then. The
 * output resistances change on the way, so the circuit is then calculated in full. Each calculation holds the node
 * at a voltage and finds the other voltages again, with every current law but one. The current that this law misses
 * is the one that the error gives. Undefined where an error of CURRENT_ERROR takes no transistor out of saturation.
 *
 * For the other transistors, the slopes give the error. It is corrected by what the full calculation changed for the
 * first one. The slopes read each of them alone, because the halves of a fully differential amplifier move apart
 * when the current of one half is off.
 */
function leavesFirst({ pass, circuit, nodes }: Calculated, node: string): LooseNode['leaves'] {
  const id = searchedAt(pass, node);
  if (id === undefined) return undefined;
  const { moves } = nodes.get(node)!;
  const [{ device: moving, by }] = moves;
  const { devices } = flatCircuit(pass.of.circuit.tree.levels.values());
  const roomsIn = ({ sized }: Pass) =>
    devices.flatMap(({ name, line, at }) => {
      const room = headroomAt(line, sized.get(at.path) ?? {});
      return room === undefined ? [] : [{ device: name, room }];
    });
  // A transistor that is out of saturation at the design point can't leave it.
  const saturated = roomsIn(pass).filter(({ room }) => room > 0);
  const { of: calculation, trial: found } = pass;
  const searched = searchedIn(calculation);
  const others = searched.filter((other) => other !== id);
  // The law at the drain of the transistor with the error. Only there is the current that it misses this error. At
  // the output of a second stage, it is far larger, and the slopes change on the way.
  const { on } = devices.find(({ name }) => name === moving)!;
  const broken = searchedAt(pass, on.d) ?? id;
  const laws = searched.filter((law) => law !== broken);
  let at = pass;
  const misses =
    (held: number) =>
    (values: readonly number[]): readonly number[] | undefined => {
      const trial = Object.fromEntries(others.map((other, i) => [other, values[i]]));
      at = calculation.run({ ...trial, [id]: held }, at);
      return missesIn(at, laws);
    };
  const start = others.map((other) => found[other]);
  const read = slopesAt(start, misses(found[id]), toleranceOf);
  // A law stands here beside the voltage of another node, so it doesn't have to hold by that voltage alone.
  const slopes = read && { ...read, own: start.map(() => Infinity) };
  /** The circuit with the node held where the slopes put it for an error `x`, in CURRENT_ERROR. */
  const heldAt = (x: number): Pass | undefined =>
    slopes && stepped(start, misses(found[id] + x * by), slopes, toleranceOf, Infinity)
      ? at
      : undefined;
  /** The error at which the slopes take the first transistor out of saturation, for the current of `device`. */
  const straight = (device: string, signs: readonly (1 | -1)[] = [1, -1]): number => {
    const moveOf = (at: string): number =>
      nodes.get(at)?.moves.find((move) => move.device === device)?.by ?? 0;
    const opens = new Map(
      circuit.currents.map(({ part, outOf, into }) => [part, moveOf(outOf) - moveOf(into)]),
    );
    return Math.min(
      ...signs.flatMap((sign) =>
        saturated.map(({ device: other, room }) => {
          const closes = -sign * (opens.get(other) ?? 0);
          return closes > 0 ? room / closes : Infinity;
        }),
      ),
    );
  };
  const firstOf = (sign: 1 | -1): Least[] => {
    const guess = straight(moving, [sign]);
    if (!(guess <= 1)) return [];
    /** What the law misses for an error, and what it misses for each one close to the design point. */
    const missAt = (x: number): number => {
      const now = heldAt(sign * x);
      return (now && missesIn(now, [broken])?.[0]) ?? NaN;
    };
    const slope = missAt(guess / 10) / (guess / 10);
    const leastAt = (x: number): Least | undefined => {
      const error = missAt(x) / slope;
      const rooms = new Map(roomsIn(at).map(({ device, room }) => [device, room]));
      const all = saturated.map(({ device }) => ({ device, room: rooms.get(device) ?? NaN }));
      const room = Math.min(...all.map((of) => of.room));
      if (!Number.isFinite(error) || !Number.isFinite(room)) return undefined;
      // The two halves of an amplifier can reach their edge together. The one that comes first by name then stands
      // for both, because the order in which the sheet lists them must not change the result.
      const [device] = all.flatMap((of) => (of.room <= room + EDGE ? [of.device] : [])).sort();
      return { device, room, error };
    };
    const least = Math.min(...saturated.map(({ room }) => room));
    return [edgeOf(leastAt, least, guess) ?? []].flat();
  };
  const [first] = [...firstOf(1), ...firstOf(-1)].sort((a, b) => a.error - b.error);
  if (!first) return undefined;
  const error = first.error * CURRENT_ERROR;
  const corrected = error / straight(moving);
  return {
    device: first.device,
    error,
    errors: moves.map(({ device }) => ({ device, error: corrected * straight(device) })),
  };
}
