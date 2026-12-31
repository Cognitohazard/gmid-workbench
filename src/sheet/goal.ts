// What a sheet has to make small, where several designs meet every target. By default it is the supply current
// times the gate area. Pure; zero DOM.

import { nodeRules } from './balances';
import { flatCircuit, supplyTest } from './flat';
import { transistorsIn, type LinedSheet } from './lines';
import { currentId, type Said } from './relations';
import { evalBound } from './scalar';
import { treeOf } from './structure';
import { GROUND, sizedDevices, type DesignCost, type SheetResult } from './types';

/** A quantity of a design that its goal makes small, as an expression with the unknown that each name stands for. */
type Measure = Pick<Said, 'expr' | 'binds'>;

/** What the goal of a sheet makes small, as expressions of the sizes and the currents of its parts. */
export interface Measures {
  /** W times L of every transistor, together. Absent where the sheet has no transistor, and where a block is not
   *  resolved, because its transistors are not known. */
  readonly area?: Measure;
  /** The current that the supplies deliver together. Absent where the sheet has no supply. */
  readonly supply?: Measure;
  /** The current that the parts bring to ground. */
  readonly ground?: Measure;
}

function areaOf(doc: LinedSheet): Measure | undefined {
  const all = transistorsIn(doc);
  if (!all.length || !all.every(({ line }) => line)) return undefined;
  const sizes = all.flatMap(({ device }, i) => ['W', 'L'].map((q) => [q + i, `d:${device}.${q}`]));
  return {
    expr: all.map((_, i) => `W${i}*L${i}`).join(' + '),
    binds: Object.fromEntries(sizes) as Measure['binds'],
  };
}

/** The current that the supplies deliver together, from what the parts bring to each of them. What the parts take
 *  from a node is what its source delivers. A supply that only takes current back, as ground does, adds nothing. */
const delivered = (brought: readonly Measure[]): Measure => ({
  expr: brought.map(({ expr }) => `max(0, -(${expr}))`).join(' + '),
  binds: Object.assign({}, ...brought.map(({ binds }) => binds)) as Measure['binds'],
});

/** The supplies of a circuit without ground. */
function suppliesOf(doc: LinedSheet): string[] {
  const isSupply = supplyTest(flatCircuit(treeOf(doc).levels.values()));
  const sources = (doc.elements ?? []).filter(
    ({ kind, between }) => kind === 'V' && between[1] === GROUND,
  );
  const { levels = {}, toFind = [] } = doc;
  const held = [...Object.keys(levels), ...toFind, ...sources.map(({ between }) => between[0])];
  return [...new Set(held)].filter((node) => node !== GROUND && isSupply(node));
}

/** The measures of a design of a sheet with its blocks resolved. */
export function measuresOf(doc: LinedSheet): Measures {
  const rules = nodeRules(flatCircuit(treeOf(doc).levels.values()), () => undefined);
  /** What the parts bring to a node together, where all of it is known. A voltage source there only passes it on. */
  const broughtTo = (node: string, i: number): Measure[] => {
    const { rule, currents = [] } = rules.get(node) ?? {};
    const all = currents.filter((c) => !('element' in c && c.element.element.kind === 'V'));
    if (!all.length || rule === 'fed' || rule === 'part') return [];
    const names = all.map((_, k) => `I${i}_${k}`);
    return [
      {
        expr: names.map((name, k) => `${all[k].into > 0 ? '+' : '-'}${name}`).join(' '),
        binds: Object.fromEntries(names.map((name, k) => [name, currentId(all[k])])),
      },
    ];
  };
  const supplies = suppliesOf(doc);
  const brought = supplies.flatMap(broughtTo);
  const area = areaOf(doc);
  const [ground] = broughtTo(GROUND, supplies.length);
  return {
    ...(area ? { area } : {}),
    ...(brought.length && brought.length === supplies.length ? { supply: delivered(brought) } : {}),
    ...(ground ? { ground } : {}),
  };
}

/** W times L of every transistor of the design that `result` is a run of, together [m²].
 *  Undefined where the design has no transistor, or where one of them has no size. `doc` has its blocks
 *  resolved. A block that is not resolved also leaves no area, because its transistors are not known. */
export function gateArea(doc: LinedSheet, result: SheetResult): number | undefined {
  const sizes = new Map(
    sizedDevices(result).flatMap(({ device, W, L }) => [
      [`d:${device}.W`, W],
      [`d:${device}.L`, L],
    ]),
  );
  const measure = areaOf(doc);
  const area = measure && evalBound(measure, (id) => sizes.get(id));
  return area !== undefined && area > 0 ? area : undefined;
}

/** What the parts of a circuit bring to a node together [A], where that is known. */
const residualAt = ({ nodes }: SheetResult, node: string): number | undefined =>
  nodes?.balance.find((b) => b.wire === node)?.residual;

/** The current that the supplies of a circuit deliver together [A], with the currents of its loads.
 *  Undefined where the sheet has no supply, or where the currents at one of them are not known. */
export function supplyCurrent(doc: LinedSheet, result: SheetResult): number | undefined {
  // The result has the sum of the currents at each node.
  const brought = suppliesOf(doc).map((node, i) => ({ expr: `I${i}`, binds: { [`I${i}`]: node } }));
  return brought.length
    ? evalBound(delivered(brought), (node) => residualAt(result, node))
    : undefined;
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
