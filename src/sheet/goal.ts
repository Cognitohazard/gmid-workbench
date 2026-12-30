// What a sheet has to make small, where several designs meet every target. By default it is the supply current
// times the gate area. Pure; zero DOM.

import { flatCircuit, supplyTest } from './flat';
import { transistorsIn, type LinedSheet } from './lines';
import { treeOf } from './structure';
import { GROUND, sizedDevices, type DesignCost, type SheetResult } from './types';

/** W times L of every transistor of the design that `result` is a run of, together [m²].
 *  Undefined where the design has no transistor, or where one of them has no size. `doc` has its blocks
 *  resolved. A block that is not resolved also leaves no area, because its transistors are not known. */
export function gateArea(doc: LinedSheet, result: SheetResult): number | undefined {
  const areas = new Map(sizedDevices(result).map((d) => [d.device, d.W * d.L]));
  const area = transistorsIn(doc).reduce(
    (sum, { device, line }) => sum + ((line && areas.get(device)) ?? NaN),
    0,
  );
  return area > 0 ? area : undefined;
}

/** What the parts of a circuit bring to a node together [A], where that is known. */
const residualAt = ({ nodes }: SheetResult, node: string): number | undefined =>
  nodes?.balance.find((b) => b.wire === node)?.residual;

/** The current that the supplies of a circuit deliver together [A], with the currents of its loads. A
 *  supply that only takes current back, as ground does, adds nothing. Undefined where the sheet has no
 *  supply, or where the currents at one of them are not known. */
export function supplyCurrent(doc: LinedSheet, result: SheetResult): number | undefined {
  const isSupply = supplyTest(flatCircuit(treeOf(doc).levels.values()));
  const sources = (doc.elements ?? []).filter(
    ({ kind, between }) => kind === 'V' && between[1] === GROUND,
  );
  const { levels = {}, toFind = [] } = doc;
  const held = [...Object.keys(levels), ...toFind, ...sources.map(({ between }) => between[0])];
  // What the parts take from a node is what its source delivers.
  const delivered = [...new Set(held)]
    .filter((node) => node !== GROUND && isSupply(node))
    .map((node) => residualAt(result, node));
  if (!delivered.length || delivered.includes(undefined)) return undefined;
  return delivered.reduce<number>((sum, into) => sum + Math.max(0, -into!), 0);
}

/** What a design costs. Without a supply, its current is the one into ground. */
export function costOf(doc: LinedSheet, result: SheetResult): DesignCost {
  const current = supplyCurrent(doc, result) ?? residualAt(result, GROUND);
  const area = gateArea(doc, result);
  return {
    ...(current !== undefined && current > 0 ? { current } : {}),
    ...(area === undefined ? {} : { area }),
  };
}

/** The cost of a design as one number: its current times its gate area [A·m²], or the area alone [m²] where no current
 *  is known. */
export const costValue = ({ current, area }: DesignCost): number | undefined =>
  area === undefined || current === undefined ? area : current * area;

/** Two designs whose costs are closer than this, as a part of a whole, cost the same. A search ends within about
 *  1 µV of a gate voltage, and this moves W by up to 0.003 % in weak inversion. */
const SAME_COST = 1e-4;

/** The places of the designs that the goal of a sheet prefers, among several designs of it: those that cost the
 *  least. The cost is the supply current times the gate area. Without a supply, the current into ground counts, and
 *  without a current the gate area alone. All of them are equal where the sheet has no goal, and where one has no
 *  known area, because nothing says then which is smaller. */
export function preferredOf(doc: LinedSheet, designs: readonly SheetResult[]): number[] {
  const all = designs.map((_, i) => i);
  if (doc.goal === 'none') return all;
  const measures = [supplyCurrent, (_: LinedSheet, res: SheetResult) => residualAt(res, GROUND)];
  const currents = measures
    .map((of) => designs.map((res) => of(doc, res) ?? NaN))
    .find((of) => of.every((i) => i > 0));
  const costs = designs.map((res, i) => (gateArea(doc, res) ?? NaN) * (currents?.[i] ?? 1));
  const least = Math.min(...costs);
  return all.filter((i) => !(costs[i] > least * (1 + SAME_COST)));
}
