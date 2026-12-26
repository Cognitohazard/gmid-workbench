// The small-signal circuit of a calculated sheet. The flat circuit gives the parts and their nodes, and
// the calculation gives what each transistor and each component came to. It reads no table, so it holds
// at every point that is calculated: the design point, a range end or a corner. Pure; zero DOM.

import { scalarScope } from '../expr';
import { valuesAt, type Pass } from '../sheet/calculate';
import { flatCircuit, placedDevices, type FlatCircuit } from '../sheet/flat';
import { valueIn } from '../sheet/forms';
import { GROUND, childPath } from '../sheet/types';
import { withTies, type SmallSignalCircuit } from './solve';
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
  /** The transistor has no size and operating point here, the block has no sheet of its own, or the entry of
   *  the part has a mistake. */
  | { readonly kind: 'no-result'; readonly part: string }
  /** No table and no law describes the part. */
  | { readonly kind: 'not-supported'; readonly part: string }
  /** The table of the transistor lacks the quantity, or the value of the component gives no number. */
  | { readonly kind: 'no-value'; readonly part: string; readonly quantity: string };

/** The small-signal circuit of a sheet at a calculated point. A value that was not found has no number
 *  there, so what follows from it leaves the sheet without a circuit. `without` has the paths of the transistors
 *  that count as open circuits. */
export function circuitOfSheet(
  pass: Pass,
  without: ReadonlySet<string> = new Set(),
): SheetCircuit | NoCircuit {
  const { tree } = pass.of.circuit;
  if (!tree.nodes) return { kind: 'no-wiring' };
  const flat = flatCircuit(tree.levels.values());
  for (const { doc, inst } of flat.sheets) {
    const [part] = doc.unsupported ?? [];
    if (part)
      return {
        kind: part.leftOut ? 'no-result' : 'not-supported',
        part: childPath(inst, part.name),
      };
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
  for (const device of flat.devices.filter(({ name }) => !without.has(name))) {
    const quantities = pass.sized.get(device.at.path)?.quantities;
    if (!quantities) return { kind: 'no-result', part: device.name };
    const caps = capacitancesOf(quantities);
    if ('missing' in caps) uncharged.push({ part: device.name, quantity: caps.missing });
    else if (caps.assumed.length) assumed.set(device.name, caps.assumed);
    const between = 'missing' in caps ? undefined : caps.between;
    terms.push(...transistorTerms(device.name, device.on, quantities, between));
  }
  for (const { sheet, element, from, to } of flat.elements) {
    const { name, kind } = element;
    if (kind !== 'R' && kind !== 'C') continue;
    const value = valueIn(element.value, scalarScope(valuesAt(pass, sheet.at.path))) ?? NaN;
    terms.push(...componentTerms(childPath(sheet.inst, name), kind, [from, to], value));
  }
  const open = terms.find(({ g, c }) => !Number.isFinite(g) || !Number.isFinite(c));
  if (open) return { kind: 'no-value', part: open.part, quantity: open.quantity };
  const ties = flat.elements.filter(({ element }) => element.kind === 'V');
  const between = ties.map(({ from, to }) => [from, to] as const);
  return { terms, uncharged, assumed, ...withTies(between, heldIn(flat)) };
}

/**
 * The nodes that something outside holds: ground, each imposed node, and each node with nothing on it but
 * gates and bodies, which carry no direct current, so an ideal bias sets its voltage.
 */
function heldIn(flat: FlatCircuit): Set<string> {
  const wires = flat.devices.map(({ on }) => on);
  const joined = new Set([
    ...wires.flatMap(({ d, s }) => [d, s]),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  return new Set([
    GROUND,
    ...flat.levels.map(({ wire }) => wire),
    ...flat.sheets.flatMap(({ doc, rename }) => (doc.toFind ?? []).map(rename)),
    ...wires.flatMap(({ g, b }) => [g, b]).filter((node) => !joined.has(node)),
  ]);
}
