// The parts of an earlier sheet, and the lines that a sheet file would have for them. An earlier sheet
// has each transistor either as its own `givens`, or as a block with a small sheet of one transistor,
// whose values only carry what the sheet around it sets. The converter asks the calculation about the
// circuit and the statements of an earlier sheet, and the calculation reads the lines of a file. Pure;
// zero DOM.

import { namesOf } from '../../../expr';
import { PER_WIDTH_KEYS } from '../../../namespace';
import type { LinedBlock, LinedSheet, Statement, TransistorLine } from '../../lines';
import { isDrainOnSource } from '../../lines';
import { ENDS } from '../../relations';
import {
  type SheetVar,
  DEVICE_NAMES,
  META_PUBLISHED,
  SIZING_QUANTITIES,
  isConstantName,
  joinProvide,
  parses,
  sizedFrom,
  type DeviceNodes,
  type SheetCheck,
} from '../../types';
import { withNames, withSizes } from '../names';
import { freeName } from '../typed';
import {
  GIVEN_EXPRESSIONS,
  OLD_VERSION,
  finds,
  formatOf,
  holds,
  isDiode,
  isGivenExpression,
  isSign,
  placesOf,
  solvedRelation,
  type OldBlock,
  type OldGivens,
  type OldSheet,
  type OldValue,
} from './oldsheet';

/** A transistor of an earlier sheet. */
export interface OldTransistor extends Pick<OldBlock, 'device' | 'simplifications'> {
  /** The name of its block. The sheet's own transistor gets one from the converter. */
  readonly name: string;
  /** The place of its block in the list. The sheet's own transistor has none. */
  readonly at?: number;
  readonly type?: 'n' | 'p';
  readonly region?: OldGivens['region'];
  /** Whether it is connected as a diode, as stated or by its nodes. */
  readonly diode?: boolean;
  /** Each quantity that it states, with its expression in the names of the sheet. */
  readonly states: Readonly<Record<string, string>>;
  /** Its nodes, in each place that it has. */
  readonly places: readonly DeviceNodes[];
  /** Its small sheet. */
  readonly small?: OldBlock & { doc: OldSheet };
}

/** A block that has more than one transistor. */
export interface OldPart extends OldBlock {
  readonly at: number;
}

export interface OldParts {
  readonly transistors: readonly OldTransistor[];
  readonly blocks: readonly OldPart[];
}

// ---------------------------------------------------------------------------------------------
// The transistors
// ---------------------------------------------------------------------------------------------

/** What the small sheet of a transistor can have. Any other key says something that a line can't. */
const SMALL_KEYS: ReadonlySet<string> = new Set<keyof OldSheet>([
  ...(['title', 'description', 'polarity', 'formatVersion', 'params'] as const),
  ...(['givens', 'equations', 'checks', 'provides'] as const),
]);

/** Whether a requirement says that a gm/ID is below the most that the table reaches. No transistor above
 *  that is sized, so it can only repeat that. */
const isCeiling = ({ lhs, op, rhs }: SheetCheck, givens: OldGivens): boolean =>
  op === '<=' && rhs === 'ceiling' && (lhs === 'gm_id' || lhs === givens.gm_id);

/** Whether a value is only a number. */
const isPlain = (p: OldValue): boolean =>
  !solvedRelation(p) &&
  !holds(p) &&
  !finds(p) &&
  [p.designConstraint, p.range, p.found, p.convention].every((x) => x === undefined);

/** Whether a name is that of a constant everywhere in `sheet`. */
const isConstant = (name: string, sheet: OldSheet): boolean =>
  isConstantName(name) &&
  !DEVICE_NAMES.has(name) &&
  ![...sheet.params, ...sheet.equations].some((x) => x.name === name);

/**
 * Whether the sheet of a block is one transistor and nothing else. A sheet that calculates, requires,
 * searches or connects something stays a block. So does one that states a quantity with a name of its own
 * table, because that name means something else in the sheet around it.
 */
function isOneTransistor(parent: OldSheet, block: OldBlock): block is OldBlock & { doc: OldSheet } {
  const { doc, params: passed = {} } = block;
  const givens = doc?.givens;
  if (!givens || block.ports || !block.name.trim()) return false;
  if (Object.keys(doc).some((key) => !SMALL_KEYS.has(key)) || doc.equations.length) return false;
  if (!doc.checks.every((c) => isCeiling(c, givens)) || !doc.params.every(isPlain)) return false;
  const values = new Set(doc.params.map((p) => p.name));
  if (values.size !== doc.params.length) return false;
  if (!Object.keys(passed).every((name) => values.has(name))) return false;
  const stated = Object.keys(givens).filter(
    (k) => SIZING_QUANTITIES.includes(k) && givens[k] !== undefined,
  );
  if (stated.length !== 2 || sizedFrom(stated).length !== 2) return false;
  return Object.entries(givens).every(([key, said]) => {
    if (!isGivenExpression(key)) return true;
    if (typeof said !== 'string' || !parses(said)) return false;
    return (
      (key === 'L' || GIVEN_EXPRESSIONS.has(key)) &&
      namesOf(said).every((name) => values.has(name) || isConstant(name, parent))
    );
  });
}

/** An expression of the small sheet of a transistor in the names of the sheet around it. */
function outside(said: string, { doc, params = {} }: OldBlock & { doc: OldSheet }): string {
  const value = new Map(
    doc.params.map((p) => [
      p.name,
      Object.hasOwn(params, p.name) ? params[p.name] : String(p.value),
    ]),
  );
  return value.get(said.trim()) ?? withNames(said, (name) => value.get(name) ?? name);
}

function transistorIn(
  { givens, polarity }: OldSheet & { givens: OldGivens },
  places: readonly DeviceNodes[],
  text: (said: string) => string,
): Omit<OldTransistor, 'name'> {
  const { region, diode = places.length && places.every(isDiode) ? true : undefined } = givens;
  return {
    ...(polarity ? { type: polarity } : {}),
    ...(region !== undefined ? { region } : {}),
    ...(diode !== undefined ? { diode } : {}),
    states: Object.fromEntries(
      Object.entries(givens).flatMap(([key, said]) =>
        isGivenExpression(key) && typeof said === 'string' ? [[key, text(said)]] : [],
      ),
    ),
    places,
  };
}

/** The transistors and the blocks of a sheet. Its own transistor comes last, and gets the name `own`. A
 *  sheet without a netlist doesn't say on which nodes a transistor is. */
export function partsOf(sheet: OldSheet, own = ''): OldParts {
  const transistors: OldTransistor[] = [];
  const blocks: OldPart[] = [];
  const isWired = formatOf(sheet) === OLD_VERSION;
  const placesIn = (nodes: OldSheet['nodes']): DeviceNodes[] => (isWired ? placesOf(nodes) : []);
  for (const [at, block] of (sheet.blocks ?? []).entries()) {
    if (!isOneTransistor(sheet, block)) {
      blocks.push({ ...block, at });
      continue;
    }
    const { name, doc, device, simplifications, nodes } = block;
    const small = doc as OldSheet & { givens: OldGivens };
    transistors.push({
      name,
      at,
      ...transistorIn(small, placesIn(nodes), (said) => outside(said, block)),
      ...(device !== undefined ? { device } : {}),
      ...(simplifications ? { simplifications } : {}),
      small: block,
    });
  }
  const { givens, nodes } = sheet;
  if (givens)
    transistors.push({
      name: own,
      ...transistorIn({ ...sheet, givens }, placesIn(nodes), (said) => said),
    });
  return { transistors, blocks };
}

// ---------------------------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------------------------

export interface OldLines {
  readonly lines: LinedSheet;
  /** What the sheet sets for each value in the small sheet of a transistor, by the name that it reads the
   *  value by, such as `M1__V_ds`. A transistor of a file has no values of its own. */
  readonly inside: ReadonlyMap<string, string>;
  /** The value that the old sheet searches for with each of the requirements, by the left side of it. */
  readonly searched: ReadonlyMap<string, string>;
}

/** Whether a quantity of a sized transistor can change with the conditions. Its length and its width stay. */
export const isBias = (quantity: string): boolean =>
  DEVICE_NAMES.has(quantity) && !['L', 'W'].includes(withSizes(quantity));

/**
 * Whether a sheet with a transistor of its own means a quantity of that transistor by `name`. A value or an
 * equation of the sheet comes first, except in two cases. After the sizing, a value with the name of a
 * quantity is what the transistor has, unless the transistor states that quantity with the value. And
 * the expression of an equation (`equation` is its name) reads the quantity of the same name.
 */
export function isOwnQuantity(
  { params, equations }: OldSheet,
  { transistors }: OldParts,
  name: string,
  { isSized = true, equation }: { isSized?: boolean; equation?: string } = {},
): boolean {
  const own = transistors.find(({ at }) => at === undefined);
  if (!own || !DEVICE_NAMES.has(name)) return false;
  const isScalar = META_PUBLISHED.has(name);
  if (params.some((p) => p.name === name))
    return isSized && !isScalar && own.states[name]?.trim() !== name;
  if (name !== equation && equations.some((e) => e.name === name)) return false;
  return !isScalar || (isSized && PER_WIDTH_KEYS.has(name));
}

/** The values in the small sheets of the transistors (OldLines.inside). A bias quantity is not one of
 *  them, because the transistor of a file has it. */
function valuesInside(transistors: readonly OldTransistor[]): Map<string, string> {
  const all = new Map<string, string>();
  for (const { name, small } of transistors) {
    const { params = {}, doc } = small ?? {};
    for (const p of doc?.params ?? []) {
      // A size that the transistor states in another way is a quantity of it.
      const isSize = DEVICE_NAMES.has(p.name) && String(doc?.givens?.[p.name]).trim() !== p.name;
      if (!isBias(p.name) && !isSize)
        all.set(
          joinProvide(name, p.name),
          Object.hasOwn(params, p.name) ? params[p.name] : String(p.value),
        );
    }
  }
  /** The value without a name of another small sheet, or undefined for one that reads itself. */
  const said = (name: string, by: readonly string[] = []): string | undefined => {
    if (by.includes(name)) return undefined;
    let isWhole = true;
    const expr = withNames(all.get(name)!, (read) => {
      if (!all.has(read)) return read;
      const other = said(read, [...by, name]);
      isWhole &&= other !== undefined;
      return other ?? read;
    });
    return isWhole ? expr : undefined;
  };
  return new Map(
    [...all.keys()].flatMap((name): [string, string][] => {
      const expr = said(name);
      return expr === undefined ? [] : [[name, expr]];
    }),
  );
}

/** `required` with one statement more. A second one on the same expression stands under it in brackets,
 *  which this returns. */
export function addRequired<T>(required: Map<string, T>, left: string, right: T): string {
  let key = left;
  while (required.has(key)) key = `(${key})`;
  required.set(key, right);
  return key;
}

/** The lines of an old sheet as a file says them: a value that it searches for is one to find, and its
 *  relation is a requirement. Each place of a transistor has a line. `sheets` gives the lines of the sheet
 *  of a block. */
export function asFileLines(
  sheet: OldSheet,
  parts: OldParts,
  sheets: (block: OldPart) => LinedSheet | undefined,
): OldLines {
  const inside = valuesInside(parts.transistors);
  // The table gives the sign of a voltage in a file, and the sheet types the size.
  const signs = new Set(sheet.params.flatMap((p) => (isSign(sheet, p) ? [p.name] : [])));
  const own = parts.transistors.find(({ at }) => at === undefined)?.name;
  const read = (expr: string, how: { isSized?: boolean; equation?: string } = {}): string =>
    withNames(expr, (name) => {
      if (signs.has(name)) return '1';
      if (isOwnQuantity(sheet, parts, name, how)) return joinProvide(own!, name);
      return inside.get(name) ?? name;
    });
  const required = new Map<string, string>();
  const searched = new Map<string, string>();
  const params = sheet.params.map((p): SheetVar => {
    const { name, value, unit, role } = p;
    const line = { name, value, unit, role };
    const said = solvedRelation(p);
    if (!said) return line;
    searched.set(addRequired(required, read(said.lhs), read(said.rhs)), p.name);
    // A value to find is a choice in a file.
    return { ...line, role: 'choice', open: 'find' };
  });
  const taken = new Set(
    [
      ...[...sheet.params, ...sheet.equations],
      ...[...parts.transistors, ...parts.blocks, ...(sheet.elements ?? [])],
    ].map((x) => x.name),
  );
  const isWired = formatOf(sheet) === OLD_VERSION;
  const { levels = {}, elements, ports, feedback } = sheet;
  const lines: LinedSheet = {
    title: sheet.title,
    params,
    equations: sheet.equations.map(({ name, expr, unit }) => ({
      ...{ name, unit },
      expr: read(expr, { equation: name }),
    })),
    checks: [],
    transistors: parts.transistors
      .flatMap((t) => linesOf(t, taken, (said) => read(said, { isSized: false })))
      .map((line, at) => ({ ...line, at })),
    blocks: parts.blocks.map((block): LinedBlock => {
      const { doc: _, nodes: __, ...rest } = block;
      return { ...rest, doc: sheets(block) };
    }),
    ...(sheet.nodes === 'none' || !isWired ? { nodes: 'none' } : {}),
    ...(isWired
      ? {
          levels: Object.fromEntries(Object.entries(levels).map(([node, v]) => [node, read(v)])),
          // A part without two nodes has no place in the circuit. The report of the file names it.
          elements: elements
            ?.filter((e) => Array.isArray(e.between) && e.between.length === 2)
            .map((e) => ({ ...e, value: typeof e.value === 'string' ? read(e.value) : e.value })),
          ports,
          feedback,
        }
      : {}),
    ...(required.size ? { required: Object.fromEntries(required) } : {}),
  };
  return { lines, inside, searched };
}

/** A line for each place of a transistor. The second ones have its sizes. */
function linesOf(
  { small: _, type, places, states: said, ...rest }: OldTransistor,
  taken: Set<string>,
  read: (expr: string) => string,
): Omit<TransistorLine, 'at'>[] {
  const { name } = rest;
  const state = (expr: string): Statement => ({ expr });
  const states = Object.fromEntries(Object.entries(said).map(([q, x]) => [q, state(read(x))]));
  /** What a second place has of the first one. */
  const same = (q: string): [string, Statement] => [q, state(joinProvide(name, q))];
  // The old sheet has one operating point for every place.
  const voltages = Object.entries(states).filter(([q]) => q in ENDS);
  const statesAgain = Object.fromEntries([same('vgs'), ...voltages, same('L'), same('W')]);
  const first: Omit<TransistorLine, 'at'> = {
    ...rest,
    ...(type ? { polarity: type } : {}),
    states,
  };
  const [on, ...others] = places;
  if (!on) return [first];
  const isCapacitor = rest.region === 'none' && !!states.W && !!states.vgs;
  if (isCapacitor && places.every(isDrainOnSource)) Object.assign(first, { capacitor: true });
  return [
    { ...first, nodes: on },
    ...others.map((nodes): Omit<TransistorLine, 'at'> => {
      const again = freeName(name, taken);
      taken.add(again);
      return { ...first, name: again, placed: name, states: statesAgain, nodes };
    }),
  ];
}
