// What a design has to meet, as one list: what its sheet asks for, what the engine adds for each part, and what the
// designer accepts for each value that is found. A requirement compares two expressions, so the same one can be read
// as two numbers at a calculated point, as a sum of node voltages, or with its slopes. Pure; zero DOM.

import { TOL_PCT_DEFAULT } from '../constants';
import type { DeviceTable } from '../types';
import { REGION_OPS, type CheckHead } from './checks';
import type { Circuit, CircuitLevel } from './circuit';
import { levelPrefix } from './depends';
import { flatCircuit, nodeWithoutLoad, type FlatCircuit, type FlatElement } from './flat';
import { axesOf, axisDirection, signsOf } from './forms';
import { namesAt } from './laws';
import {
  coveredBy,
  isLine,
  leastHeadroomsOf,
  type HeadroomRequirement,
  type LinedSheet,
  type TransistorLine,
} from './lines';
import type { Said } from './relations';
import { differenceText, sourceNodes, type SourceNodes } from './sources';
import { rangeOf } from './span';
import { foundAs, inputLimits } from './supplies';
import {
  childPath,
  engineChecks,
  GROUND,
  isOfSource,
  MIN_WIDTH_CHECK_ID,
  REGION_CHECK_ID,
  regionRequirement,
  type CheckKind,
  type CheckOp,
  type LimitEnd,
  type SheetCheck,
  type SheetVar,
  type SourceCheck,
} from './types';
import { nodeId } from './voltages';

/** One side of a requirement: an expression at a level of the sheet. */
export interface Side extends Pick<Said, 'expr' | 'at'> {
  /** The unknowns that its names stand for, where the engine writes the side. The level says what the names stand
   *  for in a side that the sheet writes. */
  readonly binds?: Said['binds'];
}

/** A side that the engine writes. */
type BoundSide = Required<Side>;

/** What every requirement has. */
interface Compared<Head = Pick<CheckHead, 'id' | 'kind' | 'op'>> {
  /** The path of the level that has it. */
  readonly path: string;
  readonly check: Head;
  readonly left: Side;
  readonly right: Side;
}

/** A requirement of the sheet, or one that the engine adds to a part. A design that misses one that is not advisory
 *  is non-compliant. Each has a result, whose key is the path with the id of the check (treeCheckResults). */
export type CheckedRequirement = Compared<CheckHead> &
  (
    | { readonly of: 'sheet' }
    /** An ideal current source needs at least 0 V across it. */
    | { readonly of: 'source'; readonly source: FlatElement; readonly nodes: SourceNodes }
    /** A transistor has to be in its stated region. `needsLoadAt` is the node where the circuit has no load for it,
     *  so that it has no current and no drain-source voltage. */
    | { readonly of: 'region'; readonly line: TransistorLine; readonly needsLoadAt?: string }
    /** A transistor can't be narrower than the smallest width of its table. */
    | { readonly of: 'width' }
    /** One transistor that a least headroom covers. A block without its sheet has no `line`. */
    | {
        readonly of: 'headroom';
        readonly least: HeadroomRequirement;
        readonly line?: TransistorLine;
      }
  );

/** One end of the values that the designer or the supplies allow for a value that is found. A design that misses it is
 *  non-compliant. */
export type AcceptedRequirement = Compared & { readonly of: 'input' | 'choice' };

/** One end of a voltage in the table of a transistor. Past it, the table says nothing, so the verdict is
 *  undetermined. */
export type TableRequirement = Compared & { readonly of: 'table' };

export type Requirement = CheckedRequirement | AcceptedRequirement | TableRequirement;

/** What is known at the point that is asked about. Some requirements depend on it: which node of a current source
 *  has to be the higher one, and whether a switch is off. */
export interface KnownAt {
  /** The number of an unknown, where it is known. */
  readonly numberOf: (id: string) => number | undefined;
  /** The current of a source. The source has no requirement where it is zero or not known. */
  readonly currentOf: (source: FlatElement) => number | undefined;
  /** Whether the transistor at a path is a switch that is off. */
  readonly isOff: (path: string) => boolean;
}

const voltagesIn =
  ({ numberOf }: Pick<KnownAt, 'numberOf'>) =>
  (wire: string): number | undefined =>
    wire === GROUND ? 0 : numberOf(nodeId(wire));

/** A quantity of the transistor at a path, as an unknown. */
const deviceId = (path: string, quantity: string): string => `d:${path}${quantity}`;

/** An expression of the quantities of the transistor at a path. */
const ofTransistor = (path: string, expr: string, quantities: readonly string[]): BoundSide => ({
  expr,
  at: path,
  binds: Object.fromEntries(quantities.map((q) => [q, deviceId(path, q)])),
});

const numberAt = (path: string, x: number): BoundSide => ({ expr: String(x), at: path, binds: {} });

const voltageAt = (path: string, wire: string): BoundSide =>
  wire === GROUND
    ? numberAt(path, 0)
    : { expr: 'V(node)', at: path, binds: { 'V(node)': nodeId(wire) } };

/** The voltage from the node `low` to the node `high`. */
function voltageAcross(path: string, [high, low]: SourceNodes): BoundSide {
  if (low === GROUND) return voltageAt(path, high);
  const above: Said['binds'] = high === GROUND ? {} : { 'V(high)': nodeId(high) };
  return {
    expr: differenceText(high === GROUND ? GROUND : 'high', 'low'),
    at: path,
    binds: { ...above, 'V(low)': nodeId(low) },
  };
}

/** What a current source needs at the current that it has: at least 0 V from the node that its current leaves to the
 *  node where it arrives. Undefined where nothing limits the source (sourceNodes). */
export function acrossSource(
  flat: FlatCircuit,
  source: FlatElement,
  known: Pick<KnownAt, 'currentOf' | 'numberOf'>,
):
  { readonly nodes: SourceNodes; readonly left: BoundSide; readonly right: BoundSide } | undefined {
  if (source.element.kind !== 'I') return undefined;
  const nodes = sourceNodes(flat, source, known.currentOf(source), voltagesIn(known));
  const { path } = source.sheet.at;
  return nodes && { nodes, left: voltageAcross(path, nodes), right: numberAt(path, 0) };
}

function ofSheet({ path }: CircuitLevel, check: SheetCheck): CheckedRequirement {
  const { id, kind, lhs, op, rhs, tolPct = TOL_PCT_DEFAULT } = check;
  const within = op === '==' ? { tolPct } : {};
  return {
    ...{ of: 'sheet', path, check: { id, kind, op, text: `${lhs} ${op} ${rhs}`, ...within } },
    left: { expr: lhs, at: path },
    right: { expr: rhs, at: path },
  };
}

function ofSource(
  { tree }: Circuit,
  { path }: CircuitLevel,
  { id, kind, op, currentSource: name }: SourceCheck,
  known: KnownAt,
): CheckedRequirement[] {
  const flat = flatCircuit(tree.levels.values());
  const source = flat.elements.find(
    ({ sheet, element }) => childPath(sheet.inst, element.name) === path + name,
  );
  const across = source && acrossSource(flat, source, known);
  if (!across) return [];
  const { node } = namesAt(tree.levels.get(path) ?? tree.top);
  const [high, low] = across.nodes.map((w) => (w === GROUND ? w : node(w)));
  const text = `${differenceText(high, low)} ${op} 0`;
  return [
    {
      of: 'source',
      path,
      check: { id, kind, op, text, currentSource: { name } },
      source,
      ...across,
    },
  ];
}

function ofRegion(
  { tree }: Circuit,
  { path }: CircuitLevel,
  line: TransistorLine,
  kind: CheckKind,
): CheckedRequirement {
  const { region, byDefault } = regionRequirement(line) ?? {};
  const isKnown = region === 'saturation' || region === 'triode';
  const op = REGION_OPS[isKnown ? region : 'saturation'];
  const check = {
    ...{ id: REGION_CHECK_ID, kind, op, text: `abs(vds) ${op} vdsat` },
    ...(byDefault ? { byDefault: true as const } : {}),
    ...(isKnown ? { region } : {}),
  };
  const needsLoadAt =
    region === 'saturation' ? nodeWithoutLoad(flatCircuit(tree.levels.values()), path) : undefined;
  return {
    ...{ of: 'region', path, check, line },
    left: ofTransistor(path, 'abs(vds)', ['vds']),
    right: ofTransistor(path, 'vdsat', ['vdsat']),
    ...(needsLoadAt === undefined ? {} : { needsLoadAt }),
  };
}

function ofWidth({ path }: CircuitLevel, smallest: number, kind: CheckKind): CheckedRequirement {
  const op = '>=';
  return {
    of: 'width',
    path,
    check: { id: MIN_WIDTH_CHECK_ID, kind, op, text: `W ${op} W_min`, minWidth: true },
    left: ofTransistor(path, 'W', ['W']),
    right: numberAt(path, smallest),
  };
}

/** What the engine adds for a transistor (engineChecks). No region describes an open switch, because it has a voltage
 *  across it. Where the table gives no smallest width, there is nothing to compare, and the run names the table
 *  (SheetResult.widthsNotChecked). */
const ofLine = (
  circuit: Circuit,
  level: CircuitLevel,
  line: TransistorLine,
  { isOff }: KnownAt,
): CheckedRequirement[] =>
  engineChecks(line).flatMap(({ id, kind }) => {
    if (id === REGION_CHECK_ID)
      return isOff(level.path) ? [] : [ofRegion(circuit, level, line, kind)];
    const smallest = level.table?.meta.minWidth;
    return smallest === undefined ? [] : [ofWidth(level, smallest, kind)];
  });

/** Each transistor that a least headroom covers, for each least headroom of a sheet. */
const ofHeadrooms = ({ path, at }: CircuitLevel): CheckedRequirement[] =>
  leastHeadroomsOf(at).flatMap((least) => {
    const { id, kind, min, of } = least;
    const op = '>=';
    const text = `${of ? `${of.name}.` : ''}headroom ${op} ${min}`;
    return coveredBy(at as LinedSheet, least).map(({ device, line }): CheckedRequirement => {
      const inside = path + levelPrefix(device);
      return {
        ...{ of: 'headroom', path, check: { id, kind, op, text, transistor: device } },
        ...{ least, line },
        left: ofTransistor(inside, 'abs(vds) - vdsat', ['vds', 'vdsat']),
        right: { expr: min, at: path },
      };
    });
  });

/** What one level has to meet, in the order of its results: what its sheet asks for, what the engine adds for each
 *  current source and for a transistor, and its least headrooms, one for each transistor. */
export function requirementsAt(
  circuit: Circuit,
  level: CircuitLevel,
  known: KnownAt,
): CheckedRequirement[] {
  const { at, place } = level;
  return [
    ...(isLine(at) ? [] : at.checks).flatMap((c) =>
      isOfSource(c) ? ofSource(circuit, level, c, known) : [ofSheet(level, c)],
    ),
    ...(place.line ? ofLine(circuit, level, place.line, known) : []),
    ...ofHeadrooms(level),
  ];
}

/** The ends of some values, each as a comparison of `left` with it. An end that is absent gives none. */
const within = (
  { left, ...head }: { readonly id: string; readonly kind: CheckKind; readonly left: Side },
  { min, max }: { readonly min?: Side; readonly max?: Side },
): Compared[] => {
  const against = (op: CheckOp, right: Side | undefined): Compared[] =>
    right ? [{ path: left.at, check: { ...head, op }, left, right }] : [];
  return [...against('>=', min), ...against('<=', max)];
};

/** What the inputs whose voltages the tool finds have to stay within (inputLimits). */
const ofInputs = (circuit: Circuit, known: KnownAt): AcceptedRequirement[] =>
  inputLimits(circuit, voltagesIn(known)).flatMap(({ input, limit }) => {
    const { sheet, name: id } = foundAs(input);
    const sideOf = (end: LimitEnd | undefined): Side | undefined =>
      end && (end.supply === undefined ? numberAt(sheet, end.volts) : voltageAt(sheet, end.supply));
    const left = voltageAt(sheet, input.wire);
    const ends = { min: sideOf(limit.min), max: sideOf(limit.max) };
    return within({ id, kind: 'physical', left }, ends).map((r) => ({ ...r, of: 'input' }));
  });

/** The values that the designer accepts for a choice of a level. */
const ofChoice = (path: string, { name, range = {} }: SheetVar): AcceptedRequirement[] => {
  const sideOf = (end: number | undefined): Side | undefined =>
    end === undefined ? undefined : numberAt(path, end);
  const left = { expr: name, at: path, binds: { [name]: `p:${path}${name}` } };
  const ends = { min: sideOf(range.min), max: sideOf(range.max) };
  return within({ id: name, kind: 'spec', left }, ends).map((r) => ({ ...r, of: 'choice' }));
};

const VOLTAGES = ['vgs', 'vds', 'vsb'] as const;

/** The voltages that a transistor reads its table at, by their axes. `vds` is the drawn one. Where it points against
 *  the line of a transistor that can have it of either sign, the drain and the source are exchanged. */
function voltagesRead(
  { polarity }: TransistorLine,
  table: DeviceTable,
  vds: number | undefined,
  isEitherWay: boolean,
): Readonly<Record<(typeof VOLTAGES)[number], string>> | undefined {
  const drawn = { vgs: 'vgs', vds: 'vds', vsb: 'vsb' };
  if (!isEitherWay) return drawn;
  const signs = signsOf(polarity, axesOf(table));
  if (vds === undefined || typeof signs === 'string') return undefined;
  if (vds * (axisDirection(table, 'vds') ?? 1) >= 0) return drawn;
  return { vgs: 'vgs - vds', vds: '-vds', vsb: `vsb ${signs.m === signs.k ? '-' : '+'} vds` };
}

/** What keeps each voltage of a transistor inside its table. The gate voltage of a switch that is off can be outside,
 *  because its current is known there too (off.ts). */
function ofTable(
  { path, table, place: { line } }: CircuitLevel,
  { isOff, numberOf }: KnownAt,
): TableRequirement[] {
  if (!line || !table) return [];
  // A switch that is off can have a voltage of either sign across it.
  const isEitherWay = !!line.bothWays || isOff(path);
  const read = voltagesRead(line, table, numberOf(deviceId(path, 'vds')), isEitherWay);
  if (!read) return [];
  return VOLTAGES.flatMap((id) => {
    const { values = [] } = table.grid.axes.find((a) => a.name === id) ?? {};
    if (values.length < 2 || (id === 'vgs' && isOff(path))) return [];
    const [min, max] = rangeOf(values).map((x) => numberAt(path, x));
    const left = ofTransistor(path, read[id], id === read[id] ? [id] : [id, 'vds']);
    return within({ id, kind: 'physical', left }, { min, max }).map((r) => ({ ...r, of: 'table' }));
  });
}

/** Everything that a circuit has to meet at a point. `choicesOf` gives the choices of a level that the sheet leaves
 *  open, with the values that the designer accepts for them (openChoices). */
export function requirementsOf(
  circuit: Circuit,
  known: KnownAt,
  choicesOf: (level: CircuitLevel) => readonly SheetVar[],
): Requirement[] {
  const levels = [...circuit.levels.values()];
  return [
    ...levels.flatMap((level) => requirementsAt(circuit, level, known)),
    ...ofInputs(circuit, known),
    ...levels.flatMap((level) => choicesOf(level).flatMap((p) => ofChoice(level.path, p))),
    ...levels.flatMap((level) => ofTable(level, known)),
  ];
}
