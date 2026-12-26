// A sheet as the engine calculates from it. A file writes each transistor of a circuit either as the
// sheet's own `givens` or as a block that embeds a small sheet of one transistor, whose values only
// carry what the parent sets. Here each of these is one line of the sheet that holds it: the nodes
// the transistor sits on, and what the designer states about it, in the names of that sheet.
//
// linesOf converts a document, and everything that calculates or checks reads the lines. A line keeps
// the values of its small sheet under their own names (`entries`), because the results and the
// messages name them.
//
// Pure: no conversion changes its document. Zero DOM.

import { fingerWidthOf } from '../finger';
import type { DeviceTable } from '../types';
import { namesOf } from '../expr';
import { BINDABLE, bindProblem } from '../device';
import { FINGERS, PER_WIDTH_KEYS } from '../namespace';
import {
  DEVICE_NAMES,
  FORMAT_VERSION,
  GIVENS_KEYS,
  META_PUBLISHED,
  PATH_SEP,
  constrained,
  givenIsExpression,
  holds,
  isConstantName,
  isObject,
  joinProvide,
  parses,
  regionRequirement,
  sameStructure,
  splitProvide,
  structureOrigin,
  torn,
  type DeviceNodes,
  type SheetBlock,
  type SheetCheck,
  type SheetDoc,
  type SheetEquation,
  type SheetGivens,
  type SheetVar,
} from './types';
import type { RelationField } from './states';

// ---------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------

/** What the designer states about one quantity of a transistor. */
export interface Statement {
  /** The key of the file that says it, where that is another quantity: a width that the file gives as a
   *  number of fingers, `nf`. */
  readonly key?: string;
  /** The expression, in the names of the sheet that holds the line. */
  readonly expr: string;
  /** The same expression as the file writes it, in the names of the line's entries. For a sheet's
   *  own transistor the two are one text. */
  readonly written: string;
  /** The level whose names `written` reads, as a path prefix (`''`, `amp.`), where that is not the
   *  transistor's own: a drain voltage that a simplification declared above it types. */
  readonly at?: string;
}

/** The least V_DS - V_DSAT that a sheet asks of a transistor in saturation. */
export interface LeastHeadroom {
  readonly min: string;
  readonly kind: SheetCheck['kind'];
}
/** The id of the one of a sheet. An equation or a check can have the name `headroom`. */
export const LEAST_HEADROOM = 'least headroom';
const ofTransistor = (name: string): string => `${LEAST_HEADROOM} of ${name}`;
/** The transistor that a least headroom is for, by the id of the requirement. Empty for the one of a
 *  whole sheet, and undefined for any other requirement. */
export function leastHeadroomFor(id: string): string | undefined {
  if (id === LEAST_HEADROOM) return '';
  return id.startsWith(ofTransistor('')) ? id.slice(ofTransistor('').length) : undefined;
}
/** A least headroom as a reader sees it, by the blocks down to it and the transistor that it is for:
 *  `headroom of bias.M9`. */
export const headroomLabel = (names: readonly string[]): string =>
  names.length ? `headroom of ${names.join(PATH_SEP)}` : 'headroom';

/** One transistor of a sheet. */
export interface TransistorLine extends Pick<
  SheetBlock,
  'device' | 'channel' | 'params' | 'nodes' | 'simplifications'
> {
  /** The name of the block that writes it, or `''` for the sheet's own transistor. The sheet's own
   *  is placed by the sheet's `nodes`. */
  readonly name: string;
  /** Its index among the members of the sheet: its place in the order of evaluation, and its report's.
   *  Absent for the sheet's own transistor, which is evaluated after every block. */
  readonly at?: number;
  readonly polarity?: 'n' | 'p';
  readonly region?: SheetGivens['region'];
  /** In place of the one that the sheet states for all its transistors. */
  readonly headroom?: LeastHeadroom;
  /** The width of one finger, in place of the one that the sheet states for all its transistors: an
   *  expression, or the number [m] that it has (withFingers). It selects the table. */
  readonly Wf?: string | number;
  /** Whether the transistor is diode-connected, as stated or by its nodes. */
  readonly diode?: boolean;
  /** Whether the transistor is a capacitor (isCapacitor). */
  readonly capacitor?: true;
  /** The transistor whose width and length this one has, with a current of its own: the one that it is a
   *  second placement of or, in a second copy of a block, the one of the first. `states` then says only
   *  that. */
  readonly placed?: string;
  /** Each statement, by the quantity it is about: `L`, `id`, `gm_id`, `vds` and the others that
   *  `givens` may carry. */
  readonly states: Readonly<Record<string, Statement | undefined>>;
  /** The values of the small sheet the line comes from. `params` holds the expression the sheet
   *  sets for each. Empty for the sheet's own transistor. */
  readonly entries: readonly SheetVar[];
  /** The block of the file the line comes from. Absent for the sheet's own transistor. */
  readonly block?: SheetBlock & { doc: SheetDoc };
}

/** A block that stays a sheet of its own. */
export interface LinedBlock extends Omit<SheetBlock, 'doc'> {
  /** Its index in the file's `blocks` (see TransistorLine.at). */
  readonly at: number;
  readonly doc?: LinedSheet;
  /** The block that this one is a second copy of (LinedSheet.from). */
  readonly placed?: string;
}

/** A value of a sheet. One that is open, or that `expr` gives, has the number NaN. */
export interface LinedVar extends SheetVar {
  /** What gives a value that is no number. */
  readonly expr?: string;
  /** What a sheet file says in place of a value: nothing yet, or that the tool finds it. */
  readonly open?: 'empty' | 'find';
  /** In a sized design at another condition, the value that the design has. Its search starts there. */
  readonly inDesign?: number;
  /** Set for a number of a sized design, which its lines read by this name. No result shows the name. */
  readonly isNumber?: true;
}

/** A part of the circuit whose nodes are known, and its currents are not: one that no table and no law here
 *  describes, or one that the reader leaves out. */
export interface UnsupportedPart {
  readonly name: string;
  /** Each terminal and its node. */
  readonly nodes: Readonly<Record<string, string>>;
  readonly model?: string;
  /** What the part is, where the reader leaves it out because its entry has a mistake. */
  readonly leftOut?: 'transistor' | 'capacitor' | 'component' | 'block';
  /** Whether such an entry has no name of its own, so that `name` says where it stands in the file. */
  readonly unnamed?: true;
  /** Whether such an entry does not name each of its nodes, so that the part can be on any node of the
   *  sheet. */
  readonly anywhere?: true;
}

/** The part of that name that is not supported or left out, or undefined. */
export const unsupportedPart = (
  sheet: LinedSheet,
  name: string | undefined,
): UnsupportedPart | undefined => sheet.unsupported?.find((p) => p.name === name);

/** The entry of a part that is left out for a mistake. Its name is empty where it has none of its own. */
export interface PartEntry extends LineEntry {
  readonly list: 'transistors' | 'elements' | 'blocks';
}

/** A name of a sheet, such as a node or a value, with the path of the sheet: `''` for the top one, `bias.`
 *  for that of the block `bias`. */
export interface NamePlace {
  readonly sheet: string;
  readonly name: string;
}

/** A quantity of the circuit that a statement gives a typed value, with what reads the value (typedReads). */
export interface TypedRead {
  /** The sheet of the statement, as a path, and the quantity as that sheet writes it. */
  readonly sheet: string;
  readonly left: string;
  readonly typed: NamePlace;
  readonly unit?: string;
  readonly by: readonly NamePlace[];
}

/** What a sized design keeps apart from its sizes (sizedDesign). */
export interface SizedFrom {
  /** The gates that stay at their voltage of the design point, with that voltage. */
  readonly gates: readonly (NamePlace & { readonly value: number })[];
  /** Each required voltage that holds only at an end of its own operating range, which `param` has. The
   *  gate moves there. */
  readonly atEnds: readonly {
    readonly param: string;
    /** The sheet that requires it, as a path, and the two sides. */
    readonly sheet: string;
    readonly left: string;
    readonly right: string;
    readonly gate: NamePlace;
  }[];
  readonly typedReads: readonly TypedRead[];
  readonly kept: readonly KeptNumber[];
}

/** A stated size, current or component that keeps its number of the design point, although it follows from
 *  values that move over their operating range. */
export interface KeptNumber extends NamePlace {
  readonly value: number;
  readonly unit: string;
  /** Those values, with their numbers at the design point. */
  readonly by: readonly { readonly name: string; readonly value: number }[];
}

/** Something that a sheet file states and that its lines don't hold, or not as the file states it, with a
 *  message that says so. */
export interface LeftOut {
  /** The name of the entry. */
  readonly location: string;
  readonly message: string;
  /** Set for a value or an equation whose name is not allowed. An expression can still mean it. */
  readonly isValue?: true;
}

/** The entry of `levels` for a node whose voltage is left empty, where no part is on that node and no
 *  expression reads it. */
export const EMPTY_VOLTAGE = 'null';

/** A sheet with each of its transistors as a line. */
export interface LinedSheet extends Omit<SheetDoc, 'givens' | 'blocks' | 'params'> {
  /** The sheet is from a sheet file. Its wiring says what is searched for, and no value does. */
  readonly fromFile?: true;
  params: LinedVar[];
  readonly transistors: readonly TransistorLine[];
  readonly blocks: readonly LinedBlock[];
  /** The nodes that are fed from outside, at a voltage that the tool finds. */
  readonly toFind?: readonly string[];
  /** What the design must reach exactly: the two sides of each entry are equal. */
  readonly required?: Readonly<Record<string, string>>;
  readonly unsupported?: readonly UnsupportedPart[];
  /** The nodes with a voltage of their own that an expression of the file reads, such as `V(ref)*2`. The
   *  lines have that voltage in place of its name. */
  readonly voltagesRead?: readonly string[];
  /** The components that stand outside the circuit, by their names. */
  readonly testbench?: readonly string[];
  /** For the top sheet of a file, what the lines leave out of the whole file: each mistake in it, and then
   *  what the tool does not calculate with yet. The lines are then not the design of the file. */
  readonly leftOut?: readonly LeftOut[];
  /** For every transistor in the sheet and in its blocks (coveredBy). */
  readonly headroom?: LeastHeadroom;
  /** The width of one finger of every transistor in the sheet and in its blocks that has none of its
   *  own (see TransistorLine.Wf). */
  readonly Wf?: string | number;
  /** For a second copy of a block, the path of the first one. What the sheet states is read there: its
   *  values, those of its components and the voltages that it imposes. */
  readonly from?: string;
  /** On a sheet from a file whose transistors have the sizes of a design point. */
  readonly sized?: SizedFrom;
}

/** A least headroom as the requirement that it is, of the sheet that states it. */
export interface HeadroomRequirement extends LeastHeadroom {
  readonly id: string;
  /** The transistor that it is for. Absent for the one of the whole sheet. */
  readonly of?: TransistorLine;
}

/** Whether a sheet or a transistor reads a name as a scalar of its table (sheetScalars). The width of a
 *  table is that of the transistor that was simulated for it. Each transistor of a sheet file has a width of
 *  its own, `M1.W`, so the file does not read the width of a table. */
export const readsScalar = (at: LinedSheet | TransistorLine, name: string): boolean =>
  META_PUBLISHED.has(name) && (isLine(at) || !at.fromFile || !PER_WIDTH_KEYS.has(name));

/** The key of a finger width in a sheet file, and the name that an expression reads it by. */
export const FINGER = 'Wf';

/** The finger width [m] of a transistor on its table: what its line has, in a sheet with its finger widths
 *  as numbers (withFingers), and else that of the table. */
export const fingerOn = (
  { Wf }: Pick<TransistorLine, 'Wf'>,
  table: DeviceTable | undefined,
): number | undefined => (typeof Wf === 'number' ? Wf : table && fingerWidthOf(table));

/** Whether a name is that of a number which a transistor has before it is sized: a scalar of its table, or
 *  the finger width, which selects the table. */
export const isBeforeSizing = (name: string): boolean =>
  META_PUBLISHED.has(name) || name === FINGER;

/** An entry of a sheet as the lines name it, or a key of one. */
export interface LineEntry {
  /** The sheet that it is in, as a path: `''` for the top one, `bias.` for that of the block `bias`. */
  readonly sheet: string;
  readonly list:
    | 'params'
    | 'transistors'
    | 'elements'
    | 'blocks'
    | 'equations'
    | 'checks'
    | 'imposed'
    | 'required'
    | 'headroom'
    | typeof FINGER;
  /** The name of the entry, the `id` of a check, or the left side of a `required` entry. Empty for the
   *  `headroom` and the finger width of the sheet, which have no name. */
  readonly name: string;
  /** The key of the entry. For a transistor, the quantity, and for a block, the value that it
   *  sets. */
  readonly key?: string;
}

/** Whether two places are the same entry, or the same key of it. */
export const isSameEntry = (a: LineEntry, b: LineEntry): boolean =>
  a.sheet === b.sheet && a.list === b.list && a.name === b.name && a.key === b.key;

/** A member of a sheet: one of its named transistors, or one of its blocks. */
export type Member = TransistorLine | LinedBlock;

export const isLine = (x: LinedSheet | Member): x is TransistorLine => 'states' in x;

/** The transistor of a sheet's own `givens`. */
export const ownLine = (sheet: LinedSheet): TransistorLine | undefined =>
  sheet.transistors.find((t) => t.name === '');

const MEMBERS = new WeakMap<LinedSheet, readonly Member[]>();

/** The named transistors and the blocks of a sheet in the file's order. The report of each is at the
 *  same index. */
export function membersOf(sheet: LinedSheet): readonly Member[] {
  let members = MEMBERS.get(sheet);
  if (!members) {
    const named = sheet.transistors.filter((t) => t.name !== '');
    members = [...named, ...sheet.blocks].sort((a, b) => (a.at as number) - (b.at as number));
    MEMBERS.set(sheet, members);
  }
  return members;
}

const BY_NAME = new Intl.Collator('en', { numeric: true });

/** A list in the order of the names in it, with M2 before M10. */
const byName = <T>(list: readonly T[], nameOf: (x: T) => string): T[] =>
  [...list].sort((a, b) => BY_NAME.compare(nameOf(a), nameOf(b)));

const byKey = <T>(map: Readonly<Record<string, T>> | undefined): Record<string, T> | undefined =>
  isObject(map) ? Object.fromEntries(byName(Object.entries(map), ([key]) => key)) : map;

/** The sheet with every list and every map in the order of the names, and the sheets of its blocks too.
 *  What reads it gives the same result for every order of the entries in the file. */
export function inNameOrder(sheet: LinedSheet): LinedSheet {
  const { ports, toFind, elements, unsupported } = sheet;
  const transistors = byName(sheet.transistors, (t) => t.name).map((t, at) => {
    const [first, ...seconds] = Array.isArray(t.nodes) ? (t.nodes as readonly DeviceNodes[]) : [];
    const nodes = seconds.length
      ? [first, ...byName(seconds, (on) => JSON.stringify(on))]
      : t.nodes;
    return { ...t, nodes, ...(t.at === undefined ? {} : { at }) } as TransistorLine;
  });
  const blocks = byName(sheet.blocks, (b) => b.name).map((b, i) => ({
    ...b,
    at: transistors.length + i,
    ports: byKey(b.ports),
    ...(b.doc ? { doc: inNameOrder(b.doc) } : {}),
  }));
  return {
    ...sheet,
    params: byName(sheet.params, (p) => p.name),
    equations: byName(sheet.equations, (e) => e.name),
    transistors,
    blocks,
    ports: ports && byName(ports, String),
    elements: elements && byName(elements, (e) => e.name),
    unsupported: unsupported && byName(unsupported, (part) => part.name),
    levels: byKey(sheet.levels),
    toFind: toFind && byName(toFind, String),
    required: byKey(sheet.required),
    feedback: byKey(sheet.feedback),
  };
}

/** The sheet with each member replaced by what `to` gives for it, asked in the file's order: the same
 *  sheet where nothing changes. A transistor gives a transistor, and a block gives a block. */
export function mapMembers(
  sheet: LinedSheet,
  to: (member: Member, index: number) => Member,
): LinedSheet {
  let changed = false;
  const next = new Map<Member, Member>();
  membersOf(sheet).forEach((member, i) => {
    const out = to(member, i);
    if (out === member) return;
    changed = true;
    next.set(member, out);
  });
  if (!changed) return sheet;
  return {
    ...sheet,
    transistors: sheet.transistors.map((t) => (next.get(t) as TransistorLine | undefined) ?? t),
    blocks: sheet.blocks.map((b) => (next.get(b) as LinedBlock | undefined) ?? b),
  };
}

/** A place where names are read: a sheet, or a transistor line, whose entries are read by name. */
export interface Place {
  readonly title: string;
  readonly params: readonly LinedVar[];
  readonly equations: readonly SheetEquation[];
  readonly checks: readonly SheetCheck[];
  readonly provides: readonly string[];
  readonly formatVersion?: number;
  /** The transistor whose quantities are read here by their own names (`gm`, `vgs`). */
  readonly line?: TransistorLine;
  readonly members: readonly Member[];
}

/** What a transistor gives that has a line of its own. `L` and `W` are its length and its width, and `l`
 *  and `w` are the names of the table for them. */
export const TRANSISTOR_NAMES: ReadonlySet<string> = new Set([
  'L',
  FINGER,
  FINGERS,
  ...[...DEVICE_NAMES].filter((name) => name !== 'l' && name !== 'w'),
]);

/** Whether a transistor has a quantity of that name. A sheet of one transistor names its length itself, so
 *  its line has the names of the table. */
export const isQuantity = (line: TransistorLine, name: string): boolean =>
  (inNamesOfSheet(line) ? TRANSISTOR_NAMES : DEVICE_NAMES).has(name);

const PLACES = new WeakMap<LinedSheet | TransistorLine, Place>();

export function placeOf(at: LinedSheet | TransistorLine): Place {
  let place = PLACES.get(at);
  if (!place) {
    place = isLine(at)
      ? {
          title: at.block?.doc.title ?? '',
          params: at.entries,
          equations: [],
          checks: [],
          // A line that comes from no sheet of its own gives everything that a transistor has.
          provides: at.block ? (at.block.doc.provides ?? []) : [...TRANSISTOR_NAMES],
          line: at,
          members: [],
        }
      : {
          title: at.title,
          params: at.params,
          equations: at.equations,
          checks: at.checks,
          provides: at.provides ?? [],
          ...(at.formatVersion !== undefined ? { formatVersion: at.formatVersion } : {}),
          line: ownLine(at),
          members: membersOf(at),
        };
    PLACES.set(at, place);
  }
  return place;
}

/** What is below a member: the line itself, or the block's sheet where it has one. */
export const belowOf = (member: Member): LinedSheet | TransistorLine | undefined =>
  isLine(member) ? member : member.doc;

/** The least headrooms that a sheet states: the one of the whole sheet, then those of its transistors. */
export const leastHeadroomsOf = (at: LinedSheet | TransistorLine): HeadroomRequirement[] =>
  isLine(at)
    ? []
    : [
        ...(at.headroom ? [{ ...at.headroom, id: LEAST_HEADROOM }] : []),
        ...at.transistors.flatMap((of) =>
          of.headroom ? [{ ...of.headroom, id: ofTransistor(of.name), of }] : [],
        ),
      ];

/** A transistor by its path from the sheet that is asked: `bias.M3`, and empty for the sheet's own
 *  transistor. A block whose sheet is not there has no `line`, because its transistors are not known. */
export interface TransistorAt {
  readonly device: string;
  readonly line?: TransistorLine;
}

/** The transistors of a sheet and of its blocks, by path from the sheet that `path` starts at (`''`,
 *  `amp.`). */
export function transistorsIn(sheet: LinedSheet, path = ''): TransistorAt[] {
  const own = ownLine(sheet);
  return [
    ...(own ? [{ device: path.slice(0, -PATH_SEP.length), line: own }] : []),
    ...membersOf(sheet).flatMap((m): TransistorAt[] => {
      const device = path + m.name;
      if (isLine(m)) return [{ device, line: m }];
      return m.doc ? transistorsIn(m.doc, device + PATH_SEP) : [{ device }];
    }),
  ];
}

/** Those of them that must be in saturation. */
export const inSaturation = (sheet: LinedSheet, path = ''): TransistorAt[] =>
  transistorsIn(sheet, path).filter(
    ({ line }) => !line || regionRequirement(line)?.region === 'saturation',
  );

/**
 * The transistors that a least headroom of `sheet` covers. The one of a transistor covers that
 * transistor. The one of the whole sheet covers each other transistor of the sheet, and every
 * transistor of its blocks, also one with a least headroom of its own there: a block can ask for more
 * than the sheet that holds it, and never for less. `path` is that of the sheet, as for inSaturation.
 */
export function coveredBy(
  sheet: LinedSheet,
  { of }: HeadroomRequirement,
  path = '',
): TransistorAt[] {
  const own = new Set(sheet.transistors.filter((t) => t.headroom));
  return inSaturation(sheet, path).filter(({ line }) =>
    of ? line === of : line === undefined || !own.has(line),
  );
}

/** A least headroom of a sheet or of a block in it, as the result of the whole sheet has it. */
export interface PlacedHeadroom extends HeadroomRequirement {
  /** The blocks down to the sheet that states it. Its limit is in the names of that sheet. */
  readonly path: readonly string[];
  /** Its key in the tree of check results (treeCheckResults). */
  readonly key: string;
  /** The transistors that it covers, by block path. */
  readonly devices: readonly string[];
}

/** The least headrooms of a sheet and of its blocks. */
export function leastHeadroomsIn(
  sheet: LinedSheet,
  path: readonly string[] = [],
): PlacedHeadroom[] {
  const prefix = path.map((name) => name + PATH_SEP).join('');
  return [
    ...leastHeadroomsOf(sheet).map((h) => ({
      ...h,
      path,
      key: prefix + h.id,
      devices: coveredBy(sheet, h, prefix).map(({ device }) => device),
    })),
    ...sheet.blocks.flatMap((b) => (b.doc ? leastHeadroomsIn(b.doc, [...path, b.name]) : [])),
  ];
}

/** Whether a line states its quantities in the names of the sheet that holds it. The line of a small
 *  sheet states them in the names of its entries. */
export const inNamesOfSheet = (line: TransistorLine): boolean =>
  line.name !== '' && line.block === undefined;

/** What a message calls a part of a sheet that has a sheet or a line of its own. */
export type PartWord = 'transistor' | 'block';
export const partWord = (part: Member): PartWord =>
  isLine(part) && inNamesOfSheet(part) ? 'transistor' : 'block';

/** Whether the circuit gives what the line of a transistor leaves out. */
export const isOpenLine = (line: TransistorLine): boolean =>
  inNamesOfSheet(line) && BINDABLE.filter((k) => line.states[k] !== undefined).length < 2;

/** The transistor of a member: the line, or the own transistor of the block's sheet. */
export const transistorOf = (member: Member): TransistorLine | undefined => {
  const at = belowOf(member);
  return at && placeOf(at).line;
};

/** The expression a sheet sets for the value `name` of one of its members (see blockOverride). */
export function passedTo(member: Member, name: string): string | undefined {
  const at = belowOf(member);
  if (!at || !member.params || !Object.hasOwn(member.params, name)) return undefined;
  const src: unknown = member.params[name];
  const p = placeOf(at).params.find((q) => q.name === name);
  return typeof src === 'string' && p && !solvedRelation(p) ? src : undefined;
}

/** A statement that a value is searched for: the two sides are equal at the value of the param `open`. */
export interface SolvedStatement {
  readonly lhs: string;
  readonly rhs: string;
  readonly open: string;
  /** How the sheet writes it. A `hold` is a design constraint in a corner check. */
  readonly field: RelationField;
}

/** The statement that solves `p`: the two sides of a design constraint, or the param and the value it
 *  names for a solveFor. */
export function solvedRelation(p: SheetVar): SolvedStatement | undefined {
  if (constrained(p)) {
    const { lhs, rhs, held } = p.designConstraint;
    return { lhs, rhs, open: p.name, field: held ? 'hold' : 'designConstraint' };
  }
  return torn(p) ? { lhs: p.name, rhs: p.solveFor, open: p.name, field: 'solveFor' } : undefined;
}

/**
 * `doc` without the typed value of the param `out`, and with the statement that `lhs` equals `rhs` in its
 * place; `open` is the param that is then searched for. Where a statement that finds another param is
 * `out` alone on one side, the other side gives `out`, so it becomes an equation and that param is open.
 * Else `out` itself is.
 */
export function replaceTyped(
  doc: LinedSheet,
  out: string,
  { lhs, rhs }: Pick<SolvedStatement, 'lhs' | 'rhs'>,
): { doc: LinedSheet; open: string } {
  const [gives] = doc.params.flatMap((p) => {
    const said = solvedRelation(p);
    if (said?.lhs.trim() === out) return [{ open: p.name, expr: said.rhs }];
    return said?.rhs.trim() === out ? [{ open: p.name, expr: said.lhs }] : [];
  });
  const open = gives?.open ?? out;
  const unit = doc.params.find((p) => p.name === out)?.unit;
  const params = doc.params.flatMap(({ solveFor, ...p }) => {
    if (p.name === open) return [{ ...p, designConstraint: { lhs, rhs } }];
    return p.name === out ? [] : [{ ...p, ...(solveFor !== undefined ? { solveFor } : {}) }];
  });
  const equations = gives
    ? [...doc.equations, { name: out, expr: gives.expr, ...(unit ? { unit } : {}) }]
    : doc.equations;
  return { doc: { ...doc, params, equations }, open };
}

/** What a solved param equals where its relation says so in one step: the other side, for each side of
 *  the relation that is the param alone. */
export function assignments(p: SheetVar): string[] {
  const { lhs, rhs } = solvedRelation(p) ?? { lhs: '', rhs: '' };
  return [...(lhs.trim() === p.name ? [rhs] : []), ...(rhs.trim() === p.name ? [lhs] : [])];
}

/** The names a member puts in the scope of its sheet (see providedNames). */
export function namesProvided(member: Member): string[] {
  const at = belowOf(member);
  return at ? placeOf(at).provides.map((k) => joinProvide(member.name, k)) : [];
}

// ---------------------------------------------------------------------------------------------
// The format and the nodes as a document writes them
// ---------------------------------------------------------------------------------------------

/** The format a document is written in: the earlier one (no version), 2, or one this engine does
 *  not read. */
export function formatOf(doc: { formatVersion?: unknown }): 'earlier' | 2 | 'unknown' {
  const v = doc.formatVersion;
  return v === undefined ? 'earlier' : v === FORMAT_VERSION ? 2 : 'unknown';
}

/** The bias-axis givens — the expressions a selector multiplies. */
export const AXIS_GIVENS = ['vgs', 'vds', 'vsb'] as const;

/** Whether `p`, a param of the sheet, is a declared axis-sign selector (format version 2 only). */
export const isSelector = (
  doc: Pick<SheetDoc, 'formatVersion'>,
  p: SheetVar | undefined,
): boolean => !!p && p.convention === 'axis-sign' && formatOf(doc) === 2;

/** The placements a `nodes` value carries — one, or a list — read without trusting its shape:
 *  undefined for `"none"`, for absence, and for anything that is not an object or a list of them.
 *  Members are whatever was written; validation is what names a malformed one. */
export function placementsOf(n: unknown): DeviceNodes[] | undefined {
  if (Array.isArray(n))
    return n.every(isObject) && n.length ? (n as unknown as DeviceNodes[]) : undefined;
  return isObject(n) ? [n as unknown as DeviceNodes] : undefined;
}

/** Whether one placement puts its gate on its drain wire. */
export const isDiodePlacement = (p: Record<string, unknown> | DeviceNodes): boolean =>
  typeof p.g === 'string' && p.g === p.d;

/** Whether `nodes` put every placement's gate on its drain wire — a diode connection stated by the
 *  wires themselves. False for a list that mixes the two, which validation refuses. */
export function wiredDiode(n: unknown): boolean {
  const ps = placementsOf(n);
  return !!ps && ps.every(isDiodePlacement);
}

/** Whether every placement puts the drain on the source node, and the gate on another. */
export const isDrainOnSource = (n: unknown): boolean =>
  !!placementsOf(n)?.every((p) => typeof p.d === 'string' && p.d === p.s && p.g !== p.d);

/** Whether a transistor is a capacitor from its gate to its other three terminals. Its drain and its
 *  source are one node, so no direct current flows in it and none can size it. Its givens state a width
 *  and a gate voltage, and no region. */
export const isCapacitor = (givens: SheetGivens | undefined, n: unknown): boolean =>
  givens?.region === 'none' &&
  givens.W !== undefined &&
  givens.vgs !== undefined &&
  isDrainOnSource(n);

/** A block's `nodes` as its parent's format reads them: nothing, in a parent of the earlier format. */
export const blockWires = (
  parent: Pick<SheetDoc, 'formatVersion'>,
  block: Pick<SheetBlock, 'nodes'>,
): unknown => (formatOf(parent) === 2 ? block.nodes : undefined);

/** The wires the device `doc` sizes sits on: its own document's `nodes`, else the composing
 *  block's (`byBlock`, read through blockWires) — the one statement of where a device's wires
 *  are written. */
export function deviceWires(
  doc: Pick<SheetDoc, 'formatVersion' | 'nodes'>,
  byBlock?: unknown,
): DeviceNodes[] | undefined {
  return (formatOf(doc) === 2 ? placementsOf(doc.nodes) : undefined) ?? placementsOf(byBlock);
}

/** Whether the device `doc` sizes is diode-connected by its wires alone: every placement puts its
 *  gate on its drain wire, and its givens say nothing about a diode connection. One predicate,
 *  read by the conversion (linesOf) and by validation. */
export const structuralDiode = (doc: SheetDoc, byBlock?: unknown): boolean =>
  !!doc.givens && doc.givens.diode === undefined && wiredDiode(deviceWires(doc, byBlock));

// ---------------------------------------------------------------------------------------------
// From a document to its lines, and back
// ---------------------------------------------------------------------------------------------

/** The keys a sheet of one transistor may carry beside its values and its givens. Any other key
 *  says something that a line cannot hold. */
const LINE_KEYS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'polarity',
  'formatVersion',
  'params',
  'givens',
  'equations',
  'checks',
  'provides',
]);

/** The keys that make a param more than a value: the engine finds it, holds it, or reads it from a
 *  table. */
const FOUND_BY_ENGINE = [
  'solveFor',
  'designConstraint',
  'hold',
  'prefer',
  'range',
  'found',
  'convention',
];

/** The check that a gm/ID is below the most the table reaches. A transistor above it is not sized,
 *  so the check can only repeat that. */
const isCeilingCheck = (c: SheetCheck, givens: SheetGivens): boolean =>
  isObject(c) &&
  c.op === '<=' &&
  c.rhs === 'ceiling' &&
  (c.lhs === 'gm_id' || (typeof c.lhs === 'string' && c.lhs === givens.gm_id));

const isList = (x: unknown): x is unknown[] => Array.isArray(x);

/** Whether a sheet gives the name of a physical constant a meaning of its own. */
const declares = (doc: SheetDoc, name: string): boolean =>
  [doc.params, doc.equations].some(
    (list) => isList(list) && list.some((x) => isObject(x) && x.name === name),
  );

/**
 * Whether a block's sheet is one transistor and nothing else, so that it converts to a line of
 * `parent`. A sheet that calculates, checks, solves or wires anything stays a block. So does one
 * with a value that is neither set by the parent nor a number of its own, one that states a
 * quantity from a name of its own table (`T`, `UT`, `w`), because that name means something else in
 * the parent, and one whose statements do not size a transistor (bindProblem).
 */
function isOneTransistor(
  parent: SheetDoc,
  block: SheetBlock,
): block is SheetBlock & { doc: SheetDoc } {
  const doc: unknown = block?.doc;
  if (!isObject(doc) || !isObject(doc.givens)) return false;
  if (typeof block.name !== 'string' || block.name.trim() === '' || block.ports !== undefined)
    return false;
  if (Object.keys(doc).some((k) => doc[k] !== undefined && !LINE_KEYS.has(k))) return false;
  if (formatOf(doc) === 'unknown') return false;
  const givens = doc.givens as unknown as SheetGivens;
  const { params, equations, checks, provides = [] } = doc;
  if (!isList(equations) || equations.length) return false;
  if (!isList(checks) || !checks.every((c) => isCeilingCheck(c as SheetCheck, givens)))
    return false;
  if (!isList(provides) || !provides.every((k) => typeof k === 'string')) return false;

  const passed: unknown = block.params ?? {};
  if (!isObject(passed) || !isList(params)) return false;
  const values = new Set<unknown>();
  for (const p of params) {
    if (!isObject(p) || typeof p.name !== 'string' || values.has(p.name)) return false;
    if (FOUND_BY_ENGINE.some((k) => p[k] !== undefined)) return false;
    if (!Object.hasOwn(passed, p.name) && !Number.isFinite(p.value)) return false;
    values.add(p.name);
  }
  if (!Object.entries(passed).every(([k, v]) => values.has(k) && typeof v === 'string'))
    return false;

  if (givens.L === undefined || bindProblem(BINDABLE.filter((k) => givens[k] !== undefined)))
    return false;
  return Object.entries(givens).every(([k, v]: [string, unknown]) => {
    if (v === undefined || !givenIsExpression(k)) return true;
    if (k !== 'L' && !GIVENS_KEYS.has(k)) return false;
    if (typeof v !== 'string' || !parses(v)) return false;
    return namesOf(v).every(
      (n) =>
        values.has(n) ||
        (isConstantName(n) &&
          !META_PUBLISHED.has(n) &&
          !DEVICE_NAMES.has(n) &&
          !declares(parent, n)),
    );
  });
}

/** A name in an expression, and not the exponent of a number. */
const NAME = /(?<![\w.])[A-Za-z_]\w*/g;

/** An expression of the small sheet in the names of the parent: each value of the small sheet
 *  becomes what the parent sets for it, in brackets, or its own number. */
function inParent(written: string, block: SheetBlock & { doc: SheetDoc }): string {
  const passed = block.params ?? {};
  const value = new Map(
    block.doc.params.map((p) => [
      p.name,
      Object.hasOwn(passed, p.name) ? passed[p.name] : String(p.value),
    ]),
  );
  const whole = value.get(written.trim());
  if (whole !== undefined) return whole;
  return written.replace(NAME, (name, at: number) => {
    const v = value.get(name);
    const called = /^\s*\(/.test(written.slice(at + name.length));
    return v === undefined || called ? name : `(${v})`;
  });
}

/** What the givens of a sheet say of its transistor. `text` gives each expression in the names of
 *  the sheet that holds the line. */
function statementsOf(
  givens: SheetGivens,
  text: (written: string) => string,
): Pick<TransistorLine, 'states' | 'region' | 'diode'> {
  const states: Record<string, Statement> = {};
  for (const [k, written] of Object.entries(givens))
    if (givenIsExpression(k) && written !== undefined) states[k] = { expr: text(written), written };
  return {
    states,
    ...(givens.region !== undefined ? { region: givens.region } : {}),
    ...(givens.diode !== undefined ? { diode: givens.diode } : {}),
  };
}

const polarityOf = (doc: SheetDoc): Pick<TransistorLine, 'polarity'> =>
  doc.polarity === 'n' || doc.polarity === 'p' ? { polarity: doc.polarity } : {};

/** A document's form, and the text of the givens and the blocks it was read from. */
interface Kept {
  readonly form: LinedSheet;
  readonly from: string;
}

/** The forms of each document: as it stands alone, and as a block whose nodes connect the gate or the
 *  source of its transistor to the drain. */
const FORMS = new WeakMap<SheetDoc, Map<string, Kept>>();
const tiedBy = (byBlock?: unknown): string => `${wiredDiode(byBlock)} ${isDrainOnSource(byBlock)}`;

const textOf = (doc: SheetDoc): string => JSON.stringify([doc.givens, doc.blocks]);

/** Whether a document still reads as it did when it was converted. A script can edit a document in
 *  place, and the form shares every other key with it. */
function unedited(doc: SheetDoc, { form, from }: Kept): boolean {
  const { givens: _givens, blocks: _blocks, ...rest } = doc;
  const { transistors: _transistors, blocks: _lined, ...kept } = form;
  const keys = Object.keys(rest) as (keyof typeof rest)[];
  return (
    keys.length === Object.keys(kept).length &&
    keys.every((k) => rest[k] === kept[k]) &&
    from === textOf(doc)
  );
}

/**
 * A resolved document with each transistor as a line. A transistor whose nodes put its gate on its
 * drain is diode-connected, whether or not the document says so, and is then sized on the vds = vgs
 * diagonal of its table. A flag the document does state stays as stated. Validation reports it
 * where it contradicts the nodes.
 *
 * Read once for each document, until the document is edited. A document that differs from another
 * only in typed values (sameStructure), such as a sample of a sweep, takes the lines of the other.
 */
export const linesOf = (doc: SheetDoc): LinedSheet => formOf(doc, undefined);

/** The lines of a sheet that a caller gives as a document or as lines. */
export const asLines = (sheet: SheetDoc | LinedSheet): LinedSheet =>
  'transistors' in sheet ? sheet : linesOf(sheet);

function formOf(doc: SheetDoc, byBlock: unknown): LinedSheet {
  const tied = tiedBy(byBlock);
  let forms = FORMS.get(doc);
  if (!forms) FORMS.set(doc, (forms = new Map()));
  const kept = forms.get(tied);
  if (kept && unedited(doc, kept)) return kept.form;
  const origin = structureOrigin(doc);
  const like = origin === doc ? undefined : formOf(origin, byBlock);
  const form = like && sameLines(doc, origin) ? withLines(doc, like) : converted(doc, byBlock);
  if (like) sameStructure(form, like);
  forms.set(tied, { form, from: textOf(doc) });
  return form;
}

/** Whether two documents write the same transistor and the same blocks. */
const sameLines = (a: SheetDoc, b: SheetDoc): boolean =>
  a.givens === b.givens &&
  (a.blocks === b.blocks ||
    (isList(a.blocks) &&
      isList(b.blocks) &&
      a.blocks.length === b.blocks.length &&
      a.blocks.every((x, i) => x === b.blocks?.[i])));

function withLines(
  doc: SheetDoc,
  { transistors, blocks }: Pick<LinedSheet, 'transistors' | 'blocks'>,
): LinedSheet {
  const { givens: _givens, blocks: _blocks, ...rest } = doc;
  return { ...rest, transistors, blocks };
}

function converted(doc: SheetDoc, byBlock: unknown): LinedSheet {
  const transistors: TransistorLine[] = [];
  const blocks: LinedBlock[] = [];
  (isList(doc.blocks) ? doc.blocks : []).forEach((block, at) => {
    const nodes = isObject(block) ? blockWires(doc, block) : undefined;
    if (isOneTransistor(doc, block)) {
      const { doc: small, params, device, channel, simplifications } = block;
      const givens = small.givens as SheetGivens;
      transistors.push({
        name: block.name,
        at,
        ...polarityOf(small),
        ...(device !== undefined ? { device } : {}),
        ...(channel !== undefined ? { channel } : {}),
        ...(params !== undefined ? { params } : {}),
        ...(block.nodes !== undefined ? { nodes: block.nodes } : {}),
        ...(simplifications !== undefined ? { simplifications } : {}),
        ...statementsOf(givens, (written) => inParent(written, block)),
        ...(structuralDiode(small, nodes) ? { diode: true } : {}),
        ...(isCapacitor(givens, deviceWires(small, nodes)) ? { capacitor: true } : {}),
        entries: small.params,
        block,
      });
      return;
    }
    const { doc: child, ...own } = block ?? {};
    blocks.push({ ...own, at, ...(child ? { doc: formOf(child, nodes) } : {}) });
  });
  if (doc.givens)
    transistors.push({
      name: '',
      ...polarityOf(doc),
      ...statementsOf(doc.givens, (written) => written),
      ...(structuralDiode(doc, byBlock) ? { diode: true } : {}),
      ...(isCapacitor(doc.givens, deviceWires(doc, byBlock)) ? { capacitor: true } : {}),
      entries: [],
    });
  return withLines(doc, { transistors, blocks });
}

const SMALL = new WeakMap<TransistorLine, LinedSheet>();

/**
 * The small sheet that a line comes from, with the line as its own transistor, or undefined for any
 * other line. The checks and their messages name the entries of the small sheet, and they read the
 * check that the line leaves out (isCeilingCheck) here.
 */
export function smallSheetOf(line: TransistorLine): LinedSheet | undefined {
  if (!line.block) return undefined;
  let sheet = SMALL.get(line);
  if (!sheet) {
    const { givens: _givens, blocks: _blocks, ...rest } = line.block.doc;
    const { polarity, region, diode, capacitor } = line;
    const states = Object.fromEntries(
      Object.entries(line.states).map(([k, s]) => [k, s && { ...s, expr: s.written }]),
    );
    const own = {
      name: '',
      ...(polarity !== undefined ? { polarity } : {}),
      ...(region !== undefined ? { region } : {}),
      ...(diode !== undefined ? { diode } : {}),
      ...(capacitor !== undefined ? { capacitor } : {}),
      states,
      entries: [],
    };
    sheet = { ...rest, params: [...line.entries], transistors: [own], blocks: [] };
    SMALL.set(line, sheet);
  }
  return sheet;
}

/** What is below a member, as its file writes it: the sheet of a block, the small sheet of a line, or
 *  the line itself where the sheet that holds it states its quantities. */
export const openedOf = (member: Member): LinedSheet | TransistorLine | undefined =>
  isLine(member) ? (smallSheetOf(member) ?? member) : member.doc;

/** The givens that say what a line states. */
export const givensOf = (t: TransistorLine): SheetGivens =>
  ({
    ...Object.fromEntries(Object.entries(t.states).map(([k, s]) => [k, s?.written])),
    ...(t.region !== undefined ? { region: t.region } : {}),
    ...(t.diode !== undefined ? { diode: t.diode } : {}),
  }) as unknown as SheetGivens;

/** A line that states the givens `to` makes of its own: the same line where they do not change. */
export function restated(
  line: TransistorLine,
  to: (givens: SheetGivens) => SheetGivens,
): TransistorLine {
  const before = givensOf(line);
  const givens = to(before);
  if (givens === before) return line;
  const { states: _states, region: _region, diode: _diode, ...rest } = line;
  const { block } = line;
  return { ...rest, ...statementsOf(givens, (w) => (block ? inParent(w, block) : w)) };
}

// ---------------------------------------------------------------------------------------------
// The currents and the gates a sheet's holds keep
// ---------------------------------------------------------------------------------------------

/**
 * The devices whose quantity `key` (`id`, `vgs`) a param's `hold` reads, in the order it reads
 * them: the sheet's own as '' (`key` itself, where the sheet sizes one), a block's by name
 * (`<block>__key`). Empty for a param with no hold, and for a hold that does not parse.
 */
function holdReads(sheet: LinedSheet, p: SheetVar, key: string): string[] {
  if (!holds(p)) return [];
  const out: string[] = [];
  for (const n of namesOf(p.hold)) {
    if (n === key && ownLine(sheet)) out.push('');
    const split = splitProvide(n);
    if (split && split[1] === key) out.push(split[0]);
  }
  return out;
}

/**
 * The devices whose CURRENT a param's `hold` reads: a block of the sheet, by name (`<block>__id`), or
 * the sheet's own device, as '' (`id`, where the sheet sizes one). A hold that reads one is a
 * current balance (see SheetVar.hold) — the declaration that a device given a gate voltage and a
 * current keeps the gate voltage in a corner check (see cornerCheckDoc). Empty for a hold
 * that reads no current, and for an expression that does not parse.
 */
export function balancedBy(sheet: LinedSheet, p: SheetVar): string[] {
  const members = membersOf(sheet);
  return holdReads(sheet, p, 'id').filter((d) => d === '' || members.some((b) => b.name === d));
}

/**
 * The device whose gate a param's `hold` keeps fixed in a corner check: the sheet's own
 * (`givens`, for a hold that reads `vgs`) or a block's (`<block>__vgs`) — the first such name the
 * hold reads. Undefined for a param with no hold, for a hold that balances a current (see
 * balancedBy), and for one that reads no gate-source voltage. One statement of the rule, read by
 * validation (which wires a hold may be held on) and by the corner check.
 */
export function idealBiasOf(sheet: LinedSheet, p: SheetVar): string | undefined {
  if (balancedBy(sheet, p).length) return undefined;
  const [first] = holdReads(sheet, p, 'vgs');
  return first === undefined ? undefined : first || 'givens';
}

/** Every device of the sheet whose current one of its own holds balances (see balancedBy). */
export const balancesOf = (sheet: LinedSheet): ReadonlySet<string> =>
  new Set((isList(sheet.params) ? sheet.params : []).flatMap((p) => balancedBy(sheet, p)));

/**
 * Whether the transistor of `at` (a line, or a sheet's own) is kept at its width and its GATE
 * VOLTAGE in a corner check, rather than at its width and its current: it states a gate voltage and
 * no width, and a hold balances its current. That hold is one of its own sheet (`id`), or one of
 * the sheet that holds the line or the block (`parentBalances`). One statement of the rule, read by
 * cornerCheckDoc and by validation alike.
 */
export function idealBiasOnGate(at: LinedSheet | TransistorLine, parentBalances: boolean): boolean {
  const { line } = placeOf(at);
  return (
    !!line &&
    line.states.W === undefined &&
    line.states.vgs !== undefined &&
    (parentBalances || (!isLine(at) && balancesOf(at).has('')))
  );
}
