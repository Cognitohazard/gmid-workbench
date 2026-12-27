// The small-signal circuit of a calculated sheet. The flat circuit gives the parts and their nodes, and
// the calculation gives what each transistor and each component came to. It reads no table, so it holds
// at every point that is calculated: the design point, a range end or a corner. Pure; zero DOM.

import { scalarScope } from '../expr';
import { valuesAt, type Pass } from '../sheet/calculate';
import { flatCircuit, placedDevices, polarityOf, type FlatCircuit } from '../sheet/flat';
import { valueIn } from '../sheet/forms';
import { GROUND, childPath } from '../sheet/types';
import { withTies, type SmallSignalCircuit } from './solve';
import { capacitancesOf, componentTerms, transistorTerms, type Optional, type Term } from './terms';

/** The drain current of a transistor [A], which leaves the node `outOf` and enters the node `into`. */
export interface DrainCurrent {
  /** The transistor as a message names it. */
  readonly part: string;
  readonly outOf: string;
  readonly into: string;
  readonly id: number;
}

/** The small-signal circuit of a sheet. */
export interface SheetCircuit extends SmallSignalCircuit {
  /** The drain current of each transistor. */
  readonly currents: readonly DrainCurrent[];
  /** The feedback loops outside the sheet: each port that one drives, with the nodes whose mean it holds. */
  readonly loops: ReadonlyMap<string, readonly string[]>;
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
  const currents: DrainCurrent[] = [];
  const uncharged: { part: string; quantity: string }[] = [];
  const assumed = new Map<string, readonly Optional[]>();
  for (const device of flat.devices.filter(({ name }) => !without.has(name))) {
    const { quantities, report } = pass.sized.get(device.at.path) ?? {};
    if (!quantities) return { kind: 'no-result', part: device.name };
    const caps = capacitancesOf(quantities);
    if ('missing' in caps) uncharged.push({ part: device.name, quantity: caps.missing });
    else if (caps.assumed.length) assumed.set(device.name, caps.assumed);
    const between = 'missing' in caps ? undefined : caps.between;
    terms.push(...transistorTerms(device.name, device.on, quantities, between, !!report?.channel));
    const { d, s } = device.on;
    const [outOf, into] = polarityOf(device) === 'p' ? [s, d] : [d, s];
    if (quantities.id !== undefined)
      currents.push({ part: device.name, outOf, into, id: quantities.id });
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
  const loops = loopsIn(flat);
  const held = heldIn(flat, loops.keys());
  return { terms, currents, loops, uncharged, assumed, ...withTies(between, held) };
}

/** The feedback loops of the top sheet (SheetCircuit.loops). Those of a block say how it is sized alone. */
function loopsIn({ sheets: [{ doc }] }: FlatCircuit): Map<string, string[]> {
  const loops = new Map<string, string[]>();
  for (const [node, port] of Object.entries(doc.feedback ?? {}))
    loops.set(port, [...(loops.get(port) ?? []), node]);
  return loops;
}

/**
 * The nodes that something outside holds: ground, each imposed node, each port that a feedback loop drives
 * (`driven`), and each node with nothing on it but gates and bodies, which carry no direct current, so an ideal
 * bias sets its voltage.
 */
function heldIn(flat: FlatCircuit, driven: Iterable<string>): Set<string> {
  const wires = flat.devices.map(({ on }) => on);
  const joined = new Set([
    ...wires.flatMap(({ d, s }) => [d, s]),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  return new Set([
    GROUND,
    ...driven,
    ...flat.levels.map(({ wire }) => wire),
    ...flat.sheets.flatMap(({ doc, rename }) => (doc.toFind ?? []).map(rename)),
    ...wires.flatMap(({ g, b }) => [g, b]).filter((node) => !joined.has(node)),
  ]);
}
