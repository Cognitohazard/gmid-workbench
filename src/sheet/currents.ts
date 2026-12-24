// The direct currents of a circuit as quantities of its graph. Each transistor has a drain current,
// and each resistor, current source and voltage source has a current of its own. Kirchhoff's current
// law is one straight line in these currents at each node that no source holds. It reads the wiring and
// no values. Pure; zero DOM.

import { nodeRules, type NodeCurrent } from './balances';
import type { FlatCircuit, FlatElement } from './flat';
import { add, scale, type Poly } from './linear';
import type { Level } from './structure';
import { childPath } from './types';

/** The unknown that stands for the current of a component. A positive one flows from its first node to
 *  its second. */
export const componentId = ({ sheet, element }: FlatElement): string =>
  `i:${childPath(sheet.inst, element.name)}`;

/** The unknown that stands for the current of a node's branch. */
const idOf = (c: NodeCurrent): string =>
  'device' in c ? `d:${c.device.at.path}id` : componentId(c.element);

/** A drain current that the line of a transistor states. */
export interface CurrentStatement {
  /** The unknown that it is about. */
  readonly id: string;
  /** The transistor, as a message names it. */
  readonly label: string;
  readonly expr: { readonly src: string; readonly at: Level; readonly place: string };
}

/** Kirchhoff's current law, one row for each node whose currents balance: the sum of its currents, with
 *  the ones that arrive positive, is zero. The current of a voltage source is what its two nodes need, so
 *  the rows of the two are added and it drops out. */
export function currentLaws(flat: FlatCircuit): Poly[] {
  // Which way a source carries its current is read as the sheet draws it, from its first node to its
  // second, because the wiring is read before any value.
  let rows = [...nodeRules(flat, () => 1).values()].flatMap(({ currents, rule }) =>
    rule === 'balanced'
      ? [currents.reduce<Poly>((row, c) => add(row, new Map([[idOf(c), 1]]), c.into), new Map())]
      : [],
  );
  for (const e of flat.elements) {
    if (e.element.kind !== 'V') continue;
    const id = componentId(e);
    const by = rows.find((row) => row.has(id));
    if (!by) continue;
    rows = rows.filter((row) => row !== by).map((row) => without(row, id, by));
  }
  return rows.filter((row) => row.size);
}

/** `row` with the current `id` replaced by what `by` says that it is. */
const without = (row: Poly, id: string, by: Poly): Poly => {
  const c = row.get(id);
  return c === undefined ? row : add(row, by, -c / (by.get(id) as number));
};

/** What rounding leaves of a coefficient that cancels. */
const ZERO = 1e-12;

/** Each current that `rows` give from the ones that are `known`, as a sum of these. Most follow from
 *  one node. Two resistors from the two halves of a pair to its tail need the balances of three nodes
 *  together. */
export function currentsFrom(
  rows: readonly Poly[],
  known: (id: string) => boolean,
): Map<string, Poly> {
  const solved = new Map<string, Poly>();
  for (const given of rows) {
    let row = new Map(given);
    for (const [id, by] of solved) row = without(row, id, by);
    for (const [id, c] of row) if (Math.abs(c) < ZERO) row.delete(id);
    const own = [...row.keys()].filter((id) => !known(id)).sort()[0];
    if (own === undefined) continue;
    row = scale(row, 1 / (row.get(own) as number));
    for (const [id, by] of solved) solved.set(id, without(by, own, row));
    solved.set(own, row);
  }
  const out = new Map<string, Poly>();
  for (const [id, row] of solved)
    if ([...row.keys()].every((x) => x === id || known(x)))
      out.set(id, scale(new Map([...row].filter(([x]) => x !== id)), -1));
  return out;
}
