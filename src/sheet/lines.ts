// A sheet as the engine calculates from it: each of its transistors is one line, with the nodes that the
// transistor is on and what the designer states about it, in the names of the sheet that holds it. A
// block is a sheet of its own.
//
// Pure: zero DOM.

import { fingerWidthOf } from '../finger';
import { derivedFrom } from '../derive';
import type { DeviceTable } from '../types';
import { FINGERS, PER_WIDTH_KEYS } from '../namespace';
import {
  DEVICE_NAMES,
  META_PUBLISHED,
  PATH_SEP,
  isObject,
  joinProvide,
  regionRequirement,
  type AgainstPath,
  sizedFrom,
  type DeviceNodes,
  type Region,
  type SetsGate,
  type SheetAxis,
  type SheetCheck,
  type SheetElement,
  type SheetEquation,
  type SheetSimplification,
  type SheetVar,
  type Terminal,
} from './types';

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
  /** The level whose names `expr` reads, as a path prefix (`''`, `amp.`), where that is not the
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
export interface TransistorLine {
  readonly name: string;
  /** Its index among the members of the sheet: its place in the order of evaluation, and its report's. */
  readonly at: number;
  /** The characterized device whose table it reads. */
  readonly device?: string;
  /** Set for one run by bindDeclaredPolarity: the line states a channel type and no device, and the
   *  loaded devices of that type in the run's process do not settle which it is. There are none
   *  (`candidates` empty) or several (their names). The engine withholds the transistor and says which. */
  readonly channel?: {
    readonly polarity: 'n' | 'p';
    readonly candidates: readonly string[];
    /** The process that the candidates were looked up in. Absent where none is declared. */
    readonly process?: string;
  };
  /** The nodes that it is on. */
  readonly nodes?: DeviceNodes;
  /** The simplifications that it is read under on the simplified circuit (LinedSheet.simplifications). */
  readonly simplifications?: readonly SheetSimplification[];
  readonly polarity?: 'n' | 'p';
  /** The region that it must operate in: `none` for no requirement, and saturation where it is left out
   *  (regionRequirement). */
  readonly region?: Region | 'none';
  /** In place of the one that the sheet states for all its transistors. */
  readonly headroom?: LeastHeadroom;
  /** The width of one finger, in place of the one that the sheet states for all its transistors: an
   *  expression, or the number [m] that it has (withFingers). It selects the table. */
  readonly Wf?: string | number;
  /** Whether its gate and its drain are one node, so that V_DS is V_GS. */
  readonly diode?: boolean;
  /** Whether the transistor is a capacitor from its gate to its other three
   *  terminals: its drain and its source are one node, and it states a width and no region. */
  readonly capacitor?: true;
  /** Whether its current may flow both ways. The end at the lower voltage is then its source, or the one at the
   *  higher voltage in a p-channel transistor, however the sheet draws it. */
  readonly bothWays?: true;
  /** Set for one run by withSwitchStates: the transistor is a switch that was found to be off. */
  readonly off?: OffSwitch;
  /** Set for one run by withSwitchStates, for a switch that stays in the circuit:
   *  - `unknown`: nothing tells yet which way its current flows, so it limits the voltage of no node.
   *  - `on`: it conducts where the leakage of the switches that are off is left out. So it isn't off below its table.
   *  - `leaks`: it is off below its table, and its current is the largest one that it can have there. */
  readonly switchIs?: 'unknown' | 'on' | 'leaks';
  /** The transistor whose width and length this one has, with a current of its own: the one that it is a
   *  second placement of or, in a second copy of a block, the one of the first. `states` then says only
   *  that. */
  readonly placed?: string;
  /** Each statement, by the quantity it is about: `L`, `vds`, `vsb`, and at most two that set the
   *  transistor (sizedFrom). */
  readonly states: Readonly<Record<string, Statement | undefined>>;
  /** The quantities that the file states here and that the circuit has to meet in their place, one or two, because
   *  several gate voltages can give them (withPointsRead). */
  readonly met?: readonly string[];
}

/** What was found of a switch that is off. It leaks what its table gives, but it doesn't hold a node. */
export interface OffSwitch {
  /** Its on-resistance [Ω] at V_DS = 0, where its table gives one. */
  readonly ohms?: number;
  /** Whether its gate is below its table, which then gives no current. It counts as an open circuit. */
  readonly isOpen?: true;
  /** The largest current [A] that an open switch can have, where its table shows it. */
  readonly leakage?: number;
  /** The voltage [V] of an open switch that its table would have to hold, and whether it is above the table. The
   *  end that a current could leave at counts as its source. */
  readonly needs?: {
    readonly quantity: 'vgs' | 'vsb';
    readonly volts: number;
    readonly isUp: boolean;
  };
}

/** Whether a quantity comes from the current of a transistor, such as its gm or its gm/ID. Without a current it is zero
 *  or has no value. The on-resistance and the capacitances don't need one. */
export const needsCurrent = derivedFrom(['id', 'gm', 'gmb', 'dgm', 'd2gm']);

/**
 * Whether a transistor can stand in the circuit without a current. One with its gate on its drain conducts, and so
 * does one that states its current or anything else that gives it. A switch that states only its gm can still be one
 * without a current, and the count then says that its gm is wrong.
 */
export const canRest = (line: TransistorLine): boolean => {
  const { diode, states } = line;
  const isPlaced = Object.keys(states).some((q) => states[q] && needsCurrent(q));
  if (diode || states.id) return false;
  return states.W ? !isPlaced : line.region === 'triode' || line.region === 'none';
};

/** Whether the file states so much of a transistor that it can't be off: its current, or two of its width and the
 *  quantities that need a current. */
export const isConducting = ({ states, met = [] }: TransistorLine): boolean => {
  const stated = [...Object.keys(states).filter((q) => states[q]), ...met];
  return !!states.id || stated.filter((q) => q === 'W' || needsCurrent(q)).length > 1;
};

/** What a calculation takes a switch for. */
export type SwitchState = Pick<TransistorLine, 'off' | 'switchIs'>;

/** Whether the line of a transistor says nothing about the way that its current flows, so that Kirchhoff's current
 *  law takes it as a resistor. The designer can say that it conducts both ways, and a switch that is off can have a
 *  voltage of either sign across it. */
export const flowsEitherWay = ({
  bothWays,
  off,
  switchIs,
}: Pick<TransistorLine, 'bothWays'> & SwitchState): boolean =>
  !!bothWays || !!off || switchIs === 'unknown' || switchIs === 'leaks';

/** What tells which way the current of a transistor can flow. A sheet that is being written can lack a node. */
export interface DrawnLine extends Pick<TransistorLine, 'polarity' | 'diode'> {
  readonly nodes?: Partial<DeviceNodes>;
}

/** Whether a transistor conducts in one direction only, so that it can't have the mark for both (`bothWays`). With its
 *  gate on its drain or on its source, it is off in the other direction. */
export const conductsOneWay = ({ diode, nodes }: DrawnLine): boolean =>
  !!diode || isDiode(nodes) || (nodes?.g !== undefined && nodes.g === nodes.s);

/** The nodes that the current of a transistor flows between, where it flows against the way that the sheet draws it. */
export function againstDrawing(line: DrawnLine): AgainstPath | undefined {
  const { d, s } = line.nodes ?? {};
  if (d === undefined || s === undefined) return undefined;
  return {
    ...(line.polarity === 'p' ? { from: d, to: s } : { from: s, to: d }),
    ...(conductsOneWay(line) ? { isOneWay: true } : {}),
  };
}

/** The terminals that each voltage of a transistor is between, where its current flows against the drawing. The end
 *  that is drawn as its drain acts as the source there. */
export const VOLTAGES_AGAINST: Readonly<Record<string, readonly Terminal[] | undefined>> = {
  vgs: ['g', 'd'],
  vds: ['s', 'd'],
  vsb: ['d', 'b'],
};

const isFreeOfSaturation = ({ region }: Pick<TransistorLine, 'region'>): boolean =>
  region === 'triode' || region === 'none';

/** Whether a transistor can be a switch: it can stand without a current, and it does not have to be
 *  saturated. */
export const isSwitch = (line: TransistorLine): boolean =>
  canRest(line) && isFreeOfSaturation(line);

/** Whether the current of a transistor can turn round as its line stands. One that has to be saturated has one
 *  direction, as one with its gate on an end has. */
export const canTurnRound = (line: TransistorLine): boolean =>
  isFreeOfSaturation(line) && !conductsOneWay(line);

/** A block of a sheet: a sheet of its own. */
export interface LinedBlock {
  readonly name: string;
  /** Its index among the members of the sheet (see TransistorLine.at). */
  readonly at: number;
  /** The name of its sheet. */
  readonly ref?: string;
  /** Its sheet. Absent where the file doesn't have it. */
  readonly doc?: LinedSheet;
  /** What this sheet sets for values of the block, by their names there. */
  readonly params?: Readonly<Record<string, string>>;
  /** Each port of the block with its node here, or `null` where it is left open. A port is then that
   *  node, and each other node of the block is its own, spelt `block__node`. */
  readonly ports?: Readonly<Record<string, string | null>>;
  readonly simplifications?: readonly SheetSimplification[];
  /** The block that this one is a second copy of (LinedSheet.from). */
  readonly placed?: string;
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
  readonly atEnds: readonly (RequiredSides & {
    readonly param: string;
    readonly gate: NamePlace;
  })[];
  readonly typedReads: readonly TypedRead[];
  readonly kept: readonly KeptNumber[];
  /** The inputs of the design that it comes from, whose voltages the tool found there (foundInputs). */
  readonly inputs: readonly FoundInput[];
  /** What can give these inputs their voltages while the sizes stay. The first ones that determine them count. */
  readonly givesInputs: readonly GivesInput[];
  /** The transistors that keep their drain current, with the input at their gate, whose voltage follows from it. */
  readonly onInputs: readonly { readonly path: string; readonly wire: string }[];
  /** What the designer can change in the design that it comes from, to help at another point. */
  readonly changes: readonly DesignChange[];
  /** The values of the sheet that an end of the operating range sets, by their unknowns. */
  readonly set?: readonly string[];
}

/** A typed gate voltage of a design, or a typed quantity that sets a V_GS (`by`), by its unknown `id`. */
export interface DesignChange {
  readonly id: string;
  readonly by?: SetsGate;
  /** The values that it follows from. */
  readonly typed: readonly string[];
  /** The numbers of the design point that another number for it moves. The sizes are among them. */
  readonly moves: readonly string[];
}

/** Two sides that have to be equal, in the names of a sheet. */
export interface RequiredSides {
  /** The path of the sheet. */
  readonly sheet: string;
  readonly left: string;
  readonly right: string;
}

/** What gives an input its voltage. */
export interface GivesInput extends RequiredSides {
  /** It can rise and fall again over the voltage, so that a second voltage gives the same. */
  readonly canTurn?: true;
}

/** A node whose voltage something outside the circuit gives, and which the tool finds. */
export interface FoundInput extends NamePlace {
  /** The node as the flat circuit names it. */
  readonly wire: string;
  /** The choice that is this voltage and nothing else, where there is one. */
  readonly choice?: NamePlace;
  /** A requirement says that the voltage is the choice. Without it, the voltage is written as the choice. */
  readonly isRequired?: true;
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
export interface LinedSheet {
  readonly title: string;
  readonly params: readonly SheetVar[];
  readonly equations: readonly SheetEquation[];
  readonly checks: readonly SheetCheck[];
  readonly transistors: readonly TransistorLine[];
  readonly blocks: readonly LinedBlock[];
  /** The names that a sheet with this one as a block can read. */
  readonly provides?: readonly string[];
  /** The axes of the operating range that the sheet states. Every corner of them is checked. */
  readonly operatingAxes?: readonly SheetAxis[];
  /** `none` where the sheet is no circuit, so that it has no wiring to check. */
  readonly nodes?: 'none';
  /** The nodes that the sheet holds, each at the voltage that an expression gives. `gnd` is at 0 V and is
   *  not listed. */
  readonly levels?: Readonly<Record<string, string>>;
  /** The resistors, the capacitors and the ideal sources. */
  readonly elements?: readonly SheetElement[];
  /** The nodes that a sheet with this one as a block can connect. The current that enters through a port
   *  is not known here, so the node is not balanced. */
  readonly ports?: readonly string[];
  /** The nodes that supply the circuit. An empty list says that it has no supply, and without a list the sheet
   *  doesn't say which they are. */
  readonly supplies?: readonly string[];
  /** The nodes that a feedback loop outside the sheet holds, each with the port that the loop drives. The
   *  netlist export writes the loop. The calculation of the sizes doesn't read it. */
  readonly feedback?: Readonly<Record<string, string>>;
  /** What the simplified circuit leaves out, for this sheet and every block in it. A declaration nearer a
   *  transistor comes first. */
  readonly simplifications?: readonly SheetSimplification[];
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
  /** `none` where nothing decides between several designs that meet every target. Otherwise the smallest supply
   *  current times gate area does, at each length where the goal names one. The goal of a block does not count. */
  readonly goal?: 'none' | { readonly length: string };
  /** On a sheet whose transistors have the sizes of a design point. */
  readonly sized?: SizedFrom;
  /** On the same sheet and its blocks: `required` as the sheet states it. An entry that set a size does not
   *  have to hold away from the design point, so `required` leaves it out. */
  readonly statedRequired?: Readonly<Record<string, string>>;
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
  META_PUBLISHED.has(name) && (isLine(at) || !PER_WIDTH_KEYS.has(name));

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

const MEMBERS = new WeakMap<LinedSheet, readonly Member[]>();

/** The transistors and the blocks of a sheet in the file's order. */
export function membersOf(sheet: LinedSheet): readonly Member[] {
  let members = MEMBERS.get(sheet);
  if (!members) {
    // A script can give a sheet file where the lines belong, because it has no types.
    if (!Array.isArray(sheet.blocks))
      throw new TypeError(
        'This is not the lines of a sheet. Open the sheet file with openSheet, and give its lines.',
      );
    members = [...sheet.transistors, ...sheet.blocks].sort((a, b) => a.at - b.at);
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
  const { ports, supplies, toFind, elements, unsupported } = sheet;
  const transistors = byName(sheet.transistors, (t) => t.name).map((t, at) => ({ ...t, at }));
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
    supplies: supplies && byName(supplies, String),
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

/** A place where names are read: a sheet, or the line of a transistor. */
export interface Place {
  readonly title: string;
  readonly params: readonly SheetVar[];
  readonly equations: readonly SheetEquation[];
  readonly checks: readonly SheetCheck[];
  readonly provides: readonly string[];
  /** The transistor whose quantities are read here by their own names (`gm`, `vgs`). */
  readonly line?: TransistorLine;
  readonly members: readonly Member[];
}

/** What a transistor gives. `L` and `W` are its length and its width, and `l`
 *  and `w` are the names of the table for them. */
export const TRANSISTOR_NAMES: ReadonlySet<string> = new Set([
  'L',
  FINGER,
  FINGERS,
  ...[...DEVICE_NAMES].filter((name) => name !== 'l' && name !== 'w'),
]);

const PLACES = new WeakMap<LinedSheet | TransistorLine, Place>();

export function placeOf(at: LinedSheet | TransistorLine): Place {
  let place = PLACES.get(at);
  if (!place) {
    place = isLine(at)
      ? {
          title: '',
          params: [],
          equations: [],
          checks: [],
          provides: [...TRANSISTOR_NAMES],
          line: at,
          members: [],
        }
      : {
          title: at.title,
          params: at.params,
          equations: at.equations,
          checks: at.checks,
          provides: at.provides ?? [],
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

/** A transistor by its path from the sheet that is asked: `bias.M3`. A block whose sheet is not there has
 *  no `line`, because its transistors are not known. */
export interface TransistorAt {
  readonly device: string;
  readonly line?: TransistorLine;
}

/** The transistors of a sheet and of its blocks, by path from the sheet that `path` starts at (`''`,
 *  `amp.`). */
export function transistorsIn(sheet: LinedSheet, path = ''): TransistorAt[] {
  return membersOf(sheet).flatMap((m): TransistorAt[] => {
    const device = path + m.name;
    if (isLine(m)) return [{ device, line: m }];
    return m.doc ? transistorsIn(m.doc, device + PATH_SEP) : [{ device }];
  });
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

/** What a message calls a part of a sheet that has a sheet or a line of its own. */
export type PartWord = 'transistor' | 'block';
export const partWord = (part: Member): PartWord => (isLine(part) ? 'transistor' : 'block');

/** The quantities that the line of a transistor sets it by. */
export const lineSizedFrom = ({ states }: Pick<TransistorLine, 'states'>): string[] =>
  sizedFrom(Object.keys(states).filter((q) => states[q] !== undefined));

/** The current that the line of a transistor states: its I_D, or its gm over its gm/ID. */
export function statedCurrent({ states }: TransistorLine): Statement | undefined {
  const { id, gm, gm_id } = states;
  if (id || !gm || !gm_id || gm.at !== gm_id.at) return id;
  return { ...gm, expr: `(${gm.expr})/(${gm_id.expr})` };
}

/** Whether the circuit gives what the line of a transistor leaves out. */
export const isOpenLine = (line: TransistorLine): boolean => lineSizedFrom(line).length < 2;

/** What a sheet sets for values of one of its members. It sets none for those of a transistor. */
export const valuesSet = (member: Member): Readonly<Record<string, string>> =>
  isLine(member) ? {} : (member.params ?? {});

/** The expression that a sheet sets for the value `name` of one of its blocks. */
export function passedTo(member: Member, name: string): string | undefined {
  if (isLine(member) || !member.params || !Object.hasOwn(member.params, name)) return undefined;
  const src: unknown = member.params[name];
  const p = member.doc?.params.find((q) => q.name === name);
  return typeof src === 'string' && p && !p.relation ? src : undefined;
}

/** What a solved param equals where its relation says so in one step: the other side, for each side of
 *  the relation that is the param alone. */
export function assignments(p: SheetVar): string[] {
  const { lhs, rhs } = p.relation ?? { lhs: '', rhs: '' };
  return [...(lhs.trim() === p.name ? [rhs] : []), ...(rhs.trim() === p.name ? [lhs] : [])];
}

/** The names a member puts in the scope of its sheet (see LinedSheet.provides). */
export function namesProvided(member: Member): string[] {
  const at = belowOf(member);
  return at ? placeOf(at).provides.map((k) => joinProvide(member.name, k)) : [];
}

// ---------------------------------------------------------------------------------------------
// The nodes of a transistor
// ---------------------------------------------------------------------------------------------

/** Whether the gate and the drain of a transistor are one node. */
export const isDiode = (nodes: Partial<DeviceNodes> | undefined): boolean =>
  typeof nodes?.g === 'string' && nodes.g === nodes.d;

/** Whether the drain and the source of a transistor are one node, and its gate is another. */
export const isDrainOnSource = (nodes: DeviceNodes | undefined): boolean =>
  typeof nodes?.d === 'string' && nodes.d === nodes.s && nodes.g !== nodes.d;
