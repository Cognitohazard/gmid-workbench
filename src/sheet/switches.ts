// The switches of a sheet that are off. A calculation finds them, and the sheet is calculated again without the current
// of those that are open. One more calculation with this current tells how far it can move the nodes. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import { conductancesAt, movedBy } from '../smallsignal/leaves';
import type { QAWarning } from '../types';
import { andList, fewNames } from '../units';
import { standingOf, withTaken, type Fits } from './chosen';
import { withSwitchStates, type Circuit } from './circuit';
import { flatCircuit, switchesInDoubt, type FlatCircuit } from './flat';
import { isConducting, isSwitch, type LinedSheet, type OffSwitch, type SwitchState } from './lines';
import { quantityText } from './quantity';
import { treeOf } from './structure';
import { devicesIn, solutionIn, type SheetResult } from './types';

/** A calculation of a sheet: the sheet with its searches, and the designs that fit it. */
export interface Calculated {
  readonly doc: LinedSheet;
  readonly fits: Fits;
}

/** The result of the first design. */
const firstOf = ({ fits }: Calculated): SheetResult => fits.all[0].taken().res;

const flatOf = (sheet: LinedSheet): FlatCircuit => flatCircuit(treeOf(sheet).levels.values());

/** Each switch that is off in a result, by its path. */
const offIn = (res: SheetResult): Map<string, OffSwitch> =>
  new Map(devicesIn(res, ({ sizing }, path) => (sizing?.off ? [[path, sizing.off] as const] : [])));

/**
 * A sheet calculated again where some of its switches are off. A node that only such switches reach holds its
 * charge. The balance of their leakage currents would give it a voltage that no designer means, so the second
 * calculation leaves this voltage to set. A switch whose gate is below its table is an open circuit there.
 *
 * A switch that is off can have a voltage of either sign across it. So where the first calculation leaves something
 * without a number, another one looks for the switches that are off, and no switch limits a voltage in it. It is left
 * out where each switch states quantities that it has only with a current (isConducting).
 *
 * The switches are marked as the first design that fits has them. Another design with other switches off was not
 * calculated in this way, so it is left out (Fits.isPart).
 *
 * With `circuitOf`, each result has a warning where the current of an open switch counts (leakageWarnings). `calculate`
 * then takes the design to stay at, where several fit.
 */
export function withSwitches<T extends Calculated>(
  sheet: LinedSheet,
  calculate: (sheet: LinedSheet, at?: SheetResult) => T,
  circuitOf?: (doc: LinedSheet) => Circuit,
): T {
  const first = calculate(sheet);
  let off = offIn(firstOf(first));
  const switches = flatOf(sheet).devices.filter(({ line }) => isSwitch(line));
  const names = switches.map(({ name }) => name);
  const canBeOff = switches.some(({ line }) => !isConducting(line));
  if (canBeOff && standingOf(firstOf(first).items ?? []).open.size) {
    const unknown = new Map(names.map((name) => [name, { switchIs: 'unknown' }] as const));
    const found = offIn(firstOf(calculate(withSwitchStates(sheet, unknown))));
    if (found.size) off = found;
  }
  if (!off.size) return switches.length ? withSameSwitches(first) : first;

  const states = new Map<string, SwitchState>([...off].map(([name, x]) => [name, { off: x }]));
  for (;;) {
    const marked = withSwitchStates(sheet, states);
    const inDoubt = switchesInDoubt(flatOf(marked));
    // Where nothing else can tell, all of them stay as the first calculation found them.
    if (inDoubt.length && inDoubt.length < [...states.values()].filter((x) => x.off).length) {
      for (const { name } of inDoubt) states.delete(name);
      continue;
    }
    const res = calculate(marked);
    // The leakage of the others can hold a switch off. Without it, the switch conducts, so it is no open circuit.
    const conducting = devicesIn(firstOf(res), ({ sizing }, path) =>
      sizing?.ok && !sizing.off && states.get(path)?.off ? [path] : [],
    );
    for (const name of conducting) states.set(name, { switchIs: 'on' });
    if (conducting.length) continue;

    const same = withSameSwitches(res);
    const open = [...states].filter(([, x]) => x.off?.isOpen).map(([name]) => name);
    if (!circuitOf || !open.length) return same;
    // This current can also flow through a switch that conducts, and turn its current round.
    for (const name of names) if (!states.get(name)?.off) states.set(name, { switchIs: 'unknown' });
    for (const name of open) states.set(name, { switchIs: 'leaks' });
    const leaks = withSwitchStates(sheet, states);
    const fits = withTaken(same.fits, ({ res: own, ...of }) => {
      const leaking = calculate(leaks, same.fits.all.length > 1 ? own : undefined);
      const said = leakageWarnings(circuitOf(same.doc), own, firstOf(leaking));
      return { ...of, res: said.length ? { ...own, warnings: [...own.warnings, ...said] } : own };
    });
    return { ...same, fits };
  }
}

/** A calculation without the designs that have other switches off than the first one. */
function withSameSwitches<T extends Calculated>(calculated: T): T {
  const { fits } = calculated;
  const offOf = (res: SheetResult): string => [...offIn(res).keys()].sort().join();
  const own = offOf(fits.all[0].own);
  const all = fits.all.filter((fit) => offOf(fit.own) === own);
  return all.length === fits.all.length
    ? calculated
    : { ...calculated, fits: { ...fits, all, isPart: true } };
}

/** The least change of a node voltage [V] that leakageWarnings names. */
const MOVED_BY_LEAKAGE = 1e-3;

/** The least part of the change of a node that a switch is named for. */
const LEAST_PART = 0.01;

/** An open switch with its largest leakage [A], and by how much this moves each node [V], where that is known. */
interface Leaking {
  readonly name: string;
  readonly amps: number;
  readonly needs: NonNullable<OffSwitch['needs']>;
  readonly moved?: ReadonlyMap<string, number>;
}

/**
 * One warning for each node that the current of the open switches could move by more than MOVED_BY_LEAKAGE. A
 * calculation leaves this current out, because the gate of such a switch is below its table.
 *
 * `leaking` is the sheet calculated with all of these currents. Two of them that move a node in opposite ways cancel
 * there, although only one of them can be as large. So the sum of what each one does at the conductances of the found
 * point counts too, and the warning names the larger change.
 */
function leakageWarnings(circuit: Circuit, res: SheetResult, leaking: SheetResult): QAWarning[] {
  const { devices } = flatCircuit(circuit.tree.levels.values());
  const off = devices.filter(({ line }) => line.off);
  const without = new Set(off.map(({ name }) => name));
  const conductances = conductancesAt(circuit, solutionIn(res), without);
  const found = offIn(res);
  let left = off.flatMap(({ name, on }): Leaking[] => {
    const { leakage: amps, needs } = found.get(name) ?? {};
    if (!amps || !needs) return [];
    const moved = conductances && movedBy(conductances, [on.d, on.s], amps);
    return [{ name, amps, needs, ...(moved ? { moved } : {}) }];
  });
  const levels = Object.entries(res.nodes?.levels ?? {});
  const nodes = levels.map(([node, { level }]) => {
    const together = left.reduce((sum, { moved }) => sum + (moved?.get(node) ?? 0), 0);
    const solved = Math.abs((leaking.nodes?.levels[node]?.level ?? level) - level);
    return { node, together, by: Math.max(together, solved) };
  });
  return nodes
    .filter(({ by }) => by > MOVED_BY_LEAKAGE)
    .sort((a, b) => b.by - a.by)
    .flatMap(({ node, together, by }) => {
      const least = LEAST_PART * together;
      const here = left.filter(({ moved }) => (moved?.get(node) ?? together) >= least);
      left = left.filter((x) => !here.includes(x));
      return here.length ? [leakageWarning(here, node, by)] : [];
    });
}

function leakageWarning(switches: readonly Leaking[], node: string, by: number): QAWarning {
  const isOne = switches.length === 1;
  const amps = switches.reduce((sum, x) => sum + x.amps, 0);
  /** What the tables would have to hold, once for each end of a voltage. */
  const ends = new Map<string, { readonly side: string; readonly to: string; volts: number }>();
  for (const { needs } of switches) {
    const { quantity, volts, isUp } = needs;
    const name = quantity === 'vgs' ? 'V_GS' : 'V_SB';
    const [side, way] = isUp ? ['above', 'up'] : ['below', 'down'];
    const end = ends.get(name + side) ?? { side: `${name} ${side}`, to: `${name} ${way}`, volts };
    end.volts = isUp ? Math.max(end.volts, volts) : Math.min(end.volts, volts);
    ends.set(name + side, end);
  }
  const all = [...ends.values()];
  const past = all.length > 1 ? 'a voltage outside' : all[0].side;
  const symbol = nodeVoltageName(node);
  const message =
    `${fewNames(switches.map((x) => x.name))} ${isOne ? 'is' : 'are'} off with ${past} ` +
    `${isOne ? 'its table, so its' : 'their tables, so their'} leakage is left out. ` +
    `${isOne ? 'It' : 'Together, it'} is at most ${quantityText(amps, 'A')} from drain to source ` +
    `and can move ${symbol} by up to ${quantityText(by, 'V')}. ` +
    `The current into the body is not included. ` +
    `Load ${isOne ? 'a table' : 'tables'} with ` +
    `${andList(all.map(({ to, volts }) => `${to} to ${quantityText(volts, 'V')}`))}.`;
  return {
    ...{ rule: 'sheet-leakage', severity: 'warning', message, symbol },
    location: switches[0].name,
    transistors: switches.map((x) => x.name),
  };
}
