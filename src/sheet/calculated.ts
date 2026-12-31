// How each value of a result was calculated: the equation or the read of the table that gave it, with the
// number of each part. The equations are those of the order of calculation, so the one in a result is the
// one that was evaluated, and only its names are those of a sheet file. Pure; zero DOM.

import {
  definitionAt,
  derivedFrom,
  fallbacksWhereRead,
  widthInvariant,
  type FallbackNote,
} from '../derive';
import { sizingEquations } from '../device';
import { CONSTANT_UNITS } from '../constants';
import { parse } from '../expr';
import { readUnit, statedUnit, unitSpelling } from '../expr/units';
import {
  FINGERS,
  SIZING_SCALARS,
  ZERO_AT_REST_KEYS,
  columnRead,
  namespaceUnit,
} from '../namespace';
import {
  valueOf,
  valuesAt,
  type Order,
  type Pass,
  type Reading,
  type Step,
  type Term,
} from './calculate';
import { capacitancesIn } from './capacitance';
import { sidesOf } from './checks';
import type { CircuitLevel } from './circuit';
import { REF } from './flat';
import { FINGER, againstDrawing, isLine, statedCurrent } from './lines';
import { add, atomPoly, normalizeSrc, shown, type Poly } from './linear';
import { idOf, nameInFile, partsOf } from './meaning';
import type { SheetTree } from './structure';
import { isOfDrawing, ofChannel, placedBy, type Sized } from './transistor';
import {
  GROUND,
  PATH_SEP,
  PROVIDE_SEP,
  isMadeName,
  sizedFrom,
  splitProvide,
  voltsOf,
  type CalculatedBy,
  type CalculatedPart,
  type CalculatedValue,
  type CheckResult,
  type CircuitLaw,
  type TableRead,
  type Terminal,
} from './types';
import { foundInputs } from './supplies';
import { unitAt } from './units';
import { STATEMENT_KINDS, capacitanceId, nodeId } from './voltages';

/** How a value was calculated, without its name and its number. */
type How = CalculatedBy & Pick<CalculatedValue, 'parts' | 'fallbacks' | 'flows'>;

/**
 * How the values of the level at `path` were calculated. Without `values`, it is that of the capacitances of
 * nodes that its expressions read, which every result has. With the numbers that its result shows, it is
 * that of each of them. A number that the designer typed, or that the run holds, is not calculated.
 */
export function calculatedAt(
  pass: Pass,
  path: string,
  values?: Readonly<Record<string, number>>,
): CalculatedValue[] {
  const { tree, levels } = pass.of.circuit;
  const level = levels.get(path);
  if (!level) return [];
  const sums = capacitancesAt(pass, level);
  if (!values) return sums;
  const others = Object.entries(values).flatMap(([name, value]): CalculatedValue[] => {
    // The quantities of a part stand in its own report, and no sheet has a name that the engine made.
    if (splitProvide(name) || isMadeName(name) || !Number.isFinite(value)) return [];
    const m = tree.meaning(name, path);
    if (['capacitance', 'value', 'refused', 'nothing'].includes(m.kind)) return [];
    const id = idOf(m);
    const how = howOf(pass, id);
    return how ? [{ name, ...unitOf(pass, id), value, ...how }] : [];
  });
  return [...sums, ...others];
}

// The capacitance of a node ------------------------------------------------------------------------

/** What each capacitance of a node that the expressions of a level read is made of. One that the check
 *  before the calculation withholds is not here, because nothing evaluated it. */
function capacitancesAt(pass: Pass, level: CircuitLevel): CalculatedValue[] {
  const { circuit, order } = pass.of;
  if (!order.sums.size) return [];
  return [...capacitancesIn(circuit.tree, level)].flatMap(([name, node]) => {
    const id = capacitanceId(node);
    const how = sumBehind(pass, id);
    return how ? { ...partOf(pass, id), name, ...how } : [];
  });
}

function sumBehind(pass: Pass, id: string): How | undefined {
  const { order, held } = pass.of;
  const terms = order.sums.get(id);
  if (!terms || held.withheld?.has(id)) return undefined;
  return {
    kind: 'sum',
    equation: terms.map(termInFile).join(' + ') || '0',
    parts: terms.map((term) => partOfSum(pass, term)),
  };
}

/** A term of a sum in the names of the whole circuit: `M3.cgg + M3.cdd - 2*M3.cgd`, or the name of a
 *  component. */
const termInFile = ({ part, said, charge }: Term): string =>
  charge ? renamed(said.expr, (column) => `${part.name}.${column}`) : part.name;

function partOfSum(pass: Pass, { part, said, charge, reading }: Term): CalculatedPart {
  const value = valueOf(reading, pass);
  const of = {
    name: part.name,
    unit: 'F',
    term: said.expr,
    ...(value !== undefined && Number.isFinite(value) ? { value } : {}),
  };
  if (part.kind === 'capacitor' || !charge) return of;
  const { table, names } = pass.of.circuit.levels.get(part.at) ?? {};
  const isExchanged = !!pass.sized.get(part.at)?.report?.channel;
  const read = charge.columns.map((column) => columnRead(column, isExchanged));
  const lacks = names && read.find((column) => !names.gives.has(column));
  return {
    ...of,
    terminals: part.on,
    ...(table ? { table: table.id.device } : {}),
    ...(charge.fallbacks.length ? { fallbacks: charge.fallbacks } : {}),
    ...(lacks ? { lacks } : {}),
  };
}

/** The lesser forms that some expressions read, each once: those of the capacitances of nodes that `names`
 *  has. */
export function fallbacksBehind(
  calculated: readonly CalculatedValue[] | undefined,
  names: readonly string[],
): FallbackNote[] {
  const read = (calculated ?? []).filter((c) => c.kind === 'sum' && names.includes(c.name));
  const notes = read.flatMap((c) => c.parts.flatMap((p) => p.fallbacks ?? []));
  return [...new Map(notes.map((n) => [n.quantity, n])).values()];
}

// One value ----------------------------------------------------------------------------------------

/** One unknown with how it was calculated. Undefined for one that is given. */
export function calculatedOf(pass: Pass, id: string): CalculatedValue | undefined {
  const how = howOf(pass, id);
  return how && { ...partOf(pass, id), ...how };
}

/** Whether an equation of the sheet gives an unknown, or the capacitances that are on a node. The laws of
 *  Kirchhoff, a search, a table or the designer give each other one. */
export function isByEquation(pass: Pass, id: string): boolean {
  const { kind } = partsOf(id);
  return (
    ['equation', 'param', 'capacitance', 'device'].includes(kind) &&
    ['expression', 'sum'].includes(howOf(pass, id)?.kind ?? '')
  );
}

/** How the value of an unknown was calculated. Undefined for one that is given. */
function howOf(pass: Pass, id: string): How | undefined {
  const { circuit, order, held } = pass.of;
  const { kind, path, name } = partsOf(id);
  if (kind === 'capacitance') return sumBehind(pass, id);
  if (kind === 'param') {
    if (held.imposed && Object.hasOwn(held.imposed, path + name)) return undefined;
    const sides = order.sides.get(path + name);
    if (sides && !sides.calculated) return searchOf(pass, id, sides);
  }
  if (kind === 'device') {
    const level = circuit.levels.get(path)!;
    const how = ofTransistor(pass, level, name);
    const isTurned = pass.sized.get(path)?.report.channel && level.line;
    const flows =
      isTurned && (how?.kind === 'table' || isOfDrawing(name)) && againstDrawing(isTurned);
    return how && flows ? { ...how, flows } : how;
  }
  const step = order.givenBy.get(order.cell.get(id) as number);
  if (step?.kind !== 'expression') return undefined;
  const stated = kind === 'node' ? statedVoltage(circuit.tree, name) : undefined;
  // The list of another node shows what its search made equal.
  const sum =
    kind === 'node' && isInput(pass, name) ? voltageSum(pass, id, step.reading) : undefined;
  if (sum) return sum;
  if (stated) return { kind: 'expression', ...asWritten(pass, stated.path, stated.expr) };
  return byReading(pass, id, step.reading, lawOf(pass, id));
}

/** The expression that the sheet gives for the voltage of a node, and where it stands. The calculation has it
 *  as a sum with a number before each term, so `V(vdd)/3` would read as `0.3333333333333333*V(vdd)`.
 *  Undefined where the sheet gives one name or one number, which the calculation has as it is. */
function statedVoltage(tree: SheetTree, node: string): { expr: string; path: string } | undefined {
  const by = tree.nodes?.givers.get(node)?.by;
  if (by?.kind !== STATEMENT_KINDS.anchor || by.a !== node || by.b !== REF || !by.expr)
    return undefined;
  const { src, at } = by.expr;
  // A value that takes the place of the voltage of a node has brackets around it.
  const expr = src.replace(/(?<![\w.])\(([\w.]+|V\(\w+\))\)/g, '$1');
  return /^\s*([\w.]+|V\(\w+\))\s*$/.test(expr) ? undefined : { expr, path: at.path };
}

function isInput({ of }: Pass, wire: string): boolean {
  const { at } = of.circuit.top;
  return !isLine(at) && foundInputs(at).some((input) => input.wire === wire);
}

type SumOfVoltages = Pick<Extract<How, { kind: 'law' }>, 'equation' | 'parts'>;

/** The sum of voltages that gives the voltage of a node, or of the choice that is this voltage. Undefined where
 *  Kirchhoff's voltage law gives none, such as for a voltage that a requirement sets. */
export function sumOf(pass: Pass, id: string): SumOfVoltages | undefined {
  const { order } = pass.of;
  const { ids } = indexOf(order);
  const isOf = (node: string): boolean => {
    const step = order.givenBy.get(order.cell.get(node) as number);
    return step?.kind === 'expression' && aloneIn(order, step.reading) === id;
  };
  const node =
    partsOf(id).kind === 'node' ? id : ids.find((x) => partsOf(x).kind === 'node' && isOf(x));
  const step = node === undefined ? undefined : order.givenBy.get(order.cell.get(node) as number);
  if (node === undefined || step?.kind !== 'expression') return undefined;
  const how = voltageSum(pass, node, step.reading) ?? howOf(pass, node);
  return how?.kind === 'law' && how.law === 'KVL' ? how : undefined;
}

/** The unknown whose value a reading has as it is. */
export function aloneIn(order: Order, { names: [first], src, cells }: Reading): string | undefined {
  const cell = src.trim() === first ? cells.get(first) : undefined;
  return cell === undefined ? undefined : indexOf(order).ids[cell];
}

/** A voltage that a search found, as the sum that Kirchhoff's voltage law gives there: `M2.vgs + V(x)` for the gate
 *  of a cascode. Undefined where the search meets something else. */
function voltageSum(pass: Pass, id: string, reading: Reading): How | undefined {
  const { order } = pass.of;
  const { ids } = indexOf(order);
  const by = aloneIn(order, reading);
  const sides = by?.startsWith('p:') ? order.sides.get(by.slice(2)) : undefined;
  if (by === undefined || !sides || sides.calculated || lawOf(pass, by)?.law !== 'KVL')
    return undefined;
  const formOf = ({ src, cells }: Reading): Poly =>
    normalizeSrc(src, (name) => {
      const at = cells.get(name);
      return at === undefined ? undefined : atomPoly(ids[at]);
    });
  const form = add(formOf(sides.lhs), formOf(sides.rhs), -1);
  const own = form.get(id);
  if (!own || ![...form.keys()].every((x) => x === '' || order.cell.has(x))) return undefined;
  const of = (one: string): CalculatedPart => partOf(pass, one);
  // What rises with the voltage comes first, and a V_GS before the node that it stands on.
  const terms = [...form]
    .filter(([x]) => x !== id && x !== nodeId(GROUND))
    .map(([x, c]) => ({ x, by: -c / own, isNode: x === '' || partsOf(x).kind === 'node' }))
    .sort((a, b) => Number(a.by < 0) - Number(b.by < 0) || Number(a.isNode) - Number(b.isNode));
  const equation = terms.map(({ x, by }, i) => {
    const size = Math.abs(by);
    const term = x === '' ? shown(size) : `${size === 1 ? '' : `${shown(size)}*`}${of(x).name}`;
    return `${by < 0 ? (i ? ' - ' : '-') : i ? ' + ' : ''}${term}`;
  });
  const parts = terms.flatMap(({ x }) => (x === '' ? [] : [of(x)]));
  return { kind: 'law', ...KVL, equation: equation.join('') || '0', parts };
}

/** An expression in the words of the sheet at `path`, with its parts. */
export function asWritten(pass: Pass, path: string, expr: string): ReturnType<typeof written> {
  const parts = new Map(
    [...pass.of.circuit.tree.meanings(expr, path)].flatMap(([name, m]) => {
      const read = m.kind === 'value' ? scalarOf(pass, m.at.path, m.name) : partOf(pass, idOf(m));
      return read ? [[name, read] as const] : [];
    }),
  );
  return written(expr, parts);
}

/** How a reading gave the value of `id`. A value that only has the number of another one by the same name,
 *  such as the voltage of a node that a search finds, was calculated as that one. */
function byReading(
  pass: Pass,
  id: string,
  reading: Reading,
  law: CircuitLaw | undefined,
  kind: 'expression' | 'size' = 'expression',
): How | undefined {
  if (reading.literal !== undefined && !law) return undefined;
  const by = aloneIn(pass.of.order, reading);
  if (by !== undefined && nameInFile(by) === nameInFile(id)) return howOf(pass, by);
  const { equation, parts } = equationOf(pass, reading);
  return { ...(law ? { kind: 'law', ...law } : { kind }), equation, parts };
}

/** What the circuit says that gives a value, where the sheet does not say it. */
function lawOf(pass: Pass, id: string): CircuitLaw | undefined {
  const { tree } = pass.of.circuit;
  const { kind, name } = partsOf(id);
  if (kind === 'node') {
    const giver = tree.nodes?.givers.get(name);
    if (!giver) return undefined;
    if (!giver.by) return { law: 'equal-halves' };
    const { kind: by, expr } = giver.by;
    // A source has its value here. A part without one only carries no current (voltagesJoined).
    if (by === STATEMENT_KINDS.element) return expr ? KVL : NO_CURRENT;
    return by === STATEMENT_KINDS.placement ? KVL : undefined;
  }
  const law = tree.lawOf(id);
  if (!law || law.kind === 'line') return undefined;
  if (law.kind !== 'currents') return { law: 'KVL' };
  const node = law.node?.replaceAll(PROVIDE_SEP, PATH_SEP);
  return { law: 'KCL', ...(node === undefined ? {} : { node }) };
}

function searchOf(
  pass: Pass,
  id: string,
  { lhs, rhs }: { readonly lhs: Reading; readonly rhs: Reading },
): How {
  const [left, right] = [lhs, rhs].map((side) => {
    const value = valueOf(side, pass);
    const { equation: expr, parts, unit } = equationOf(pass, side);
    return {
      side: {
        expr,
        ...(unit === undefined ? {} : { unit }),
        ...(value === undefined ? {} : { value }),
      },
      parts,
    };
  });
  return {
    kind: 'search',
    ...lawOf(pass, id),
    sides: [left.side, right.side],
    parts: distinct([...left.parts, ...right.parts]),
  };
}

// A quantity of a transistor -----------------------------------------------------------------------

function ofTransistor(pass: Pass, level: CircuitLevel, name: string): How | undefined {
  const { order } = pass.of;
  const { path, line } = level;
  const states = indexOf(order).states.get(path);
  if (!line || !states || SIZING_SCALARS.some((k) => k === name)) return undefined;
  const id = `d:${path}${name}`;
  const cell = states.get(name);
  const step = cell === undefined ? undefined : order.givenBy.get(cell);
  // A current that the gm and the gm/ID of the line give is no statement of the sheet.
  const isMade = name === 'id' && !line.states.id;
  const known = [...states.keys()].filter((q) => !(isMade && q === 'id'));
  const { channel } = pass.sized.get(path)?.report ?? {};
  const src = sizingEquations(known, !!channel).get(name);
  const stated = name === 'id' ? statedCurrent(line) : line.states[name];
  const isWritten = step?.kind === 'statement' && stated?.expr === step.reading.src;
  const ends = isWritten ? undefined : ENDS_OF[name];
  const law = isWritten ? undefined : ends ? KVL : lawOf(pass, id);
  if (step?.kind === 'statement' && !(isWritten && src !== undefined)) {
    return (
      (ends && !step.reading.names.length && betweenNodes(pass, level, ends)) ||
      byReading(pass, id, step.reading, law, isWritten ? 'expression' : 'size')
    );
  }
  const own = (kind: { kind: 'size' } | ({ kind: 'law' } & CircuitLaw), src: string): How => ({
    ...kind,
    ...written(
      src,
      new Map((src.match(NAME) ?? []).map((n) => [n, partOf(pass, `d:${path}${n}`)])),
    ),
  });
  if (name === FINGERS) return own({ kind: 'size' }, `W/${FINGER}`);
  if (name === 'vds' && line.diode === true) return own({ kind: 'law', ...KVL }, 'vgs');
  const isZeroAtRest = ZERO_AT_REST_KEYS.has(name) || name === 'id_w';
  if (isZeroAtRest && pass.sized.get(path)?.report.id === 0)
    return own({ kind: 'law', ...NO_CURRENT }, '0');
  if (src !== undefined) return own({ kind: 'size' }, src);
  // What the line leaves out is no read of the table.
  return ['L', 'vsb', 'vds'].includes(name) ? undefined : readOf(pass, level, states, name);
}

/** The terminals that each voltage of a transistor is between. */
const ENDS_OF: Readonly<Record<string, readonly [Terminal, Terminal] | undefined>> = {
  vgs: ['g', 's'],
  vds: ['d', 's'],
  vsb: ['s', 'b'],
};
/** A voltage that the calculation has as 0 because its two nodes are at one voltage, such as those of a closed
 *  switch, as the difference of the two. Undefined where the terminals are on one node. */
function betweenNodes(
  pass: Pass,
  { line, parent }: CircuitLevel,
  ends: readonly Terminal[],
): How | undefined {
  const [one, other] = ends.map((t) => line?.nodes?.[t]);
  return one === other || !one || !other || !parent
    ? undefined
    : { kind: 'law', ...KVL, ...asWritten(pass, parent.path, `V(${one}) - V(${other})`) };
}
const KVL: CircuitLaw = { law: 'KVL' };
const NO_CURRENT: CircuitLaw = { law: 'no-current' };

/** What the size of a transistor follows from. */
const BEFORE_SIZE: ReadonlySet<string> = new Set(['gm_id', 'id_w']);

/** The definition of a quantity that no column of the table holds, with the numbers that went into it.
 *  Undefined for one that a column gives. */
function definitionOf(
  name: string,
  { bases, report, quantities: { W, w0 } = {} }: Sized,
): (Pick<TableRead, 'width'> & ReturnType<typeof written>) | undefined {
  const definition = bases && definitionAt(bases, name);
  if (!definition) return undefined;
  const isOfTable = BEFORE_SIZE.has(name);
  const parts = Object.entries(definition.reads).map(([n, value]): CalculatedPart => {
    const unit = namespaceUnit(n) ?? CONSTANT_UNITS[n];
    return {
      name: n,
      ...(unit === undefined ? {} : { unit }),
      value: isOfTable && !widthInvariant(n) ? (value * w0) / W : value,
    };
  });
  // The table holds a positive current, also where the current flows against the drawing.
  const sign = report.channel && isOfDrawing(name) ? '-' : '';
  return { equation: sign + definition.expr, parts, ...(isOfTable ? { width: w0 } : {}) };
}

/** The read of the table that gave a quantity. */
function readOf(
  pass: Pass,
  { path, line, table }: CircuitLevel,
  states: ReadonlyMap<string, number>,
  name: string,
): How | undefined {
  const by = placedBy({ states });
  const sized = pass.sized.get(path);
  if (!by || !table || !sized) return undefined;
  const { bias, fallbacks: all = [] } = sized.report;
  // A simplified circuit reads another V_DS than that of the transistor.
  const values: Readonly<Record<string, number>> = ofChannel(
    { ...valuesAt(pass, path), ...bias },
    sized.report,
  );
  // No name stands for the gm of a metre of width.
  const isNamed = namespaceUnit(by.quantity) !== undefined;
  const first = by.pair ?? (isNamed ? [by.quantity] : (by.ratio ?? []));
  const isDiode = line!.diode === true;
  const isScaled = !widthInvariant(name) && namespaceUnit(name) !== undefined;
  // A width that the table gives follows from the other quantity of the two that set the transistor.
  const others = sizedFrom(states.keys()).filter((q) => !first.some((k) => k === q));
  const scale = name === 'W' ? others : isScaled ? ['W'] : [];
  const place = [...first, 'L', ...(isDiode ? [] : ['vds']), 'vsb', ...scale];
  const at = Object.fromEntries(
    place.flatMap((k) => (values[k] === undefined ? [] : [[k, values[k]]])),
  );
  const { width, ...definition } = definitionOf(name, sized) ?? { parts: [] };
  const read: TableRead = {
    table: table.id.device,
    at,
    ...(isDiode ? { isDiode } : {}),
    ...(width === undefined ? {} : { width }),
  };
  const { bases } = sized;
  const lesser = [...all, ...(bases ? fallbacksWhereRead((n) => Object.hasOwn(bases, n)) : [])];
  const fallbacks = lesser.filter((f) => derivedFrom([f.quantity])(name));
  return { kind: 'table', read, ...definition, ...(fallbacks.length ? { fallbacks } : {}) };
}

// A requirement --------------------------------------------------------------------------------------

/** How the left side and the margin of a check of the level at `path` were calculated. */
export function checkCalculated(
  pass: Pass,
  path: string,
  check: CheckResult,
): CheckResult['calculated'] {
  const { op, lhsValue, rhsValue, margin, marginPct, region, transistor, currentSource } = check;
  const { tolPct = 0 } = check;
  if (!Number.isFinite(margin)) return undefined;
  const as = (value: number, unit: string, equation: string, parts: CalculatedPart[]) => ({
    margin: { name: 'margin', unit, value, kind: 'margin', equation, parts } as const,
  });
  if (region) {
    const of = headroomOf(pass, path);
    const equation = op === '>=' ? of.equation : `${of.parts[1].name} - ${of.size}`;
    return as(margin, 'V', equation, of.parts);
  }
  const [left, right] = sidesOf(check);
  const { part, value } =
    transistor === undefined
      ? sideOf(pass, path, left, lhsValue, 'value')
      : leastHeadroom(pass, `${path}${transistor}${PATH_SEP}`, lhsValue);
  const own = value && { value };
  // The voltage across a current source is its own margin, and nothing is a share of zero.
  if (currentSource || (rhsValue === 0 && voltsOf(check) === undefined)) return own;
  const { part: limit } = sideOf(pass, path, right, rhsValue, 'limit');
  // A typed number states no unit, and it is in that of the other side.
  const unit = part.unit ?? limit.unit;
  const parts = [part, limit].map((p) => (unit === undefined ? p : { ...p, unit: p.unit ?? unit }));
  const [a, b] = parts.map((p) => p.name);
  const difference = op === '<=' ? `${b} - ${a}` : `${a} - ${b}`;
  if (voltsOf(check) !== undefined) return { ...own, ...as(margin, 'V', difference, parts) };
  const size = rhsValue < 0 ? `abs(${b})` : b;
  if (op !== '==') return { ...own, ...as(marginPct, '1', `(${difference})/${size}`, parts) };
  const tolerance = tolPct / 100;
  return {
    ...own,
    ...as(marginPct, '1', `tolerance - abs(${difference})/${size}`, [
      { name: 'tolerance', unit: '1', value: tolerance },
      ...parts,
    ]),
  };
}

/** An expression as a part of the equation of a margin, and how its own number was calculated. The part has
 *  the name `as` where the expression is more than one name. */
function sideOf(
  pass: Pass,
  path: string,
  expr: string,
  value: number,
  as: 'value' | 'limit',
): { readonly part: CalculatedPart; readonly value?: CalculatedValue } {
  const { tree } = pass.of.circuit;
  const names = tree.meanings(expr, path);
  const [first] = names;
  if (first && expr.trim() === first[0] && !isMadeName(first[0]) && first[1].kind !== 'value') {
    const id = idOf(first[1]);
    const how = howOf(pass, id);
    const part = { ...partOf(pass, id), value };
    return { part, ...(how ? { value: { ...part, ...how } } : {}) };
  }
  const unit = unitAt(tree, expr, path);
  const part = { name: as, ...(unit === undefined ? {} : { unit }), value };
  if (!names.size || (first && expr.trim() === first[0])) return { part };
  const how = asWritten(pass, path, expr);
  return {
    part: { ...part, expr: how.equation },
    value: { ...part, kind: 'expression', ...how },
  };
}

/** The headroom of the transistor at `path`, V_DS less V_DSAT. The V_DS of a p-channel transistor is
 *  negative where its table has it so, and then its size counts. */
function headroomOf(pass: Pass, path: string) {
  const parts = ['vds', 'vdsat'].map((q) => partOf(pass, `d:${path}${q}`));
  const [vds, vdsat] = parts;
  const size = (vds.value ?? 0) < 0 ? `abs(${vds.name})` : vds.name;
  return { size, equation: `${size} - ${vdsat.name}`, parts };
}

function leastHeadroom(pass: Pass, path: string, volts: number): ReturnType<typeof sideOf> {
  const part = { name: `${path}headroom`, unit: 'V', value: volts };
  const { equation, parts } = headroomOf(pass, path);
  return { part, value: { ...part, kind: 'margin', equation, parts } };
}

// The parts of an equation ---------------------------------------------------------------------------

/** A quantity of the circuit as a part of an equation, by its unknown. */
export function partOf(pass: Pass, id: string): CalculatedPart {
  const { kind, path, name } = partsOf(id);
  // Only a quantity that something reads has a place in the calculation.
  const value =
    kind === 'device'
      ? valuesAt(pass, path)[name]
      : pass.values[pass.of.order.cell.get(id) as number];
  return {
    name: nameInFile(id),
    ...unitOf(pass, id),
    ...(value === undefined ? {} : { value }),
  };
}

/** A number of a table that an expression reads as it is, such as the temperature. A constant is no part. */
function scalarOf(pass: Pass, path: string, name: string): CalculatedPart | undefined {
  const value = pass.of.circuit.levels.get(path)?.scalars[name];
  const unit = namespaceUnit(name) ?? CONSTANT_UNITS[name];
  return value === undefined
    ? undefined
    : { name: path + name, ...(unit === undefined ? {} : { unit }), value };
}

function unitOf(pass: Pass, id: string): { unit?: string } {
  const { kind, path, name } = partsOf(id);
  const unit =
    kind === 'device'
      ? namespaceUnit(name)
      : kind === 'param' || kind === 'equation'
        ? unitAt(pass.of.circuit.tree, name, path)
        : { node: 'V', capacitance: 'F', component: 'A' }[kind];
  return unit === undefined ? {} : { unit };
}

/** An expression of the calculation as a sheet file writes it, with its parts, and with its unit where each
 *  part states one. */
function equationOf(
  pass: Pass,
  reading: Reading,
): ReturnType<typeof written> & { readonly unit?: string } {
  const { ids } = indexOf(pass.of.order);
  const parts = new Map<string, CalculatedPart>();
  for (const [name, cell] of reading.cells) parts.set(name, partOf(pass, ids[cell]));
  for (const [name, at] of reading.scalars) {
    const part = scalarOf(pass, at.level, at.name);
    if (part) parts.set(name, part);
  }
  const { unit } = readUnit(parse(reading.src), (name) => {
    const part = parts.get(name);
    return part && statedUnit(name, part.unit);
  });
  return {
    ...written(reading.src, parts),
    ...(unit && !unit.unstated.length ? { unit: unitSpelling(unit) } : {}),
  };
}

/** An expression with the name of its part in place of each name that has one. */
const written = (
  src: string,
  parts: ReadonlyMap<string, CalculatedPart>,
): { readonly equation: string; readonly parts: readonly CalculatedPart[] } => ({
  equation: renamed(src, (name) => parts.get(name)?.name),
  parts: distinct([...parts.values()]),
});

/** The voltage or the capacitance of a node, or a name that is no function and no exponent of a number. */
const NAME = /(?<![\w.])(?:[VC]\(\s*\w+\s*\)|[A-Za-z_]\w*(?!\w|\s*\())/g;

const renamed = (src: string, to: (name: string) => string | undefined): string =>
  src.replace(NAME, (text) => to(text.replace(/\s/g, '')) ?? text);

const distinct = (parts: readonly CalculatedPart[]): CalculatedPart[] => [
  ...new Map(parts.map((p) => [p.name, p])).values(),
];

/** The unknown at each place of an order. */
export const idsOf = (order: Order): readonly string[] => indexOf(order).ids;

/** The unknown at each place of an order, and what the line of each transistor states, by its level. */
interface Index {
  readonly ids: readonly string[];
  readonly states: ReadonlyMap<string, ReadonlyMap<string, number>>;
}
const INDEXES = new WeakMap<Order, Index>();

function indexOf(order: Order): Index {
  let index = INDEXES.get(order);
  if (!index) {
    const isTransistor = (s: Step) => s.kind === 'transistor';
    const states = order.steps.filter(isTransistor).map((s) => [s.level, s.states] as const);
    INDEXES.set(order, (index = { ids: [...order.cell.keys()], states: new Map(states) }));
  }
  return index;
}
