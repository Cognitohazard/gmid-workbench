// Which statement of a sheet gives a value that no field states. A maximum matching gives each unknown the one relation
// that sets it (relations.ts). Each statement that is on the way from a value can be the one that gives it. Pure; zero
// DOM.

import { decomposeGraph, reach } from './graph';
import { partsOf } from './meaning';
import {
  graphOf,
  type Relation,
  type Relations,
  type Said,
  type StatementPlace,
} from './relations';
import { SIZING_QUANTITIES, isNeeded } from './types';

/** Which relation sets each unknown, and which ones are left over. */
export interface Settled {
  readonly settledBy: (unknown: string) => Relation | undefined;
  readonly isOver: (r: Relation) => boolean;
  /** A relation, and then each one that what it reads follows from, the nearest first. Each of these can
   *  be left over in the place of one that is. */
  readonly wayFrom: (r: Relation) => Relation[];
}

export function settledIn(relations: readonly Relation[]): Settled {
  const { matching, left } = decomposeGraph(graphOf(relations));
  const byId = new Map(relations.map((r) => [r.id, r]));
  const over = new Set(left);
  return {
    settledBy: (u) => byId.get(matching.get(u) ?? ''),
    isOver: ({ id }) => over.has(id),
    wayFrom: (r) => {
      const next = (id: string) => byId.get(id)!.reads.flatMap((u) => matching.get(u) ?? []);
      return [...reach([r.id], next)].map((id) => byId.get(id)!);
    },
  };
}

/** Whether a feedback loop holds the voltage that a statement requires. */
export const isHeld = ({ sheet, name }: StatementPlace, { regulated }: Relations): boolean =>
  !sheet && regulated.has(name);

/** Whether a statement takes its value from a transistor, as in `W = M1.W`. */
const isTie = ({ reads, gives = [] }: Relation): boolean =>
  reads.some((id) => partsOf(id).kind === 'device' && !gives.includes(id));

/** A statement that can give a value which no field states. */
export interface Giver {
  readonly r: Relation;
  /** The lower, the sooner a designer calls it the one that sets the value. */
  readonly rank: number;
  /** How many relations are on the shortest way from the value to the statement. */
  readonly far: number;
}

export const bestFirst = (a: Giver, b: Giver): number => a.rank - b.rank || a.far - b.far;

/** Whether a statement takes its number from a value, as a field that has only the name of the value does. A quantity
 *  of a transistor that follows from the value and another one, such as an I_D that is a share of a current, is what
 *  the design must reach. */
const takes = ({ at, reads, said = [] }: Relation, id: string): boolean => {
  if (at!.list === 'required' || !reads.includes(id)) return false;
  const { expr, binds } = said.at(-1)!;
  return (
    at!.list !== 'transistors' || at!.key === 'L' || at!.key === 'W' || binds[expr.trim()] === id
  );
};

/** The statements that can give a value, the best one first. What the design must reach comes first, also as a gm or
 *  another quantity of a transistor that grows with its width. The other quantities of a transistor come next, then a
 *  length and a tie to another transistor, and last a voltage that a feedback loop holds. */
export function giversOf(id: string, all: Relations, { settledBy, wayFrom }: Settled): Giver[] {
  const rankFor = (r: Relation): number => {
    const { list, key } = r.at!;
    if (list === 'required') return isHeld(r.at!, all) ? 3 : 0;
    if (r.reads.includes(id)) return 0;
    if (list !== 'transistors' || key === 'L' || isTie(r)) return 2;
    return isNeeded(key!) ? 0 : 1;
  };
  const by = settledBy(id);
  const out: Giver[] = [];
  let left = by ? wayFrom(by) : [];
  let ends = new Set([id]);
  for (let far = 1; left.length && ends.size; far++) {
    const next = left.filter(({ reads }) => reads.some((u) => ends.has(u)));
    left = left.filter((r) => !next.includes(r));
    const giving = next.filter((r) => all.statements.includes(r) && !takes(r, id));
    out.push(...giving.map((r) => ({ r, rank: rankFor(r), far })));
    ends = new Set(next.flatMap(({ reads }) => reads));
  }
  return out.sort(bestFirst);
}

/** Whether a length follows from a statement that equals it to other values, and not from a table of its transistor. */
const follows = (id: string, { settledBy }: Settled): boolean => {
  const { form, at, reads } = settledBy(id)!;
  if (!at || at.key === 'L' || !form?.has(id)) return false;
  const others = reads.filter((x) => x !== id);
  return !reach(others, (u) => settledBy(u)?.reads).has(id);
};

/** The voltages of a transistor that no table gives. */
const VOLTAGES: ReadonlySet<string> = new Set(['vds', 'vsb']);

/**
 * The lengths that are found from an exact target, each with the entry of `required` that is its target. At a stored
 * length, the sheet is the one with this length typed, and the target is what it then has to meet. An entry for a voltage
 * between nodes comes last, because it says what the voltage is at every length.
 *
 * Undefined stands for a length that has no such entry: one of the other statements is then too many at a stored length,
 * and that one is the target. An entry for the voltage of one node, as `V(out)` is, gives this voltage and is no target.
 * Neither is any other entry for a voltage where a transistor of this length states two quantities beside its current,
 * because the target can then be one of the two. Such a length also takes an entry after the other lengths, which can
 * have no other target.
 *
 * A length that a statement equals, such as `L_ld = 2*L_in`, follows from it, and one that nothing gives has no target.
 * Neither is among them.
 */
export function targetsOfLengths(all: Relations): ReadonlyMap<string, Relation | undefined> {
  const onLines = all.statements.filter(({ at }) => at!.list === 'transistors');
  const readBy = (length: string): Relation[] =>
    onLines.filter(
      ({ at, said = [] }) => at!.key === 'L' && said.some((x) => all.openBy(x) === length),
    );
  const lengths = all.open.flatMap(({ id, p }) =>
    p.open === 'find' && readBy(id).length ? [id] : [],
  );
  if (!lengths.length) return new Map();
  const targets = new Map<string, Relation | undefined>();
  const readsOf = new Map(all.algebra.map(({ id, reads }) => [id, reads]));
  /** Whether an expression, with its equations written out, reads voltages between nodes and nothing else of the circuit. */
  const isVoltage = ({ binds }: Said): boolean => {
    const read = [...reach(Object.values(binds), (id) => readsOf.get(id))].map(partsOf);
    const ofCircuit = read.filter(({ kind }) => kind !== 'param' && kind !== 'equation');
    return (
      ofCircuit.length > 0 &&
      ofCircuit.every(({ kind, name }) => kind === 'node' || VOLTAGES.has(name))
    );
  };
  const others = all.finds().filter(({ reads }) => !lengths.includes(reads[0]));
  /** Whether a transistor of this length states two quantities beside its current. */
  const isOnLine = (length: string): boolean =>
    readBy(length).some(({ at: { sheet, name } = {} }) => {
      const own = onLines.filter(({ at }) => at!.sheet === sheet && at!.name === name);
      return (
        own.filter(({ at }) => at!.key !== 'id' && SIZING_QUANTITIES.includes(at!.key!)).length > 1
      );
    });
  /** Whether an entry is for the voltage of one node. */
  const isNode = ({ said = [] }: Relation): boolean =>
    said.some(({ expr, binds }) => partsOf(binds[expr.trim()] ?? '').kind === 'node');
  // An entry that names another value to find, such as a share of a current, gives that value.
  const isTarget = ({ at, reads }: Relation): boolean =>
    at!.list === 'required' &&
    !all.open.some(({ id }) => reads.includes(id) && !lengths.includes(id));
  let relations = [...all.laws, ...all.algebra, ...all.statements, ...all.known, ...others];
  let settled = settledIn(relations);
  const left = new Set(lengths.filter((id) => settled.settledBy(id) && !follows(id, settled)));
  while (left.size) {
    const [first] = [...left]
      .flatMap((id) => giversOf(id, all, settled).map((giver) => ({ id, ...giver })))
      .filter(({ r }) => isTarget(r) && relations.includes(r))
      .map((giver) => ({
        ...giver,
        isOfNodes: giver.r.said!.some(isVoltage),
        isOnLine: isOnLine(giver.id),
      }))
      .filter(({ r, isOfNodes, isOnLine }) => !isOfNodes || !(isNode(r) || isOnLine))
      .sort(
        (a, b) =>
          Number(a.isOfNodes) - Number(b.isOfNodes) ||
          Number(a.isOnLine) - Number(b.isOnLine) ||
          bestFirst(a, b),
      );
    const id = first?.id ?? [...left][0];
    targets.set(id, first?.r);
    left.delete(id);
    // The next length is found with this one known.
    relations = [...relations.filter((r) => r !== first?.r), { id: `f:${id}`, reads: [id] }];
    settled = settledIn(relations);
  }
  return targets;
}
