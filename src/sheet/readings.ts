// What one calculation of a circuit gives: the values of each sheet and both sides of each requirement. The report
// of a sheet reads the requirements here (report.ts), and so does a design beside a finished one, which has no
// report (beside.ts). Pure; zero DOM.

import type { QAWarning } from '../types';
import { valuesAt, type Pass } from './calculate';
import {
  addedChecks,
  CURRENT_ROUNDING,
  evalCheck,
  headroomAt,
  headroomCheck,
  sourceCheck,
  VOLTAGE_ROUNDING,
  type SourceMiss,
} from './checks';
import { asStated, type CircuitLevel } from './circuit';
import { componentId } from './currents';
import { levelPrefix } from './depends';
import { flatCircuit, nodeWithoutLoad, type FlatElement } from './flat';
import { namesAt } from './laws';
import { coveredBy, isLine, leastHeadroomsOf, type LinedSheet } from './lines';
import { partsOf } from './meaning';
import { endMissed } from './ranges';
import { evalScalar, NO_WARN, sheetScope } from './scalar';
import type { Settings } from './settings';
import { differenceText, loadOn, sourceNodes, type SourceNodes } from './sources';
import type { Sized } from './transistor';
import {
  childPath,
  GROUND,
  isOfSource,
  type CheckResult,
  type SheetVar,
  type SourceCheck,
} from './types';
import { nodeId } from './voltages';

/** The value of a quantity of the circuit, by its id. */
export const valueIn = ({ of, values }: Pass, id: string): number | undefined =>
  values[of.order.cell.get(id) ?? -1];

/** The voltage of a node of the circuit. */
export const voltageIn = (pass: Pass, wire: string): number | undefined =>
  wire === GROUND ? 0 : valueIn(pass, nodeId(wire));

const LARGEST = new WeakMap<Pass, number>();

/** The largest current of a calculation [A]. */
function largestCurrent(pass: Pass): number {
  let most = LARGEST.get(pass);
  if (most === undefined) {
    most = [...pass.of.order.cell.keys()].reduce((largest, id) => {
      const { kind, name } = partsOf(id);
      const isCurrent = kind === 'component' || (kind === 'device' && name === 'id');
      const size = isCurrent ? Math.abs(valueIn(pass, id) ?? 0) : 0;
      return size > largest && Number.isFinite(size) ? size : largest;
    }, 0);
    LARGEST.set(pass, most);
  }
  return most;
}

/** How far off a value of this unit can be that a sum of others leaves. */
export function roundingIn(pass: Pass, unit: string | undefined): number {
  if (unit === 'V') return VOLTAGE_ROUNDING;
  return unit === 'A' ? CURRENT_ROUNDING * largestCurrent(pass) : 0;
}

/** The end of the values that the designer accepts for a choice (SheetVar.range) that `x` misses. A search ends
 *  beside its root, and a value at an end of the range is inside. */
export const acceptedMissed = (
  pass: Pass,
  { range, unit }: Pick<SheetVar, 'range' | 'unit'>,
  x: number,
): 'min' | 'max' | undefined => range && endMissed(range, x, roundingIn(pass, unit));

/** The choices of a level that the sheet leaves open, with the values that the designer accepts for them. The
 *  structure says what the file leaves open, also where a line gives the value. */
export function openChoices({ of: { circuit, held } }: Pass, level: CircuitLevel): SheetVar[] {
  const { path, place, at } = level;
  if (isLine(at)) return [];
  const stated = asStated(circuit.tree.levels.get(path)?.at as LinedSheet);
  const open = new Set(stated.params.flatMap((p) => (p.open ? [p.name] : [])));
  return place.params.filter(
    ({ name, range }) => range && open.has(name) && !Object.hasOwn(held.imposed ?? {}, path + name),
  );
}

/** A transistor as its table gives it: with its size, or else, in a sheet file, at its operating
 *  point alone. */
function placedAt({ of, sized, points }: Pass, path: string): Partial<Sized> {
  const own = sized.get(path);
  const line = of.circuit.levels.get(path)?.line;
  const point = !own?.report.ok && line ? points.get(path) : undefined;
  return point ?? own ?? {};
}

/** What the checks of a level are read with. */
interface CheckedWith {
  /** The margin below which a pass reads amber (Settings.nearMiss). */
  readonly nearMiss: number;
  readonly warn?: (w: QAWarning) => void;
  /** Why a current source has less than 0 V across it. */
  readonly missOf?: (source: FlatElement, nodes: SourceNodes) => SourceMiss;
}

/** The checks of one level of a calculation: those that its sheet states, those that the engine adds to a
 *  transistor, and its least headrooms. */
export function checksAt(pass: Pass, level: CircuitLevel, read: CheckedWith): CheckResult[] {
  const { nearMiss, warn = NO_WARN } = read;
  const { at, path, place, table } = level;
  const { tree } = pass.of.circuit;
  const values = valuesAt(pass, path);
  const scope = sheetScope(tree, level, values);
  const stated = isLine(at)
    ? []
    : at.checks.flatMap((c) =>
        isOfSource(c)
          ? (sourceCheckAt(pass, level, c, read) ?? [])
          : evalCheck(c, values, scope, warn, nearMiss),
      );
  const added = place.line
    ? addedChecks(
        ...([place.line, table, placedAt(pass, path), nearMiss] as const),
        nodeWithoutLoad(flatCircuit(tree.levels.values()), path),
      )
    : [];
  const headrooms = leastHeadroomsOf(at).flatMap((least) => {
    const covered = coveredBy(at as LinedSheet, least).map(({ device, line }) => ({
      device,
      headroom: line && headroomAt(line, placedAt(pass, path + levelPrefix(device))),
    }));
    const limit = evalScalar(least.min, values, scope, warn, least.id);
    return headroomCheck(least, covered, limit, nearMiss) ?? [];
  });
  return [...stated, ...added, ...headrooms];
}

/** The check of a current source at the current that it has. Undefined where nothing limits it
 *  (sourceNodes), and where nothing in the sheets gives the voltage of one of its nodes, which is then
 *  said. */
function sourceCheckAt(
  pass: Pass,
  { path }: CircuitLevel,
  check: SourceCheck,
  { warn = NO_WARN, missOf = () => ({}) }: CheckedWith,
): CheckResult | undefined {
  const { order, circuit } = pass.of;
  const { tree } = circuit;
  const flat = flatCircuit(tree.levels.values());
  const source = flat.elements.find(
    ({ sheet, element }) => childPath(sheet.inst, element.name) === path + check.currentSource,
  );
  if (!source) return undefined;
  const voltageOf = (w: string): number | undefined => voltageIn(pass, w);
  const current = valueIn(pass, componentId(source));
  if (current !== undefined && Math.abs(current) <= roundingIn(pass, 'A')) return undefined;
  // Without a number for its current, the check waits for it.
  const nodes = sourceNodes(flat, source, current ?? 1, voltageOf);
  if (!nodes) return undefined;
  const { node } = namesAt(tree.levels.get(path) ?? tree.top);
  const [high, low] = nodes.map((w) => (w === GROUND ? w : node(w)));
  const open = nodes.find((w) => w !== GROUND && !order.cell.has(nodeId(w)));
  if (open !== undefined) {
    warn({
      rule: 'sheet-source-voltage',
      severity: 'warning',
      message: `V(${node(open)}) has no value, so the voltage across ${check.currentSource} is not checked`,
      location: check.currentSource,
    });
    return undefined;
  }
  const [upper, lower] = nodes.map(voltageOf);
  const isKnown = current !== undefined && upper !== undefined && lower !== undefined;
  const load = loadOn(flat, source, current ?? 1, voltageOf);
  const range = load && {
    node: node(load.node),
    volts: voltageOf(load.node) ?? NaN,
    least: voltageOf(load.lowest),
    most: load.highest === undefined ? undefined : voltageOf(load.highest),
  };
  return sourceCheck(check, differenceText(high, low), isKnown ? upper - lower : undefined, () => ({
    ...(current !== undefined && current < 0 ? { current } : {}),
    ...(range ? { range } : {}),
    ...missOf(source, nodes),
  }));
}

/** What a calculation gives of a sheet. */
export interface Readings {
  /** The values of the top sheet by their names. A choice that misses the values that the designer accepts for it
   *  has none. */
  readonly values: Readonly<Record<string, number>>;
  /** The checks of every sheet, keyed as treeCheckResults keys them. */
  readonly checks: ReadonlyMap<string, CheckResult>;
}

export function readingsOf(pass: Pass, { nearMiss }: Pick<Settings, 'nearMiss'>): Readings {
  const { levels, top } = pass.of.circuit;
  const values = { ...valuesAt(pass, top.path) };
  // At another condition the sizes stay, and the accepted values say nothing there.
  if (!isLine(top.at) && !top.at.sized)
    for (const choice of openChoices(pass, top))
      if (acceptedMissed(pass, choice, values[choice.name])) delete values[choice.name];
  const checks = [...levels.values()].flatMap((level) =>
    checksAt(pass, level, { nearMiss }).map((c) => [level.path + c.id, c] as const),
  );
  return { values, checks: new Map(checks) };
}
