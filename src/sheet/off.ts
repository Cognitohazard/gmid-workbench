// When a switch is off. Its table alone tells this, from what it conducts at V_DS = 0. Pure; zero DOM.

import { endsInWeakInversion, lookup, strongFirst } from '../lookup';
import type { DeviceTable } from '../types';
import type { TransistorLine } from './lines';

/** A switch is off where its on-resistance is more than this many times the least one that its table has. Off for
 *  as long as it needs to settle to 0.1 %, it then loses 0.07 % of the voltage that it holds. */
const OFF_RATIO = 1e4;

/** A transistor that states no region is off only below its table, because a bias circuit can run on a very small
 *  current. At the end of the table, its on-resistance [Ω] is then above the first limit and its current [A] is
 *  below the second one. */
const OFF_AT_END = { ohms: 1e9, amps: 1e-12 };

/** A switch: its table, its size and its body voltage as the table writes it. */
export interface SwitchAt extends Pick<TransistorLine, 'region'> {
  readonly table: DeviceTable;
  readonly W: number;
  readonly L: number;
  readonly vsb: number;
}

/** What a table holds of a switch along V_GS. */
interface GateSweep {
  /** The stored V_GS, from where it conducts the least to where it conducts the most. */
  readonly gates: readonly number[];
  /** The first two of them, and the last one. */
  readonly weak: number;
  readonly next: number;
  readonly strong: number;
  /** Its conductance at V_DS = 0 and a V_GS, for the width of the table. A table without gds gives it from the
   *  current at the first step of V_DS. */
  conductance(vgs: number): number;
  /** Its current at a V_GS and a V_DS, for the width of the table. */
  current(vgs: number, vds: number): number;
  /** The largest V_DS of the table. */
  readonly mostDrain: number;
}

function sweepOf({ table, L, vsb }: SwitchAt): GateSweep | undefined {
  const { axes, quantities } = table.grid;
  const valuesOf = (name: string): readonly number[] =>
    Array.from(axes.find((a) => a.name === name)?.values ?? []);
  const stored = valuesOf('vgs');
  if (stored.length < 2) return undefined;
  const gates = strongFirst(table.grid) ? [...stored].reverse() : stored;
  const [weak, next] = gates;
  const strong = gates[gates.length - 1];
  const read = (quantity: string, vgs: number, vds: number): number => {
    const at: Record<string, number> = { l: L, vds, vsb, vgs };
    const point = Object.fromEntries(
      axes.flatMap(({ name }) => (name in at ? [[name, at[name]]] : [])),
    );
    return Math.max(0, lookup(table, point, [quantity]).values[quantity]);
  };
  const drains = valuesOf('vds')
    .filter((v) => v !== 0)
    .sort((a, b) => Math.abs(a) - Math.abs(b));
  const [first] = drains;
  return {
    ...{ gates, weak, next, strong, mostDrain: drains[drains.length - 1] },
    conductance: (vgs) =>
      quantities.has('gds') ? read('gds', vgs, 0) : read('id', vgs, first) / Math.abs(first),
    current: (vgs, vds) => read('id', vgs, vds),
  };
}

/** What the conductance and the current of a transistor in weak inversion fall by past its table, as a part of the
 *  slope between the last two stored voltages, on a logarithmic scale. A gate far below threshold acts less and less
 *  on the channel, so a transistor doesn't keep the whole slope. */
const SLOPE_PAST_END = 0.5;

/**
 * The V_GS past the end of its table from which a switch is off, as the table writes it. Undefined where the table
 * doesn't show that it is off anywhere.
 */
function offPast(of: SwitchAt): number | undefined {
  const sweep = sweepOf(of);
  if (!sweep) return undefined;
  const { weak, next, strong, conductance } = sweep;
  const least = conductance(weak);
  if (of.region !== 'triode') {
    const width = of.W / (of.table.meta.W ?? NaN);
    const most = width * sweep.current(weak, sweep.mostDrain);
    return width * least * OFF_AT_END.ohms < 1 && most < OFF_AT_END.amps ? weak : undefined;
  }
  const toFall = Math.log((least * OFF_RATIO) / conductance(strong));
  if (toFall < 0) return weak;
  const fall = fallPastEnd(of, sweep);
  return fall > 0 ? weak - ((next - weak) * toFall) / fall : undefined;
}

/** The V_GS below which a switch can be off, as its table writes it. Inside the table, it is the first stored one at
 *  which the switch conducts. Undefined where the table doesn't show that the switch is off anywhere. */
export function offFrom(of: SwitchAt): number | undefined {
  const sweep = sweepOf(of);
  const past = offPast(of);
  if (!sweep || past !== sweep.weak || of.region !== 'triode') return past;
  return sweep.gates.find((vgs) => !isOffAt(of, vgs));
}

/** By how much the logarithm of the current falls past the end of a table, for each step of V_GS as large as the
 *  last one of the table. Zero where the current at the end can be leakage, which V_GS doesn't move. */
const fallPastEnd = ({ table }: SwitchAt, { weak, next, conductance }: GateSweep): number =>
  endsInWeakInversion(table)
    ? Math.max(0, SLOPE_PAST_END * Math.log(conductance(next) / conductance(weak)))
    : 0;

/** A current in weak inversion falls as V_GS goes further past the end of the table. The factor leaves room for the
 *  error of the last stored current. */
const MOST_PAST_WEAK_END = 2;

/** The largest current of a transistor past the end of the sweep of V_GS where the current is smallest, as a multiple of
 *  its value there. Infinite where the table says nothing of it. */
export const mostPastWeakEnd = (table: DeviceTable): number =>
  endsInWeakInversion(table) ? MOST_PAST_WEAK_END : Infinity;

/** The largest part of the current at the end of its table that a switch can have, at a V_GS as the table writes
 *  it. It is 1 inside the table. */
export function mostPastEnd(of: SwitchAt): (vgs: number) => number {
  const sweep = sweepOf(of);
  if (!sweep) return () => NaN;
  const { weak, next } = sweep;
  const fall = fallPastEnd(of, sweep);
  return (vgs) => Math.exp(-Math.max(0, (weak - vgs) / (next - weak)) * fall);
}

/** The current [A] of a switch at a V_GS and a V_DS as its table writes them. Past the end of the table, which doesn't
 *  give the current there, it is the largest one that the switch can have from drain to source. */
export function mostLeakage(of: SwitchAt, vgs: number, vds: number): number {
  const sweep = sweepOf(of);
  if (!sweep) return NaN;
  const { weak, next, current } = sweep;
  const isPast = (weak - vgs) * (next - weak) > 0;
  const width = of.W / (of.table.meta.W ?? NaN);
  return width * current(isPast ? weak : vgs, vds) * mostPastEnd(of)(vgs);
}

/** The on-resistance [Ω] of a switch, which is the one at V_DS = 0, at a V_GS that its table holds. */
export function onResistance(of: SwitchAt, vgs: number): number {
  const width = of.W / (of.table.meta.W ?? NaN);
  return 1 / (width * (sweepOf(of)?.conductance(vgs) ?? NaN));
}

/** Whether a switch is off at a V_GS, as its table writes it. */
export function isOffAt(of: SwitchAt, vgs: number): boolean {
  const sweep = sweepOf(of);
  if (!sweep) return false;
  const { weak, next, strong, conductance } = sweep;
  const isPast = (end: number): boolean => (end - vgs) * (next - weak) > 0;
  if (isPast(weak)) {
    const from = offPast(of);
    return from !== undefined && isPast(from);
  }
  return of.region === 'triode' && conductance(vgs) * OFF_RATIO < conductance(strong);
}
