// What a sheet has to make small, where several designs meet every target. By default it is the supply current
// times the gate area. Pure; zero DOM.

import { isSupply } from '@gmid/circuit-drawing';
import { flatCircuit, transistorsOf } from './flat';
import { transistorsIn, type LinedSheet } from './lines';
import { isSameCircuit, sizedDesign } from './sized';
import { treeOf } from './structure';
import { GROUND, OWN_DEVICE, sizedDevices, type SheetResult } from './types';

/** W times L of every transistor of the design that `result` is a run of, together [m²].
 *  Undefined where the design has no transistor, or where one of them has no size. `doc` has its blocks
 *  resolved. A block that is not resolved also leaves no area, because its transistors are not known. */
export function gateArea(doc: LinedSheet, result: SheetResult): number | undefined {
  const areas = new Map(sizedDevices(result).map((d) => [d.device, d.W * d.L]));
  const area = transistorsIn(doc).reduce(
    (sum, { device, line }) => sum + ((line && areas.get(device || OWN_DEVICE)) ?? NaN),
    0,
  );
  return area > 0 ? area : undefined;
}

/** What the parts of a circuit bring to a node together [A], where that is known. */
const currentInto = ({ nodes }: SheetResult, node: string): number | undefined =>
  nodes?.balance.find((b) => b.wire === node)?.residual;

/** The current that the supplies of a circuit deliver together [A], with the currents of its loads. A
 *  supply that only takes current back, as ground does, adds nothing. Undefined where the sheet has no
 *  supply, or where the currents at one of them are not known. */
export function supplyCurrent(doc: LinedSheet, result: SheetResult): number | undefined {
  const flat = flatCircuit(treeOf(doc).levels.values());
  const transistors = transistorsOf(flat);
  const sources = (doc.elements ?? []).filter(
    ({ kind, between }) => kind === 'V' && between[1] === GROUND,
  );
  const { levels = {}, toFind = [] } = doc;
  const held = [...Object.keys(levels), ...toFind, ...sources.map(({ between }) => between[0])];
  // What the parts take from a node is what its source delivers.
  const delivered = [...new Set(held)]
    .filter((node) => node !== GROUND && isSupply(node, transistors))
    .map((node) => currentInto(result, node));
  if (!delivered.length || delivered.includes(undefined)) return undefined;
  return delivered.reduce<number>((sum, into) => sum + Math.max(0, -into!), 0);
}

/** Two designs whose costs are closer than this, as a part of a whole, cost the same. A search ends within about
 *  1 µV of a gate voltage, and this moves W by up to 0.003 % in weak inversion. */
const SAME_COST = 1e-4;

/** The places of the designs that the goal of a sheet prefers, among several designs of it: those that cost the
 *  least. The cost is the supply current times the gate area. Without a supply, the current into ground counts, and
 *  without a current the gate area alone. All of them are equal where the sheet has no goal, and where one has no
 *  known area, because nothing says then which is smaller. Of several operating points of one circuit, only the first
 *  counts, because the goal does not say at which one a circuit is. */
export function preferredOf(doc: LinedSheet, designs: readonly SheetResult[]): number[] {
  const circuits = designs.map((res) => sizedDesign(doc, res));
  const first = circuits.flatMap((of, i) =>
    circuits.slice(0, i).some((other) => isSameCircuit(of, other)) ? [] : [i],
  );
  if (doc.goal === 'none') return first;
  const measures = [supplyCurrent, (_: LinedSheet, res: SheetResult) => currentInto(res, GROUND)];
  const currents = measures
    .map((of) => designs.map((res) => of(doc, res) ?? NaN))
    .find((all) => all.every((i) => i > 0));
  const costs = designs.map((res, i) => (gateArea(doc, res) ?? NaN) * (currents?.[i] ?? 1));
  const least = Math.min(...first.map((i) => costs[i]));
  return first.filter((i) => !(costs[i] > least * (1 + SAME_COST)));
}
