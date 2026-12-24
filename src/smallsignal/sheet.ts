// The small-signal circuit of a calculated sheet. The flat circuit gives the parts and their nodes, and
// the calculation gives what each transistor and each component came to. It reads no table, so it holds
// at every point that is calculated: the design point, a range end or a corner. Pure; zero DOM.

import { scalarScope } from '../expr';
import { currentsAt, type NodeCurrent } from '../sheet/balances';
import { valuesAt, type Pass } from '../sheet/calculate';
import { componentId } from '../sheet/currents';
import { flatCircuit, placedDevices, placedName, type FlatCircuit } from '../sheet/flat';
import { valueIn } from '../sheet/forms';
import { inNamesOfSheet, type LinedSheet } from '../sheet/lines';
import { GROUND, childPath } from '../sheet/types';
import type { SmallSignalCircuit } from './solve';
import { capacitancesOf, componentTerms, transistorTerms, type Optional, type Term } from './terms';

/** The small-signal circuit of a sheet. */
export interface SheetCircuit extends SmallSignalCircuit {
  /** The capacitances that a table lacks and that another one stands for, by transistor
   *  (Capacitances.assumed). */
  readonly assumed: ReadonlyMap<string, readonly Optional[]>;
}

/** Why a sheet has no small-signal circuit. */
export type NoCircuit =
  /** It states no wiring, or validation refuses the wiring. */
  | { readonly kind: 'no-wiring' }
  /** The transistor doesn't name its four nodes. */
  | { readonly kind: 'no-nodes'; readonly part: string }
  /** The transistor has no size and operating point here, or the block no sheet of its own. */
  | { readonly kind: 'no-result'; readonly part: string }
  /** No table and no law describes the part. */
  | { readonly kind: 'not-supported'; readonly part: string }
  /** The table of the transistor lacks the quantity, or the value of the component gives no number. */
  | { readonly kind: 'no-value'; readonly part: string; readonly quantity: string };

/** The small-signal circuit of a sheet at a calculated point. A value that was not found has no number
 *  there, so what follows from it leaves the sheet without a circuit. */
export function circuitOfSheet(pass: Pass): SheetCircuit | NoCircuit {
  const { tree } = pass.of.circuit;
  if (!tree.nodes) return { kind: 'no-wiring' };
  const flat = flatCircuit(tree.levels.values());
  for (const { doc, inst } of flat.sheets) {
    const [part] = doc.unsupported ?? [];
    if (part) return { kind: 'not-supported', part: childPath(inst, part.name) };
    const block = doc.blocks.find((b) => !b.doc);
    if (block) return { kind: 'no-result', part: childPath(inst, block.name) };
  }
  const placed = new Set(flat.devices.map(({ name }) => name));
  const apart = placedDevices(tree.levels.values()).find(({ name }) => !placed.has(name));
  if (apart) return { kind: 'no-nodes', part: apart.name };
  if (tree.refused) return { kind: 'no-wiring' };

  const terms: Term[] = [];
  const uncharged: { part: string; quantity: string }[] = [];
  const assumed = new Map<string, readonly Optional[]>();
  for (const device of flat.devices) {
    const quantities = pass.sized.get(device.at.path)?.quantities;
    if (!quantities) return { kind: 'no-result', part: device.name };
    const caps = capacitancesOf(quantities);
    if ('missing' in caps) uncharged.push({ part: device.name, quantity: caps.missing });
    else if (caps.assumed.length) assumed.set(device.name, caps.assumed);
    const between = 'missing' in caps ? undefined : caps.between;
    device.wires.forEach((on, i) =>
      terms.push(...transistorTerms(placedName(device, i), on, quantities, between)),
    );
  }
  for (const { sheet, element, from, to } of flat.elements) {
    const { name, kind } = element;
    if (kind !== 'R' && kind !== 'C') continue;
    const value = valueIn(element.value, scalarScope(valuesAt(pass, sheet.at.path))) ?? NaN;
    terms.push(...componentTerms(childPath(sheet.inst, name), kind, [from, to], value));
  }
  const open = terms.find(({ g, c }) => !Number.isFinite(g) || !Number.isFinite(c));
  if (open) return { kind: 'no-value', part: open.part, quantity: open.quantity };
  return { terms, uncharged, assumed, ...withTies(flat, heldIn(pass, flat)) };
}

/**
 * The nodes that something outside holds: ground, each imposed node, and each node with nothing on it but
 * gates and bodies, which carry no direct current, so an ideal bias sets its voltage.
 *
 * A sheet of format version 2 imposes the voltage of an output too, where the circuit has to reach it.
 * There the direct currents both arrive and leave, or the sheet names the feedback that holds the node.
 * No source is on such a node.
 */
function heldIn(pass: Pass, flat: FlatCircuit): Set<string> {
  const { circuit, order } = pass.of;
  const { levels, top } = circuit.tree;
  const isVersion2 = ![...levels.values()].some(({ line }) => line && inNamesOfSheet(line));
  const { feedback } = top.at as LinedSheet;
  const currents = currentsAt(flat);
  /** Which way a direct current flows: 1 into the node, -1 out of it, and 0 where it is not known. */
  const wayOf = (c: NodeCurrent): number =>
    'device' in c
      ? c.into
      : c.into * Math.sign(pass.values[order.cell.get(componentId(c.element)) as number] ?? 0);
  const isReached = (node: string): boolean => {
    const ways = (currents.get(node) ?? []).map(wayOf);
    return (ways.includes(1) && ways.includes(-1)) || Object.hasOwn(feedback ?? {}, node);
  };
  const wires = flat.devices.flatMap((device) => device.wires);
  const joined = new Set([
    ...wires.flatMap(({ d, s }) => [d, s]),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  return new Set([
    GROUND,
    ...flat.levels.map(({ wire }) => wire).filter((node) => !isVersion2 || !isReached(node)),
    ...flat.sheets.flatMap(({ doc, rename }) => (doc.toFind ?? []).map(rename)),
    ...wires.flatMap(({ g, b }) => [g, b]).filter((node) => !joined.has(node)),
  ]);
}

/** The held nodes with those that a voltage source ties to one of them, and the node that each tied node
 *  follows. Two free nodes with a source between them move together. */
function withTies(
  flat: FlatCircuit,
  still: ReadonlySet<string>,
): Pick<SmallSignalCircuit, 'held' | 'follows'> {
  const held = new Set(still);
  const follows = new Map<string, string>();
  const ties = flat.elements.filter(({ element }) => element.kind === 'V');
  for (let before = 0; before !== held.size;) {
    before = held.size;
    for (const { from, to } of ties) {
      if (held.has(from) === held.has(to)) continue;
      const [other, node] = held.has(from) ? [from, to] : [to, from];
      follows.set(node, other);
      held.add(node);
    }
  }
  const rootOf = (node: string): string => {
    const other = follows.get(node);
    return other === undefined ? node : rootOf(other);
  };
  for (const { from, to } of ties) {
    const [a, b] = [rootOf(from), rootOf(to)];
    if (!held.has(from) && a !== b) follows.set(b, a);
  }
  return { held, follows };
}
