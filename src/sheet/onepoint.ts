// Whether a sized circuit has at most one operating point, from its wiring and its tables.
//
// Take two different sets of node voltages. The change of the current of a transistor between them is
// gm·ΔV_GS + gds·ΔV_DS - gmb·ΔV_SB, where the three factors are slopes of its table between the two
// sets. Where the current rises with V_GS and V_DS and falls with V_SB, the three are positive. If both
// sets satisfy Kirchhoff's current law, the balances (balances.ts) then map the difference of the two
// sets to zero, so the determinant of the balances is zero. The determinant is a sum of products of
// slopes and conductances. If every product has the same sign, it can't be zero, so the two sets can't
// both be operating points. This needs no value of a slope and no solution of the circuit.
//
// The engine reads a table by straight lines between neighbouring points, so the points decide which
// way the current moves (currentturns.ts). A diode reads its table along V_DS = V_GS on the same lines,
// so its current rises there too.
//
// The current of a transistor that conducts both ways rises with the voltage of one end and falls with that of the
// other end, whichever way it flows. Its slope with the gate voltage turns round with the current. So its gate and
// its body have to be at the voltages of sources. It is then like a resistor, with a slope for each end. Pure; zero
// DOM.

import type { DeviceTable, Grid } from '../types';
import {
  balanceChanges,
  currentsAt,
  type BalanceChanges,
  type DrivenCircuit,
  type Slope,
  type SlopeName,
} from './balances';
import { movesOneWay, type Range } from './currentspan';
import { polarityOf, type FlatDevice, type FlatElement } from './flat';
import { add, constPoly, factorsOf, mul, type Poly } from './linear';
import { unionFind } from './nodes';
import { decomposeGraph } from './graph';
import { GROUND, type DeviceNodes } from './types';

/** A circuit with fixed sizes: each transistor has a length and a width, each resistor a positive value
 *  and each source its value. Only the length is read. A width scales the current of its transistor, so
 *  it changes no sign. */
export interface SizedCircuit extends DrivenCircuit {
  /** The table that a transistor is read from, with its length and its width. A sheet can name a table that is
   *  not loaded. */
  readonly sizedOn: (device: FlatDevice) => {
    readonly table?: DeviceTable;
    readonly L: number;
    readonly W?: number;
  };
  /** The value of a resistor or of a voltage source. */
  readonly ohmsOrVolts: (component: FlatElement) => number | undefined;
  /** The voltages that a node can have here, ground included: equal ends where its voltage is known, and
   *  undefined where nothing bounds it. The answer holds inside these voltages. */
  readonly reach: (node: string) => readonly [number, number] | undefined;
  /** Pairs of nodes, of which the first one can't be below the second one. A current source keeps its two nodes
   *  so (sourceNodes). */
  readonly ordered?: readonly (readonly [high: string, low: string])[];
}

/** Why a circuit isn't shown to have at most one operating point. */
export type OnePointReason =
  /** The sheet has no netlist, or these transistors name no nodes. */
  | { readonly kind: 'no-netlist'; readonly devices: readonly string[] }
  /** Nothing sets the voltage of these nodes, such as a gate with no source on it, or two nodes that
   *  only a resistor joins to each other. */
  | { readonly kind: 'open'; readonly nodes: readonly string[] }
  /** The wiring allows a state in which no current flows through the nodes, because each of them can
   *  be at the voltage of the source node that `at` gives. V_GS is then 0 for every transistor there.
   *  The leakage at V_GS = 0 can remove this state, and the tables aren't read for it. */
  | { readonly kind: 'no-current'; readonly at: Readonly<Record<string, string>> }
  /** The products of these nodes have both signs, so the wiring alone doesn't decide. */
  | { readonly kind: 'both-signs'; readonly nodes: readonly string[] }
  /** These nodes depend on one another and give more products than MOST_PRODUCTS. */
  | { readonly kind: 'too-many'; readonly nodes: readonly string[] }
  /** The circuit sets the gate or the body of this transistor, whose current may flow both ways. */
  | { readonly kind: 'gate-moves'; readonly device: string }
  /** The table doesn't show that the current of this transistor moves as the rule needs, at this length. */
  | { readonly kind: 'table'; readonly device: string; readonly L: number };

/** The answer. Where it is shown, the circuit has at most one operating point at which every voltage is
 *  inside `reach` and inside the tables, and only a transistor that may do so conducts backward. It doesn't cover two points
 *  that both hold the same transistor at exactly V_DS = 0, because its gate has no effect there. */
export type OnePoint =
  { readonly shown: true } | { readonly shown: false; readonly reason: OnePointReason };

/** The most products that a determinant is expanded into. The largest one in the library has about 1,500.
 *  A circuit that passes this limit is refused in less than a second. */
const MOST_PRODUCTS = 20_000;

/** The relative size below which the factor of a product is rounding, so its sign says nothing. */
const ROUNDING = 1e-9;

/** Whether a sized circuit has at most one operating point, or the first reason why that isn't shown.
 *  Only `no-current` says that a second state can exist. */
export function atMostOnePoint(circuit: SizedCircuit): OnePoint {
  const { flat, sizedOn } = circuit;
  const not = (reason: OnePointReason): OnePoint => ({ shown: false, reason });
  if (flat.unwired.length || !flat.devices.length)
    return not({ kind: 'no-netlist', devices: flat.unwired });
  const isHeld = (w: string): boolean => w === GROUND || circuit.held.has(w);
  const free = flat.devices.find(
    ({ line, on, idle }) => line.bothWays && !idle && !(isHeld(on.g) && isHeld(on.b)),
  );
  if (free) return not({ kind: 'gate-moves', device: free.name });

  const { unknowns, rows, slopes } = balanceChanges(circuit, (dev) =>
    slopesIn(sizedOn(dev).table!),
  );
  // The other unknowns are the currents of voltage sources, spelt i(name).
  const nodes = (of: readonly string[]): string[] => of.filter((u) => !u.includes('('));

  // One balance for each unknown is enough. One that is left over can only rule out more points.
  const relations = [...rows].map(([id, row]) => ({ id, reads: [...row.keys()] }));
  const first = decomposeGraph({ unknowns, relations });
  if (first.under.length) return not({ kind: 'open', nodes: nodes(first.under) });
  const used = new Set(first.matching.values());
  const { matching, components } = decomposeGraph({
    unknowns,
    relations: relations.filter((r) => used.has(r.id)),
  });

  // Each group reads only itself and the groups before it. So where two points agree on the groups
  // before it, its own determinant decides if they agree on it.
  const read = new Map<string, Slope>();
  for (const group of components) {
    const own = group.map((u) => matching.get(u)!);
    const products = determinant(rows, own, group);
    if (!products) return not({ kind: 'too-many', nodes: nodes(group) });
    // With no product left, the balances leave a voltage of the group free, whatever the slopes are.
    if ([...products.values()].every((c) => Math.abs(c) <= ROUNDING))
      return not({ kind: 'open', nodes: nodes(group) });
    if (!oneSign(products)) {
      const at = withoutCurrent(circuit, own, nodes(group));
      return not(at ? { kind: 'no-current', at } : { kind: 'both-signs', nodes: nodes(group) });
    }
    for (const product of products.keys())
      for (const symbol of factorsOf(product)) {
        const slope = slopes.get(symbol);
        if (slope) read.set(slope.device.name, slope);
      }
  }

  for (const [name, { device }] of read)
    if (!movesAsNeeded(circuit, device))
      return not({ kind: 'table', device: name, L: sizedOn(device).L });
  return { shown: true };
}

/** The slopes that the current of a table has: it does not move along an axis that the table lacks. */
const slopesIn = ({ grid }: DeviceTable): ReadonlySet<SlopeName> =>
  new Set([
    'gm' as const,
    ...(isSwept(grid, 'vds') ? (['gds'] as const) : []),
    ...(isSwept(grid, 'vsb') ? (['gmb'] as const) : []),
  ]);

const isSwept = (grid: Grid, name: string): boolean =>
  grid.axes.some((a) => a.name === name && a.values.length > 1);

/** The determinant of `rows` over the unknowns `over`, as a sum of products, or undefined past
 *  MOST_PRODUCTS. It is expanded along the rows, and each smaller determinant is kept. */
function determinant(
  rows: BalanceChanges['rows'],
  of: readonly string[],
  over: readonly string[],
): Poly | undefined {
  const kept = new Map<string, Poly | undefined>();
  const expand = (i: number, left: readonly string[]): Poly | undefined => {
    if (i === of.length) return constPoly(1);
    const key = left.join(' ');
    if (kept.has(key)) return kept.get(key);
    let sum: Poly | undefined = new Map();
    for (const [k, u] of left.entries()) {
      const change = rows.get(of[i])!.get(u);
      if (!change) continue;
      const rest = expand(i + 1, [...left.slice(0, k), ...left.slice(k + 1)]);
      const product = rest && mul(change, rest, MOST_PRODUCTS);
      sum = product && add(sum, product, k % 2 ? -1 : 1);
      if (!sum) break;
    }
    kept.set(key, sum);
    return sum;
  };
  return expand(0, over);
}

/** Whether a sum of products has the sign of each of them: there is one at least, and all have the
 *  same sign. A factor that can be rounding has no sign. */
function oneSign(products: Poly): boolean {
  const factors = [...products.values()];
  return (
    factors.length > 0 &&
    (factors.every((c) => c > ROUNDING) || factors.every((c) => c < -ROUNDING))
  );
}

/**
 * The state in which no current flows through the nodes `at`: for each of `unknown`, the source node
 * whose voltage it then has, or undefined where there is no such state. Each transistor on `at` has
 * V_GS = 0 there and no negative V_DS, and the two ends of each resistor are at one voltage. A source
 * on one of these nodes, or a statement among `at`, rules the state out.
 */
function withoutCurrent(
  { flat, held, reach }: SizedCircuit,
  at: readonly string[],
  unknown: readonly string[],
): Record<string, string> | undefined {
  const currents = currentsAt(flat);
  const same = unionFind();
  const channels: { polarity: 'n' | 'p' | undefined; nodes: DeviceNodes }[] = [];
  for (const w of at)
    for (const c of currents.get(w) ?? [undefined]) {
      if (!c) return undefined;
      if ('device' in c) {
        const { on, line } = c.device;
        same.union(on.g, on.s);
        channels.push({ polarity: line.polarity, nodes: on });
      } else if (c.element.element.kind === 'R') same.union(c.element.from, c.element.to);
      else return undefined;
    }
  /** The one source node at the voltage of `w`. */
  const sourceAt = (w: string): string | undefined => {
    const there = [GROUND, ...held].filter((h) => same.find(h) === same.find(w));
    return there.length === 1 ? there[0] : undefined;
  };
  const volts = (w: string): number => {
    const h = sourceAt(w);
    return h === undefined ? NaN : (reach(h)?.[0] ?? NaN);
  };
  const forward = channels.every(({ polarity, nodes: { d, s } }) =>
    polarity === 'p' ? volts(d) <= volts(s) : volts(d) >= volts(s),
  );
  const out: Record<string, string> = {};
  for (const w of unknown) {
    const h = sourceAt(w);
    if (h === undefined) return undefined;
    out[w] = h;
  }
  return forward ? out : undefined;
}

/** Whether the current of a transistor moves as the rule needs, in the part of its table that the circuit can
 *  reach. */
function movesAsNeeded({ sizedOn, reach }: SizedCircuit, device: FlatDevice): boolean {
  const { table, L } = sizedOn(device);
  const { d, g, s, b } = device.on;
  const [vd, vg, vs, vb] = [d, g, s, b].map((w): Range => {
    const [low, high] = reach(w) ?? [-Infinity, Infinity];
    return { low, high };
  });
  const of = { polarity: polarityOf(device), table: table!, L };
  const isForward = movesOneWay(
    { ...of, gateOnSource: g === s, bodyOnSource: b === s },
    ...([vd, vg, vs, vb] as const),
  );
  if (!device.line.bothWays || !isForward) return isForward;
  return movesOneWay({ ...of, gateOnSource: g === d, bodyOnSource: b === d }, vs, vg, vd, vb);
}
