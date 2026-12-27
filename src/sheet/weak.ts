// The typed values that fix a design only weakly. Two typed values can say almost the same thing, such as the
// ratio of two widths and the ratio of the two currents in a mirror. The voltages and the widths then follow from
// the small difference between them, so a rounded entry moves the design far. Each typed value is taken 1 % larger
// here, and the slopes of the relations at the design say how far the design moves. Nothing is searched, and no
// verdict changes. Pure; zero DOM.

import { largestFirst } from '../smallsignal/moves';
import type { Pass } from './calculate';
import { fingerChoices } from './fingers';
import { nodesIn } from './flat';
import { foundPoint, missesIn, searchedIn, toleranceOf } from './foundpoint';
import type { HeldDesign } from './held';
import { SLOPE_OVER, slopesAt } from './step';
import { addressOf, GROUND, PATH_SEP, type SheetVar, type SizingReport } from './types';
import { nodeId } from './voltages';

/** How much larger each typed value is taken, as a share of it. */
export const TYPED_ERROR = 0.01;
/** A design is fixed weakly where that moves a node by more than this [V]. */
const MOST_VOLTAGE = 0.05;
/** The same for a width that the designer leaves open: the ratio of the new width to the old one. */
const MOST_WIDTH = 1.5;
/** A typed value is named where it moves the design at least this part as far as the one that moves it most. */
const PART_NAMED = 0.5;
/** A typed voltage moves a node by its own change, and that alone is no sign. The node has to move this many times
 *  as far. */
const OVER_OWN = 2;

/** How far a typed value moves a node or a width. */
export interface TypedMove {
  /** The typed value, as the design writes it. */
  readonly typed: string;
  /** The move for a change of TYPED_ERROR. For a node, it is a voltage [V]. For a width, it is the natural logarithm
   *  of the ratio of the new width to the old one. */
  readonly by: number;
}

/** A node or a width of the top sheet that the typed values fix only weakly. */
export interface WeakValue {
  /** Its name, as the design writes it: `V(g)` or `M1.W`. */
  readonly name: string;
  readonly of: { readonly node: string } | { readonly transistor: string };
  /** What it has in this design. */
  readonly value: number;
  /** Whether the sheet leaves it open, so that the designer can type it. */
  readonly isOpen: boolean;
  /** The typed values that say almost the same thing, the one that moves it most first. */
  readonly moves: readonly [TypedMove, ...TypedMove[]];
}

/** One thing that can move: its value, and how a pass reads it. */
interface Loose extends Omit<WeakValue, 'moves' | 'value'> {
  readonly read: (pass: Pass) => number | undefined;
  readonly most: number;
}

/** The nodes and the widths of the top sheet. The width of a transistor in a block is not among them, because the
 *  sheet can't type it. Neither is one that gm/ID hardly sets, because the note of that transistor says so. */
function thatCanMove(design: Pass): Loose[] {
  const { order, circuit } = design.of;
  const { at } = circuit.tree.levels.get('')!;
  if (!('transistors' in at)) return [];
  const nodes = [...nodesIn(at)].flatMap((node): Loose[] => {
    const cell = order.cell.get(nodeId(node));
    if (node === GROUND || cell === undefined) return [];
    const read = (pass: Pass): number | undefined => pass.values[cell];
    const isOpen = !Object.hasOwn(at.levels ?? {}, node);
    return [{ name: `V(${node})`, of: { node }, isOpen, most: MOST_VOLTAGE, read }];
  });
  const widths = at.transistors.flatMap(({ name, states }): Loose[] => {
    const reportIn = (pass: Pass): SizingReport | undefined =>
      pass.sized.get(`${name}${PATH_SEP}`)?.report;
    if (reportIn(design)?.isSteep) return [];
    const read = (pass: Pass): number | undefined => {
      const report = reportIn(pass);
      return report?.ok ? Math.log(report.W) : undefined;
    };
    const isOpen = states.W === undefined;
    return [
      { name: `${name}.W`, of: { transistor: name }, isOpen, most: Math.log(MOST_WIDTH), read },
    ];
  });
  return [...nodes, ...widths];
}

/** The numbers that the designer typed, without the finger widths, because no table lies between two of them. */
const typedNumbers = ({ written }: HeldDesign): SheetVar[] => {
  const fingers = fingerChoices(written);
  return written.params.filter(
    ({ name, value, open }) => !open && !fingers.has(name) && Number.isFinite(value) && value !== 0,
  );
};

/**
 * The nodes and the widths of an open design (openDesign) that its typed values fix only weakly, one for each
 * cause. In a mirror, the gate voltage and both widths move together, and the same typed values move them. So one of
 * them stands for all: the node that moves furthest, or else the width that changes most.
 *
 * The answer is a straight line from the design. Where a move is large, the design with the other number lies closer
 * or further away, or there is none. So a large move is a sign, and its number says little. The nodes in `except` are
 * left out.
 */
export function weakValues(
  design: HeldDesign,
  except: ReadonlySet<string> = new Set(),
): WeakValue[] {
  const known = foundPoint(design);
  const { of: calculation, trial } = known;
  const ids = searchedIn(calculation);
  const found = ids.map((id) => trial[id]);
  const passes: Pass[] = [];
  const slopes = slopesAt(
    found,
    (values) => {
      const pass = calculation.run(Object.fromEntries(ids.map((id, i) => [id, values[i]])), known);
      passes.push(pass);
      return missesIn(pass, ids);
    },
    toleranceOf,
  );
  const missed = missesIn(known, ids);
  if (!slopes || !missed) return [];
  const [, ...moved] = passes;
  /** How far each typed value moves the searched ones, and the calculation with that typed value alone. */
  const changes = typedNumbers(design).flatMap((typed) => {
    const change = { [typed.name]: typed.value * (1 + TYPED_ERROR) };
    const pass = calculation.run(trial, known, change);
    const misses = missesIn(pass, ids);
    return misses
      ? [{ typed, pass, by: slopes.movesFor(misses.map((x, i) => x - missed[i])) }]
      : [];
  });
  const weak = thatCanMove(known).flatMap(({ read, most, ...loose }): WeakValue[] => {
    const here = read(known);
    if (here === undefined || ('node' in loose.of && except.has(loose.of.node))) return [];
    const rates = moved.map((pass, i) => {
      return ((read(pass) ?? NaN) - here) / (SLOPE_OVER * toleranceOf(found[i]));
    });
    const moving = changes
      .map(({ typed, pass, by }) => {
        const alone = (read(pass) ?? NaN) - here;
        return { typed, by: rates.reduce((sum, rate, i) => sum + rate * by[i], alone) };
      })
      .filter(({ typed: { unit, value }, by }) => {
        const own = 'node' in loose.of && unit === 'V' ? TYPED_ERROR * Math.abs(value) : 0;
        return Number.isFinite(by) && Math.abs(by) > OVER_OWN * own;
      });
    const moves = largestFirst(
      moving,
      ({ by }) => Math.abs(by),
      ({ typed }) => typed.name,
    );
    const [first] = moves;
    if (!first || Math.abs(first.by) <= most) return [];
    const [one, ...more] = moves
      .filter(({ by }) => Math.abs(by) >= PART_NAMED * Math.abs(first.by))
      .map(({ typed, by }) => ({ typed: addressOf(typed.name), by }));
    const value = 'node' in loose.of ? here : Math.exp(here);
    return [{ ...loose, value, moves: [one, ...more] }];
  });
  return oneForEachCause(weak);
}

/** One value for each set of typed values that moves some: a node before a width, one that can be typed before one
 *  that can't, and then the one that moves furthest. */
function oneForEachCause(weak: readonly WeakValue[]): WeakValue[] {
  const causes = new Map<string, WeakValue>();
  const rank = ({ of, isOpen }: WeakValue): number => ('node' in of ? 0 : 1) + (isOpen ? 0 : 2);
  const sorted = [0, 1, 2, 3].flatMap((first) =>
    largestFirst(
      weak.filter((value) => rank(value) === first),
      ({ moves: [{ by }] }) => Math.abs(by),
      ({ name }) => name,
    ),
  );
  for (const value of sorted) {
    const cause = JSON.stringify(value.moves.map(({ typed }) => typed).sort());
    if (!causes.has(cause)) causes.set(cause, value);
  }
  return [...causes.values()];
}
