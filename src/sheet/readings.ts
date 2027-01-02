// What one calculation of a circuit gives: the values of each sheet and both sides of each requirement. The report
// of a sheet reads the requirements here (report.ts), and so does a design beside a finished one, which has no
// report (beside.ts). Pure; zero DOM.

import type { QAWarning } from '../types';
import { valuesAt, type Pass } from './calculate';
import {
  CURRENT_ROUNDING,
  headroomAt,
  headroomCheck,
  regionCheck,
  sourceCheck,
  statedCheck,
  VOLTAGE_ROUNDING,
  widthCheck,
  type Sides,
  type SourceMiss,
} from './checks';
import { asStated, type CircuitLevel } from './circuit';
import { componentId } from './currents';
import { flatCircuit, type FlatElement } from './flat';
import { namesAt } from './laws';
import { isLine, type FoundInput, type LinedSheet } from './lines';
import { partsOf } from './meaning';
import { endMissed } from './ranges';
import {
  requirementsAt,
  requirementsOf,
  type CheckedRequirement,
  type KnownAt,
  type Requirement,
  type Side,
} from './requirements';
import { evalBound, evalScalar, NO_WARN, sheetScope } from './scalar';
import type { Settings } from './settings';
import { loadOn, type SourceNodes } from './sources';
import { foundAs, inputLimits, typedNodes, type VoltageLimit } from './supplies';
import type { RegionPoint, Sized } from './transistor';
import { GROUND, type CheckResult, type InputVoltage, type SheetVar } from './types';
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

/** An input of a circuit with the limit that counts for it at a calculation. */
export interface InputAt extends Pick<InputVoltage, 'volts' | 'missed' | 'beyondTyped'> {
  readonly input: FoundInput;
  readonly limit: VoltageLimit;
}

const INPUTS = new WeakMap<Pass, readonly InputAt[]>();

/** The inputs whose voltages the tool finds, once for each value. */
export function inputsAt(pass: Pass): readonly InputAt[] {
  let known = INPUTS.get(pass);
  if (known) return known;
  const limits = inputLimits(pass.of.circuit, (w) => voltageIn(pass, w));
  const found = new Map(
    limits.map((of) => {
      const { sheet, name } = foundAs(of.input);
      return [sheet + name, of] as const;
    }),
  );
  known = [...found.values()].map(({ input, limit }): InputAt => {
    const volts = voltageIn(pass, input.wire);
    if (volts === undefined) return { input, limit };
    const range = { min: limit.min?.volts, max: limit.max?.volts };
    const missed = endMissed(range, volts, VOLTAGE_ROUNDING);
    const beyondTyped = pastTyped(pass, volts);
    return {
      ...{ input, volts, limit },
      ...(missed ? { missed } : {}),
      ...(beyondTyped && !limit[beyondTyped] ? { beyondTyped } : {}),
    };
  });
  INPUTS.set(pass, known);
  return known;
}

/** The end of the typed voltages that another voltage lies beyond, where the sheet does not say whether it has a
 *  supply. A sized design says nothing of it, because the design that it comes from does. */
function pastTyped(pass: Pass, volts: number): 'min' | 'max' | undefined {
  const { top, tree } = pass.of.circuit;
  if (isLine(top.at) || top.at.sized || flatCircuit(tree.levels.values()).supplies)
    return undefined;
  const typed = typedNodes(top.at).flatMap((w) => voltageIn(pass, w) ?? []);
  return endMissed({ min: Math.min(...typed), max: Math.max(...typed) }, volts, VOLTAGE_ROUNDING);
}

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

/** What a calculation says of the point that the requirements are asked for. A check waits for a current without a
 *  number, so it takes the direction in which the sheet draws the source. */
function knownIn(pass: Pass): KnownAt {
  const isNone = (current: number): boolean => Math.abs(current) <= roundingIn(pass, 'A');
  return {
    numberOf: (id) => unknownIn(pass, id),
    currentOf: (source) => {
      const current = valueIn(pass, componentId(source));
      return current === undefined ? 1 : isNone(current) ? 0 : current;
    },
    isOff: (path) => !!placedAt(pass, path).report?.off,
  };
}

/** Everything that a calculation has to meet. At another condition, the accepted values of the choices say nothing. */
export const requirementsIn = (pass: Pass): Requirement[] => {
  const { circuit } = pass.of;
  const { at } = circuit.top;
  const isHeld = !isLine(at) && !!at.sized;
  return requirementsOf(circuit, knownIn(pass), (level) =>
    isHeld ? [] : openChoices(pass, level),
  );
};

/** An unknown that a side of the engine reads. A quantity of a transistor comes from its sizing. */
function unknownIn(pass: Pass, id: string): number | undefined {
  const { kind, path, name } = partsOf(id);
  if (kind !== 'device') return valueIn(pass, id);
  const { report, point } = placedAt(pass, path);
  const x = name === 'W' ? (report?.ok ? report.W : undefined) : point?.[name as keyof RegionPoint];
  return Number.isNaN(x) ? undefined : x;
}

/** One side of a requirement as a number. `where` is what a finding about an expression of the sheet calls it. */
function sideIn(
  pass: Pass,
  { expr, at, binds }: Side,
  where: string,
  warn: (w: QAWarning) => void = NO_WARN,
): number | undefined {
  if (binds) return evalBound({ expr, binds }, (id) => unknownIn(pass, id));
  const { tree, levels } = pass.of.circuit;
  const values = valuesAt(pass, at);
  return evalScalar(expr, values, sheetScope(tree, levels.get(at)!, values), warn, where);
}

/** The checks of one level of a calculation: the result of each requirement of the level (requirementsAt). A least
 *  headroom has one result for all the transistors that it covers. */
export function checksAt(pass: Pass, level: CircuitLevel, read: CheckedWith): CheckResult[] {
  const all = requirementsAt(pass.of.circuit, level, knownIn(pass));
  const headrooms = all.filter((r) => r.of === 'headroom');
  // Two transistors can have one name by mistake, and then the checks of their headrooms have one id.
  const asked = new Set(headrooms.map(({ least }) => least));
  return [
    ...all.flatMap((r) => (r.of === 'headroom' ? [] : (checkOf(pass, r, read) ?? []))),
    ...[...asked].flatMap((least) => {
      const covered = headrooms.filter((r) => r.least === least);
      return leastHeadroomOf(pass, covered, read) ?? [];
    }),
  ];
}

type Checked<Of extends CheckedRequirement['of']> = Extract<CheckedRequirement, { of: Of }>;

/** The result of a requirement, or undefined where it has none. */
function checkOf(
  pass: Pass,
  r: Exclude<CheckedRequirement, Checked<'headroom'>>,
  read: CheckedWith,
): CheckResult | undefined {
  const { check, left, right } = r;
  const { nearMiss, warn } = read;
  const sideOf = (side: 'lhs' | 'rhs'): number | undefined =>
    sideIn(pass, side === 'lhs' ? left : right, `check "${check.id}" ${side}`, warn);
  const sides: Sides = [sideOf('lhs'), sideOf('rhs')];
  switch (r.of) {
    case 'sheet':
      return statedCheck(check, sides, nearMiss);
    case 'source':
      return sourceCheckAt(pass, r, sides, read);
    case 'region':
      return regionCheck(r, sides, nearMiss, !!placedAt(pass, r.path).report?.ok);
    case 'width':
      return widthCheck(check, sides, nearMiss);
  }
}

/** The result of a least headroom, from its requirement on each transistor that it covers. A headroom is the margin of
 *  the region check, with the rounding of that check (headroomAt). */
function leastHeadroomOf(
  pass: Pass,
  covered: readonly Checked<'headroom'>[],
  { nearMiss, warn }: CheckedWith,
): CheckResult | undefined {
  const [{ check, right }] = covered;
  const rooms = covered.map((r) => ({
    check: r.check,
    headroom: r.line && headroomAt(r.line, placedAt(pass, r.left.at)),
  }));
  return headroomCheck(rooms, sideIn(pass, right, check.id, warn), nearMiss);
}

/** The check of a current source at the current that it has. Undefined where nothing in the sheets gives the
 *  voltage of one of its nodes, which is then said. */
function sourceCheckAt(
  pass: Pass,
  { check, path, source, nodes }: Checked<'source'>,
  sides: Sides,
  { warn = NO_WARN, missOf = () => ({}) }: CheckedWith,
): CheckResult | undefined {
  const { order, circuit } = pass.of;
  const { tree } = circuit;
  const { name } = check.currentSource!;
  const { node } = namesAt(tree.levels.get(path) ?? tree.top);
  const open = nodes.find((w) => w !== GROUND && !order.cell.has(nodeId(w)));
  if (open !== undefined) {
    warn({
      rule: 'sheet-source-voltage',
      severity: 'warning',
      message: `V(${node(open)}) has no value, so the voltage across ${name} is not checked`,
      location: name,
    });
    return undefined;
  }
  const voltageOf = (w: string): number | undefined => voltageIn(pass, w);
  const current = valueIn(pass, componentId(source));
  const load = loadOn(flatCircuit(tree.levels.values()), source, current ?? 1, voltageOf);
  const volts = load && voltageOf(load.node);
  const beyondTyped = volts === undefined ? undefined : pastTyped(pass, volts);
  const range = load && {
    ...{ node: node(load.node), volts: volts ?? NaN },
    least: load.lowest === undefined ? undefined : voltageOf(load.lowest),
    most: load.highest === undefined ? undefined : voltageOf(load.highest),
    ...(beyondTyped ? { beyondTyped } : {}),
  };
  const [across, least] = sides;
  return sourceCheck(check, [current === undefined ? undefined : across, least], () => ({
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
  for (const { input, missed } of inputsAt(pass)) {
    const { sheet, name } = foundAs(input);
    if (missed && sheet === top.path) delete values[name];
  }
  // At another condition the sizes stay, and the accepted values of the other choices say nothing there.
  if (!isLine(top.at) && !top.at.sized)
    for (const choice of openChoices(pass, top))
      if (acceptedMissed(pass, choice, values[choice.name])) delete values[choice.name];
  const checks = [...levels.values()].flatMap((level) =>
    checksAt(pass, level, { nearMiss }).map((c) => [level.path + c.id, c] as const),
  );
  return { values, checks: new Map(checks) };
}
