// The outcome of one evaluation as a list of items, each with one status: ok, failed with exactly
// one cause from a closed list, or withheld because it depends on items that failed. The rules of
// verdict.ts read the verdict from the list. Pure data and pure functions: what a reader sees is built
// from these in one place (describe.ts), never written by the code that produces them.

import type { AxisGap, EntryProblem, NetlistAbout, OutsideTable } from '../types';
import { PATH_SEP } from './types';
import type {
  CalculatedPart,
  CheckKind,
  CheckOp,
  PointsStanding,
  Region,
  SizingReport,
  SolveRange,
  NodeInRange,
  SourceRead,
  VoltageFrom,
  MissingEnd,
  AgainstPath,
  CurrentPath,
  Limits,
} from './types';
import type { OutsideTableData, SetOutside } from './outsidetable';
import type {
  ClosestBalance,
  FlowAt,
  Helps,
  InRegions,
  ProofDirection,
  SearchedWidths,
  TableErrorReason,
  TurnedDevice,
  UntriedReason,
} from './proof';
import type { NoRoom } from './ranges';
import type { InputEnd } from './supplies';
import type { Blocker, StructureProblem, StructureWhy } from './gate';
import type { NoNumber } from './nonumber';
import type { NoMeanings } from './meaning';
import type { ErrorSource, MarginError, TableError } from './tableshift';
import type { SyntaxProblem } from '../expr';

/** What an item is: the sheet itself (always the first item of a result), a value (a param or an
 *  equation), a transistor, a search (one solved param), a requirement (a check), or a part of the circuit
 *  that has no table and no law here. */
export type ItemKind = 'sheet' | 'value' | 'transistor' | 'search' | 'requirement' | 'part';

/** Where an item is: the names of the blocks from the top sheet down to the sheet that owns it
 *  (empty for the top sheet's own), and its name there — a param's or an equation's name, a
 *  check's id, a solved param's name, the name of a transistor or of a part, empty for the sheet. A check
 *  of one transistor, such as that of its region, has the transistor at the end of its path. */
export interface ItemRef {
  readonly kind: ItemKind;
  readonly path: readonly string[];
  readonly name: string;
}

/** The transistor at a path of names from a sheet, such as `bias.M3`, as the items of the sheet name it. */
export function transistorRef(device: string): ItemRef {
  const path = device.split(PATH_SEP);
  const name = path.pop()!;
  return { kind: 'transistor', path, name };
}

/** Whether an item is about a transistor or a block of the sheet, and not about an entry of the sheet
 *  itself. */
export const isOfPart = ({ kind, path }: Pick<ItemRef, 'kind' | 'path'>): boolean =>
  path.length > 0 || kind === 'transistor';

/** The path of names that leads from the sheet to an item of its list, such as `bias.M3` for a transistor. */
export const pathOfItem = ({ path, name }: Pick<ItemRef, 'path' | 'name'>): string =>
  [...path, name].filter(Boolean).join(PATH_SEP);

/** The reads beyond a table among what stopped a calculation, with each transistor by its path. */
export const readsOutside = (stopped: UnevaluablePoint['failed']): SetOutside[] =>
  stopped.flatMap(({ ref, cause }) =>
    cause.kind === 'outside-table'
      ? [cause.data, ...(cause.data.also ?? [])].map(
          ({ quantity, asked, held, isExchanged, setBy, setAbove }: SetOutside) => ({
            ...{ device: pathOfItem(ref), quantity, asked, held },
            ...(isExchanged ? { isExchanged } : {}),
            ...(setBy ? { setBy } : {}),
            ...(setAbove ? { setAbove } : {}),
          }),
        )
      : [],
  );

/** The path of names to the transistor or the block that an item is about. An item of the sheet itself has an
 *  empty one. */
export const partOfItem = (ref: ItemRef): string =>
  ref.kind === 'transistor' ? pathOfItem(ref) : ref.path.join(PATH_SEP);

// ── The causes ────────────────────────────────────────────────────────────────────────────────
//
// Each cause is an identifier with typed data. A cause carries no sentence of its own beyond the
// evaluation's own findings it quotes (`reason` fields, the words another part of the evaluation
// used for why something did not evaluate).

/** Why a device a block names gives no table here: none of it is loaded; it is loaded, with no
 *  table at this condition; two loaded tables claim the condition; its tables do not sweep the
 *  same axes; or its table is of the other channel type than the transistor states. */
export type UnresolvedDevice =
  | 'not-loaded'
  | 'not-at-condition'
  | 'ambiguous'
  | 'incompatible'
  | 'other-type'
  /** A block that declares its channel type and names no device, where no device of that type is
   *  loaded in the process the run is about (see bindDeclaredPolarity). */
  | 'no-type'
  /** The same, where several are: the designer binds it to one (`candidates`). */
  | 'unchosen'
  /** The finger width of the transistor has no value yet, or nothing states one and the device has tables of
   *  several. `candidates` are those that the device has. */
  | 'finger-open'
  /** The device has no table of the finger width of the transistor. `candidates` are those it has. */
  | 'finger-not-loaded';

/** The reasons that are about a finger width. */
export const isFingerProblem = (why: UnresolvedDevice): boolean =>
  why === 'finger-open' || why === 'finger-not-loaded';

/** An entry that could not be read, because a field of it is malformed or a transistor has no table.
 *  `message` is the reading code's own sentence (see describe.ts). */
export interface NotReadData {
  readonly where: string;
  readonly message: string;
  /** For a transistor whose device has no table to size on: the binding it names, the name it is
   *  said by (the resolver's `nameOf`, else the binding), and why there is no table (the
   *  resolver's `whyNot`, else not loaded), which names the fix. */
  readonly device?: {
    readonly binding: string;
    readonly name: string;
    readonly problem: UnresolvedDevice;
    /** For `unchosen`: the devices of the declared type the block could be bound to, by name. For a
     *  finger width: those that the device has tables for, as a reader sees them. */
    readonly candidates?: readonly string[];
    /** For `finger-not-loaded`: the finger width [m] of the transistor. */
    readonly finger?: number;
  };
  /** For a finding whose rule the finding table does not list: that rule. */
  readonly rule?: string;
  /** For a field that is not well formed: the kind of entry it is in, as its rule knows it. */
  readonly entry?:
    'param' | 'check' | 'device' | 'block' | 'expression' | 'range-end' | 'simplification';
  /** For a field that is not well formed: the field, its value as the sheet writes it (absent
   *  where the field is missing), and for a field that maps names, the key. */
  readonly field?: {
    readonly name: string;
    readonly value?: unknown;
    readonly key?: string;
    readonly problem: EntryProblem;
    readonly refused?: string;
  };
  /** Set where the finding came from validating the document before it was evaluated, rather
   *  than from the evaluation. */
  readonly stage?: 'validation';
}

/** Why the voltage `name` has no range, where two nodes leave it no room. */
export type NoRoomAt = Omit<NoRoom, 'devices'> & {
  readonly name: string;
  readonly devices: readonly TurnedDevice[];
};

/** A sheet that does not determine one design, or a choice given to the search with no value found for it
 *  (`not-found`). `names` are the values or nodes involved. */
export interface NotDeterminedData {
  readonly why:
    | 'range-missing'
    | 'beyond-wires'
    | 'netlist'
    | 'loop'
    | 'operating-range'
    | 'not-found'
    | StructureWhy;
  readonly names: readonly string[];
  readonly message: string;
  /** For the structure gate (a loop of definitions, a name that does not resolve): each problem it
   *  found, with its fix. `why` is the first's. `names` are the first's on an equation's item, and
   *  on the sheet's own item the solved params the problems withhold. */
  readonly structure?: readonly StructureProblem[];
  /** For values whose typed range has only one end, and that need both: each value and the end that
   *  is missing. */
  readonly missing?: readonly MissingEnd[];
  /** For each node voltage that has no range because of the way that the sheet draws some transistors: those, and the
   *  two nodes that the voltage would have to lie between. */
  readonly noRoom?: readonly NoRoomAt[];
  /** For a node voltage that its own relation gives beyond the range that the nodes around it permit:
   *  the value, and that range. */
  readonly beyond?: {
    readonly value: number;
    readonly unit?: string;
    readonly wires: readonly [number, number];
  };
  /** For findings of the netlist check: each finding, in the order raised, with its problem and
   *  the wires and the transistors it is about (by path). */
  readonly netlist?: readonly NetlistAbout[];
  /** For a range end that holds a value the design run did not record: the values. */
  readonly unrecorded?: readonly string[];
  /** For a corner of an operating axis whose high end lies below its low end there: the axis's
   *  param, and each end as the sheet writes it, with its value at that corner. */
  readonly reversed?: {
    readonly param: string;
    readonly unit?: string;
    readonly lo: { readonly expression: string; readonly value: number };
    readonly hi: { readonly expression: string; readonly value: number };
  };
  /** For an operating range that does not hold the design point: the value, and what it is there. */
  readonly outside?: { readonly param: string; readonly unit?: string; readonly value: number };
  /** As NotReadData.stage. */
  readonly stage?: 'validation';
}

/** Something that gives no number: the table lacks a sweep or a column, the two bound quantities
 *  are not a legal pair, or an expression gives no finite number. `name` is the quantity, column or
 *  expression; `reason` is the evaluation's own words for it. */
export interface CannotEvaluateData {
  readonly why: 'no-sweep' | 'no-bias' | 'no-column' | 'not-finite' | 'not-defined' | 'syntax';
  readonly name: string;
  readonly reason: string;
  /** For a requirement: which side gave no number. */
  readonly side?: 'lhs' | 'rhs' | 'both';
  /** For a check: the name each side reads that no entry declares. */
  readonly sides?: { readonly lhs?: string; readonly rhs?: string };
  /** For a name of a sheet file that reads a node or a part and that does not resolve: why, by the name. */
  readonly noMeaning?: NoMeanings;
  /** For a search whose relation gives no number across its stretch, at one point only, or across
   *  its crossing: the search and where; and, for a member of a set, the set. */
  readonly unevaluable?: {
    readonly member: SearchData;
    readonly at: UnevaluableAt;
    readonly set?: readonly SearchData[];
  };
  /** The item found giving no number where the engine read it, and its record where it was read
   *  beyond its table. */
  readonly by?: ItemRef;
  readonly outside?: OutsideTable;
  /** For the check of a region requirement: what gave no number: the transistor, which is not sized, or
   *  its drain-source voltage or vdsat. `byDefault` where the sheet states no region, so the requirement
   *  is the default one, saturation. */
  readonly region?: {
    /** For a least headroom: the transistor that it covers, by its path from the sheet that states it. */
    readonly device?: string;
    readonly missing: 'transistor' | 'vds' | 'vdsat';
    readonly byDefault?: true;
  };
  /** For a device refused for want of a vds sweep: the drain voltage was asked for by a declared
   *  simplification, not by the device's own connection. */
  readonly bySimplification?: true;
  /** For a device whose table does not sweep an axis (`no-sweep`), or whose line states no value on
   *  one (`no-bias`): the value asked for and what the table holds, on each. */
  readonly gaps?: readonly AxisGap[];
  /** For a device whose given gives no number: the given, and its expression as the sheet writes
   *  it. */
  readonly given?: { readonly quantity: string; readonly expression: string };
  /** For an equation that gives no number: the names it reads that have no number themselves.
   *  Absent where each has one, so its own arithmetic gives none. */
  readonly notFinite?: readonly string[];
  /** For the slope of gm in `notFinite`: the end of its table that the device is too close to, and the
   *  gate voltage of the device [V]. `device` is its path, empty for the device of this sheet. */
  readonly slopeEnd?: NonNullable<SizingReport['slopeEnd']> & {
    readonly device: string;
    readonly vgs: number;
  };
  /** For a quantity in `notFinite` that a transistor does not have because it carries no current: the path of
   *  the transistor, empty for the device of this sheet, and whether it is a switch that is off below its table. */
  readonly noCurrent?: { readonly device: string; readonly isBelowTable: boolean };
  /** For a column of the table in `notFinite` that the engine has no definition of: its name, and the transistor,
   *  whose current flows against its drawing. Nothing says to which end of the transistor the column belongs, so
   *  it has no value there. */
  readonly noEnd?: { readonly device: string; readonly name: string };
  /** For an expression that gives no number though every name it reads has one: the operation
   *  inside it that gives none. */
  readonly operation?: NoNumber;
  /** For a block that is not evaluated because a value its parent sets for it gives no number:
   *  the block's own params that value is for. */
  readonly inputs?: readonly string[];
  /** For a device whose sizing is given or derives a quantity that is not a positive finite number:
   *  which quantity, and its value. */
  readonly sizing?: NonNullable<SizingReport['notPositive']> & {
    /** For a negative current that the line of a transistor states: the nodes that it flows between with the mark
     *  that lets it. Absent where the transistor can't have the mark, or has it. */
    readonly against?: AgainstPath;
  };
  /** For a syntax error, or an expression that the engine refuses: the expression as the sheet writes
   *  it, and why it is not read. */
  readonly syntax?: { readonly expression: string } & SyntaxProblem;
  /** For a range end whose `set` gives no number against the design run: the end, the param it
   *  sets, and the expression, as the sheet writes it. */
  readonly rangeEnd?: {
    readonly name: string;
    readonly param: string;
    readonly expression: string;
  };
}

/** What a value that the tool finds has to meet in a sheet file: a law of the circuit or a line of the
 *  file. A result has the names that the sheet of the value uses, such as `out` and `bias.M1`. */
export type Law =
  /** The voltage from the first node to the second is the V_GS of a transistor, or what a resistor drops. A
   *  node is empty for ground. `sign` is -1 where the relation has the two the other way round. */
  | {
      readonly kind: 'gate' | 'drop';
      readonly part: string;
      readonly nodes: readonly [string, string];
      readonly sign: 1 | -1;
    }
  /** Kirchhoff's current law for these parts, as a ratio that is one or as a sum that is zero. `node` is the
   *  node where they meet, and it is absent where the balances of several nodes are read together. For a
   *  ratio, `into` says whether it has the current that arrives over the one that leaves, or the reverse. It
   *  is absent where the ratio is neither. */
  | {
      readonly kind: 'currents';
      readonly parts: readonly string[];
      readonly node?: string;
      readonly into?: boolean;
    }
  /** Two expressions that a line of the file makes equal, as the file writes them, the path of the sheet
   *  with that line, and their unit where the names in them have one. `isRatio` says that the relation has
   *  the first one over the second. */
  | {
      readonly kind: 'line';
      readonly path: string;
      readonly left: string;
      readonly right: string;
      readonly unit?: string;
      readonly isRatio?: true;
    };

/** The relation a search drives to zero, `lhs - (rhs)`, and the names each side reads directly. */
export interface RelationData {
  /** What the relation says of the circuit. */
  readonly law: Law;
  readonly lhs: string;
  readonly rhs: string;
  readonly reads: { readonly lhs: readonly string[]; readonly rhs: readonly string[] };
  /** The unit both sides are in, where the code that writes the record knows it. */
  readonly unit?: string;
  /** That the right side reads only values the designer types, and so stays the same at every
   *  value of the unknown. Absent where it may move with it. */
  readonly rhsFixed?: true;
}

/** One end of a stretch a search read: the unknown there and each side of the relation, and,
 *  where the end was stepped in from the end of the range because the relation does not evaluate
 *  beyond it, the evaluation's own words for why. */
export interface SearchEnd {
  readonly x: number;
  readonly lhs: number;
  readonly rhs: number;
  readonly stepped?: string;
  /** The item `stepped` is about, where the evaluation names it (a device not sized there). */
  readonly steppedBy?: ItemRef;
  /** Where the end was stepped in because a device was read beyond its table: that read. */
  readonly steppedOutside?: OutsideTable;
  /** Each read beyond a table at the end of the range itself. */
  readonly needs?: readonly OutsideTable[];
  /** Where it was stepped in for anything else: the first item that failed at the point that did
   *  not evaluate, with its cause. */
  readonly steppedCause?: Cause;
}

/** One solved param as a failed search reports it: where it is, whether it is a held param, the
 *  unit its values are quoted in, its relation, the range it may be searched in (SolveRange, with
 *  where it came from), and the stretch this search ran over (`searched`: the author's range, or a
 *  stage of it). Where other members of its set stood while it was searched, `given` names them
 *  with their values. */
export interface SearchData {
  readonly path: readonly string[];
  readonly unknown: string;
  readonly unit?: string;
  readonly relation: RelationData;
  readonly range: SolveRange;
  readonly searched: readonly [number, number];
  /** Which range the stretch searched is: the search range the sheet states (`sheet`), the range
   *  the circuit allows a wire's level, searched after the sheet's held no root (`physical`), or
   *  the lengths a device's table holds (`table`). */
  readonly stage: 'sheet' | 'physical' | 'table';
  /** For a member of a set of searches that read each other, which failed where the engine held
   *  the others (`given`): every member of the set. Its failure shows nothing about the set. */
  readonly set?: readonly SearchData[];
  readonly given?: readonly {
    readonly name: string;
    readonly value: number;
    readonly unit?: string;
    /** The member was still at the simplified circuit's value it started from. */
    readonly start?: 'simplified';
  }[];
  /** The circuit the search ran on, where it is not the full circuit: the simplified circuit, read
   *  under the simplifications the sheet declares (see SimplifiedReport). */
  readonly circuit?: 'simplified';
  /** For a member of a set that failed: the simplifications the engine evaluates under which the
   *  structural analysis finds every member of the set alone. Named only, never applied. */
  readonly separatedBy?: readonly string[];
  /** The simplifications the sheet the search belongs to already declares, where it declares any:
   *  what a fix must not ask the designer to declare again. */
  readonly declared?: readonly string[];
  /** For a search that found no crossing: which way its relation moves in the unknown across the
   *  stretch, shown with the table checks it rests on, or not shown with the first reason (see
   *  noSolutionCause). Absent where the engine did not look. */
  readonly direction?: ProofDirection;
  /** The required values that it has to agree with (heldIn). */
  readonly held?: readonly HeldValue[];
  /** For a node voltage of a circuit with fixed sizes: only output resistances hold it (isDrainsOnly). */
  readonly needsFeedback?: true;
}

/** What a search that found no solution read: the two ends of the stretch it searched, and how it ended. There is no sign
 *  change across the stretch (`sign`), or the relation reads the same at both ends and the middle (`flat`). A bracket
 *  can close `at` a point where the relation still reads `lhs - rhs` far beyond the `band` its slope allows (`step`).
 *  The relation of a length can hold only between the two stored lengths `ends` (`between-lengths`). */
export interface NoSolutionRead {
  readonly ends: readonly [SearchEnd, SearchEnd];
  /** The points between the two ends that the search of a typed range read too, the lowest first. For the
   *  range that the circuit allows, it is the one where the relation is closest to zero. Absent where an end
   *  is closest, or where only the ends were read. */
  readonly between?: readonly SearchEnd[];
  /** The changes that make the miss smaller where the search came closest, for a search that is shown to have no
   *  solution or that ends at a V_GS past its table. Absent where none has a known sign (helpsAt). */
  readonly helps?: readonly Helps[];
  /** For Kirchhoff's current law at a node: the current of each part there, where the search came closest. */
  readonly flows?: readonly FlowAt[];
  readonly ended:
    | { readonly kind: 'sign' }
    | { readonly kind: 'step'; readonly at: SearchEnd; readonly band: number }
    | { readonly kind: 'between-lengths' }
    | { readonly kind: 'flat' };
}

/** A search over the range the circuit allows, where the relation is shown to have no root (see
 *  noSolutionCause). `direction` holds how that was shown. */
export type NoSolutionData = SearchData & NoSolutionRead;

/** A search that found no crossing and proved nothing: why it is not a proof. An end not read
 *  comes first. `direction` names the reason where the engine looked. */
export interface NoCrossingData extends SearchData, NoSolutionRead {
  readonly notProof: 'not-monotonic' | 'end-not-read';
  readonly endsRead: boolean;
}

/** A search in a range the author stated (or the lengths a table holds) with no root in it. */
export interface NoneInRangeData extends SearchData, NoSolutionRead {
  readonly endsRead: boolean;
}

/** A point a search tried where its relation gave no number: the value of the unknown, the
 *  evaluation's own words, and every item that failed there with its cause (a device read beyond
 *  its table among them, as `outside-table`). A requirement that fails stops nothing, so it is not
 *  one of them. */
export interface UnevaluablePoint {
  readonly x: number;
  readonly reason: string;
  readonly failed: readonly { readonly ref: ItemRef; readonly cause: Cause }[];
}

/** Where a search found its relation giving no number: nowhere in its stretch (`points`: its low
 *  end, its middle and its high end, the three it tries before it stops); at one point only (with
 *  the ends stepped in from); or across the crossing, which lies `between` two points where the
 *  points tried do not evaluate (`points`: the three of its last step — the point inside the
 *  bracket, and the last point that gave no number on each side of it). */
export type UnevaluableAt =
  | {
      readonly where: 'nowhere';
      readonly points: readonly UnevaluablePoint[];
    }
  | {
      readonly where: 'one-point';
      readonly end: SearchEnd;
      readonly stepped: readonly SearchStep[];
    }
  | {
      readonly where: 'crossing';
      readonly ends: readonly [SearchEnd, SearchEnd];
      readonly between: readonly [number, number];
      readonly reason: string;
      readonly points: readonly UnevaluablePoint[];
    };

/** The output of a feedback loop while its input stays at one voltage. */
export interface OpenLoop {
  readonly input: number;
  readonly output: number;
}

/** A value that a sheet requires of its circuit, such as `V(out)` or `M5.id`. */
export interface HeldValue {
  readonly path: readonly string[];
  readonly name: string;
  /** Absent where the sheet requires no number, such as that two voltages are equal. */
  readonly value?: number;
  /** The name of the other value, where the sheet requires that the two are equal. */
  readonly equals?: string;
  readonly unit?: string;
  /** The input that a feedback loop moves to hold it. */
  readonly by?: string;
  /** The voltage with that input at the lowest and at the highest voltage of the sources. */
  readonly atEnds?: readonly [OpenLoop, OpenLoop];
  /** The value nearest to it that the circuit gives, where it misses this one by less than the error of the tables.
   *  The requirements are judged there. Null where they could not be calculated beside it, and absent where that
   *  was not tried. */
  readonly nearest?: number | null;
  /** The ends of the limits of inputs that keep a nearer voltage out. */
  readonly inputs?: readonly InputEnd[];
}

/** The required values without which the circuit can have an operating point, although it has none with them. The
 *  sheet has known sizes then, so the circuit does not depend on what is required of it. */
export const heldIn = (c: Cause): readonly HeldValue[] => (canHold(c) ? (c.data.held ?? []) : []);

/** Whether an item says that a design misses the values that it requires by less than the error of the tables, and
 *  nothing says yet what its other requirements do beside them. */
export const isToJudgeBeside = (i: Item): i is Extract<Item, { readonly status: 'failed' }> =>
  i.status === 'failed' &&
  isWithinTableError(i.cause) &&
  heldIn(i.cause).some(({ nearest }) => nearest === undefined);

/** Whether such an item says how far the circuit goes towards the required value. */
export const isJudgedBeside = (i: Item): i is Extract<Item, { readonly status: 'failed' }> =>
  i.status === 'failed' && heldIn(i.cause).some(({ nearest }) => nearest !== undefined);

/** Such an item before its other requirements were judged beside the required value. */
export function beforeJudged(i: Item): Item {
  if (!isJudgedBeside(i)) return i;
  const held = heldIn(i.cause).map(({ nearest: _, inputs: __, ...h }) => h);
  return { ...i, cause: withHeld(i.cause, held) };
}

/** Whether a requirement can decide a verdict and does not hold at a point that is no operating point: it has no
 *  number, or it fails with one that no design has. */
export const isOpenBeside = (i: Item): boolean =>
  i.kind === 'requirement' &&
  (i.status === 'withheld' || i.status === 'failed') &&
  !decidesNothing(i);

/** The causes that can say that a circuit has no operating point. */
type NoPointCause = Extract<
  Cause,
  { kind: 'no-point' | 'no-solution' | 'no-crossing' | 'impossible' | 'fails' }
>;

const canHold = (c: Cause): c is NoPointCause =>
  c.kind === 'no-point' ||
  c.kind === 'no-solution' ||
  c.kind === 'no-crossing' ||
  c.kind === 'impossible' ||
  c.kind === 'fails';

/** Such a cause with the required values that it rests on (heldIn). */
export const withHeld = (c: Cause, held: readonly HeldValue[]): Cause =>
  canHold(c) ? ({ ...c, data: { ...c.data, held } } as NoPointCause) : c;

/** Whether a proof is about the voltages that the designer states for an input, and not about all of them. */
export const isInLimit = ({
  range,
  direction,
}: Pick<NoSolutionData, 'range' | 'direction'>): boolean =>
  !!direction?.shown && !!range.wiring?.limit;

/** What a proof leaves out because a transistor would only be outside its region. The circuit can have an operating point
 *  there. */
export const inRegionsOf = ({
  direction,
}: {
  readonly direction?: ProofDirection;
}): InRegions | undefined => (direction?.shown ? direction.inRegions : undefined);

/** Node voltages of a circuit with fixed sizes that depend on one another, and for which no values together satisfy
 *  Kirchhoff's current law. Every value in `range` was tried. */
export interface NoPointData {
  readonly members: readonly (Pick<SearchData, 'path' | 'unknown' | 'needsFeedback'> &
    Partial<Pick<SearchData, 'searched' | 'unit' | 'range'>>)[];
  /** The transistors whose width was open too, with the widths that were tried [m]. */
  readonly widths?: SearchedWidths;
  /** Whether this holds with the error of the tables too. Absent where it was not compared with it. */
  readonly direction?: NoPointDirection;
  readonly range?: readonly [number, number];
  /** The required values that these node voltages have to agree with (heldIn). */
  readonly held?: readonly HeldValue[];
  /** The voltages of the only operating point that lie past the range, and the ideal current source that would have
   *  less than 0 V there. */
  readonly past?: {
    readonly values: readonly {
      readonly path: readonly string[];
      readonly name: string;
      readonly value: number;
    }[];
    readonly source: { readonly path: readonly string[]; readonly name: string };
  };
  /** There is none where each transistor is inside its table. This voltage of a transistor lies outside its table
   *  at a place where a solution is not ruled out. */
  readonly outside?: OutsideTable;
  /** Where a solution can lie all the same, because the tool did not search there. */
  readonly notSearched?: UntriedReason;
  /** The table of a transistor does not reach this value beside another one that the circuit has to meet too. */
  readonly unreached?: OutsideTableData;
  /** Another part of the circuit has its voltages. */
  readonly othersFound?: true;
  /** The currents at the only node of `members`. */
  readonly closest?: ClosestBalance;
}

/** Node voltages that are not the same at every operating point of a circuit with fixed sizes, where nothing says
 *  which of these points is meant. */
export interface SeveralPointsData extends PointsStanding {
  /** The voltages that the circuit can have several values of. */
  readonly members: readonly Pick<SearchData, 'path' | 'unknown'>[];
  /** How many operating points the circuit has, or how many were found. */
  readonly points: number;
  /** The voltage of the first of `members` [V] at the only point at which everything holds, where the sheet has the
   *  numbers of another one. */
  readonly onlyAt?: number;
  /** The voltages for which not every value could be tried (isUntried). */
  readonly untried?: readonly Pick<SearchData, 'path' | 'unknown'>[];
  /** Sizes follow from them, so another value of them is another design (Untried.isOfSizes). */
  readonly isOfSizes?: true;
  /** The voltage of a transistor that lies outside its table at a place where another operating point is not ruled
   *  out, if nothing else keeps the tool from trying every value. */
  readonly outside?: OutsideTable;
  /** The sheet still has its numbers, at the only operating point that was found or at the one at which its sizes
   *  were found. */
  readonly hasNumbers?: true;
  /** The sheet has its numbers at the only point at which everything holds. This is another one, which misses that
   *  by less than the error of the tables. */
  readonly near?: NearPoint;
  /** The first of the members is an input. Its voltage was found outside its limit, and one inside is not ruled out. */
  readonly pastLimit?: PastLimit;
}

/** The voltage of an input outside its limit [V], with what gives it. */
export interface PastLimit extends Pick<OutsideRangeData, 'law'> {
  readonly volts: number;
  readonly limit: Limits;
  /** The tables hold no voltage inside, and their error allows this one [V]: what the design then misses, by less than
   *  the error. */
  readonly near?: { readonly volts: number } & Pick<
    FailsData,
    'text' | 'rhs' | 'margin' | 'tableError'
  >;
}

/** Several operating points of which one is a near one. */
export type WithNearPoint = SeveralPointsData & Required<Pick<SeveralPointsData, 'near'>>;

/** An operating point that the tables cannot tell from one at which everything holds. */
export interface NearPoint {
  /** Its place in the list of the operating points. */
  readonly point: number;
  /** The voltage of the first of the members there [V]. */
  readonly at: number;
  /** What misses there, each with its error. */
  readonly misses: Verdict['failed'];
}

/** That a circuit with fixed sizes has no operating point with the error of the tables, or that this error can give
 *  it one. With a `gap`, the error was not compared. */
export type NoPointDirection =
  | Extract<ProofDirection, { shown: true }>
  | { readonly shown: false; readonly reason: TableErrorReason };

/**
 * Searches that did not settle, and why. A search records only the last two: its set still moved
 * after the fixed passes, or the final check found a relation off. The first two are kept for the
 * words today's fields carry, which the old message builders write from them:
 *  - `unevaluable`: nothing of the stretch evaluates (`reason`: why at its low end); or only one
 *    point of it does (`only`, with the ends stepped in from); or the sign changes across it but
 *    the crossing lies `between` two points where the points tried do not evaluate;
 *  - `member`: a member of a set failed where the others stood (`failure`: its own cause);
 *  - `sweeps`: the set still moved after `sweeps` sweeps, the last by `moved`, or moved so far that
 *    the member `lost` found nothing in the next one;
 *  - `verification`: read from the final evaluation, the relations of `off` were outside their
 *    tolerance (`tolRel` of each one's range, or of its value where `ofValue`, by its slope).
 */
export interface DidNotSettleData {
  readonly members: readonly SearchData[];
  readonly simplifications: readonly string[];
  /** The simplifications the sheet already declares, where it declares any (see
   *  SearchData.declared). */
  readonly declared?: readonly string[];
  readonly why:
    | { readonly kind: 'unevaluable'; readonly at: UnevaluableAt }
    | { readonly kind: 'member'; readonly failure: Cause }
    | {
        readonly kind: 'sweeps';
        readonly sweeps: number;
        /** The member that moved most in the last sweep, relative to its own range. */
        readonly moved: { readonly name: string; readonly by: number };
        /** How far every member moved in the last sweep, in document order. */
        readonly moves: readonly { readonly name: string; readonly by: number }[];
        /** The member that found nothing after those sweeps, beside the values that the others had
         *  moved to. It had a solution in each of the sweeps. */
        readonly lost?: string;
      }
    | {
        readonly kind: 'verification';
        readonly tolRel: number;
        readonly off: readonly {
          readonly name: string;
          readonly lhs?: number;
          readonly rhs?: number;
          readonly tolerance: number;
          /** The tolerance is `tolRel` of the param's value, which is smaller than its range. */
          readonly ofValue?: true;
        }[];
      };
}

/** An end of a search stepped in from the end of the range, for why. */
export interface SearchStep {
  readonly side: 'below' | 'above';
  readonly x: number;
  readonly reason: string;
  readonly by?: ItemRef;
}

/** A search stopped by a limit: the evaluations the whole tree may spend, or the probes one search
 *  may take. */
export interface LimitData {
  readonly members: readonly SearchData[];
  /** The number of calculations, the number of trial values of one search, or the number of parts of the ranges of
   *  values that are found together. These can also not be searched for, because a statement can't be read over a range
   *  (`statement`), or they were found and the sheet has no numbers there (`landing`). */
  readonly limit: 'evaluations' | 'probes' | 'ranges' | 'statement' | 'landing';
  readonly count?: number;
  /** For `statement`: the expression that can't be read over a range, where it is one. */
  readonly expr?: string;
  /** For `statement`: the lengths among the members, where there are several. The tool finds one length at a time. */
  readonly lengths?: readonly SearchData[];
  /** For `landing`: the value of each member that was found. */
  readonly at?: readonly number[];
  /** For values that are found together: what stops the calculation of the circuit at some values in
   *  their ranges, with the value of each member there. For `landing`, it is at the values that were found. */
  readonly stop?: { readonly at: readonly number[]; readonly ref: ItemRef; readonly cause: Cause };
  /** For values that are found together: the simplifications under which they no longer depend on one another, and
   *  those that the sheet already declares. */
  readonly separatedBy?: readonly string[];
  readonly declared?: readonly string[];
  /** For a member of a set: the set it was searched in, which its message names. `members[0]` is
   *  the member whose search the limit stopped. */
  readonly set?: readonly SearchData[];
  /** For the probe limit: the ends of the stretch the search had bracketed. */
  readonly ends?: readonly [SearchEnd, SearchEnd];
}

/** A value that the designer typed, named from the top sheet as a line of a sheet file names it, such as
 *  `M1.id` or `amp.I_tail`. */
export interface TypedValue {
  readonly name: string;
  readonly value: number;
  readonly unit?: string;
}

/** A choice outside its range, which holds the values that the designer accepts (SheetVar.range). The circuit
 *  has the value that was found, so its number stays. */
export interface OutsideRangeData {
  /** Absent where no value was found. */
  readonly value?: number;
  readonly unit?: string;
  /** The end of the range that the value misses. */
  readonly end: 'min' | 'max';
  readonly limit: number;
  /** The node that gives the limit of an input, a supply or ground. Absent where the designer typed the limit. */
  readonly supply?: string;
  /** Each end of the limit of an input that is stated. Absent for any other value. */
  readonly within?: Limits;
  /** The range from this limit to the end of the tables, where no other value was found. Absent where the other end of
   *  the range is stated too. */
  readonly searched?: readonly [number, number];
  /** The line or the law of the circuit that gives the value. */
  readonly law?: Law;
  /** The sum of voltages that gives a voltage, such as `M2.vgs + V(x)`, and the values in it. */
  readonly equation?: string;
  readonly parts?: readonly Pick<CalculatedPart, 'name' | 'value' | 'unit'>[];
  /** What the value must be at least, past the high end, or at most, past the low end, where no value was found.
   *  The typed values and Kirchhoff's current law alone show it (boundsOf). */
  readonly proved?: number;
  /** The error of the tables in the value, in the design with its sizes held (borderline.ts). Absent where it
   *  was not calculated. */
  readonly tableError?: MarginError;
}

/** A value that the circuit cannot take, so no voltages and currents fit the values of the design. */
export type ImpossibleData = NegativeData | BeyondData;

/** The typed values that contradict each other, because a transistor would need a negative current with them, or
 *  a negative V_DS where its current is known to flow. The current of one that conducts both ways would have to flow
 *  against the voltages of its nodes. */
export interface NegativeData {
  readonly why: 'negative';
  /** That current or V_DS. */
  readonly value: number;
  readonly unit: 'A' | 'V';
  readonly typed: readonly TypedValue[];
  /** For a transistor that conducts both ways, the nodes that its current can only flow between. */
  readonly flows?: CurrentPath;
  /** Those that the sheet only requires (heldIn). */
  readonly held?: readonly HeldValue[];
  /** The circuit that needs it, where it is not the full circuit (SearchData.circuit). */
  readonly circuit?: 'simplified';
}

/** The voltage of a node that follows from other values, and that the circuit cannot take. */
export interface BeyondData {
  readonly why: 'wiring';
  readonly node: NodeBeyond;
  /** The end of what the node can take that its voltage misses. */
  readonly limit: number;
  /** The error of the tables in that voltage, where the miss is smaller. The tables then do not decide. */
  readonly tableError?: MarginError;
  /** The required values that it follows from (heldIn). */
  readonly held?: readonly HeldValue[];
  /** The circuit that needs it, where it is not the full circuit (SearchData.circuit). */
  readonly circuit?: 'simplified';
}

/** A node whose voltage lies outside the range that the transistors and current sources on it allow. */
export interface NodeBeyond extends NodeInRange {
  readonly from: VoltageFrom;
  /** The typed quantities that take the voltage of the node past the limit, each with its transistor. */
  readonly takes?: SourceRead['takes'];
  /** Where most of the error of the tables comes from, where a transistor behind the voltage is read between
   *  two stored lengths. */
  readonly source?: ErrorSource;
  /** A transistor whose current has a value as its line draws it, while the circuit can only pass it the other
   *  way. */
  readonly exchanged?: TurnedDevice;
}

/** A requirement that does not hold: its two sides, the margin, and whether it is hard. */
export interface FailsData {
  /** The two sides as the sheet writes them, and how they compare. */
  readonly text: { readonly lhs: string; readonly op: CheckOp; readonly rhs: string };
  readonly lhs: number;
  readonly rhs: number;
  readonly margin: number;
  readonly marginPct: number;
  /** For `==`, how far the left side is above the right one (CheckMargin.above), and the tolerance in percent. */
  readonly above?: number;
  readonly tolPct?: number;
  readonly hard: boolean;
  /** The unit of the two sides, where the sheet declares one for a name either side is. */
  readonly unit?: string;
  /** For the check of a region requirement: the region. Its left side is the magnitude of the
   *  device's drain-source voltage, its right side the device's vdsat, both in volts. */
  readonly region?: Region;
  /** The sheet states no region for the device, so `region` is the default one, saturation. */
  readonly regionByDefault?: true;
  /** The transistor has no current, so it isn't saturated: the node where the circuit has no load for it. */
  readonly needsLoadAt?: string;
  /** The check is that of the smallest width: its left side is the width of the device, its right
   *  side the smallest width of its table, in metres. */
  readonly minWidth?: true;
  /** The check is a least headroom: its left side is the headroom of this transistor, by its path from
   *  the sheet that holds the check, and its right side the limit, both in volts. */
  readonly transistor?: string;
  /** The check is that an ideal current source has at least 0 V across it: its left side is the voltage of
   *  the node that has to be the higher one, its right side that of the other node. */
  readonly currentSource?: SourceRead;
  /** The required values that this proves impossible, for such a source (heldIn). */
  readonly held?: readonly HeldValue[];
  /** The error of the margin, from the reads of the tables between their stored points (borderline.ts).
   *  Absent where it was not calculated. */
  readonly tableError?: MarginError;
  /** The design has no operating point with this value, which it requires. The numbers here are those with the
   *  nearest one that the circuit gives (HeldValue.nearest). They are none of the design. */
  readonly at?: HeldValue;
  /** The circuit that it is about, where that is not the full circuit (SearchData.circuit). */
  readonly circuit?: 'simplified';
}

/** A transistor whose current has the other direction at an end of an operating range than at the design point. The
 *  sheet draws it for one direction only, so it has no design at that end. */
export interface CurrentTurn {
  /** The transistor, by its path. */
  readonly device: string;
  /** The nodes that its current flows between at that end. */
  readonly flows: CurrentPath;
  /** The value from outside at which it turns on the way from the design point: `at` one value, or `between` two
   *  calculated ones, the lower one first, where the sheet could not be calculated between them. Where several
   *  values are at an end together, no single one makes the current turn, so it is `with` all of them. */
  readonly turns:
    | (OutsideValue & { readonly at: number })
    | (OutsideValue & { readonly between: readonly [number, number] })
    | { readonly with: readonly (OutsideValue & { readonly value: number })[] };
}

/** A value that the sheet gets from outside the circuit, with an operating range. */
export interface OutsideValue {
  readonly param: string;
  readonly unit?: string;
}

/** Several designs fit the sheet, and some of them were not calculated. Each one that was calculated fails, which says
 *  nothing about the others. */
export interface NotAllDesignsData {
  /** How many were calculated. */
  readonly tried: number;
  /** A transistor that has others with the same typed quantities, by its path, and the quantity that tells these apart.
   *  Absent where none is known. */
  readonly choose?: { readonly device: string; readonly by: 'gm_id' | 'vgs' };
}

/** The closed list of causes, each with its data. */
export type Cause =
  | { readonly kind: 'not-read'; readonly data: NotReadData }
  | { readonly kind: 'not-supported'; readonly data: Readonly<Record<string, never>> }
  | { readonly kind: 'not-determined'; readonly data: NotDeterminedData }
  | { readonly kind: 'outside-table'; readonly data: OutsideTableData }
  | { readonly kind: 'exchanged'; readonly data: AgainstPath }
  | { readonly kind: 'turns-round'; readonly data: readonly CurrentTurn[] }
  | { readonly kind: 'cannot-evaluate'; readonly data: CannotEvaluateData }
  | { readonly kind: 'no-solution'; readonly data: NoSolutionData }
  | { readonly kind: 'no-crossing'; readonly data: NoCrossingData }
  | { readonly kind: 'none-in-range'; readonly data: NoneInRangeData }
  | { readonly kind: 'no-point'; readonly data: NoPointData }
  | { readonly kind: 'several-points'; readonly data: SeveralPointsData }
  | { readonly kind: 'not-all-designs'; readonly data: NotAllDesignsData }
  | { readonly kind: 'did-not-settle'; readonly data: DidNotSettleData }
  | { readonly kind: 'limit'; readonly data: LimitData }
  | { readonly kind: 'outside-range'; readonly data: OutsideRangeData }
  | { readonly kind: 'impossible'; readonly data: ImpossibleData }
  | { readonly kind: 'fails'; readonly data: FailsData };

export type CauseName = Cause['kind'];

/** Every cause, in the order the definition lists them. */
export const CAUSES: readonly CauseName[] = [
  'not-read',
  'not-supported',
  'not-determined',
  'outside-table',
  'exchanged',
  'turns-round',
  'cannot-evaluate',
  'no-solution',
  'no-crossing',
  'none-in-range',
  'no-point',
  'several-points',
  'not-all-designs',
  'did-not-settle',
  'limit',
  'outside-range',
  'impossible',
  'fails',
];

/** The kinds of item each cause may occur on. A cause on any other kind is a defect in the code
 *  that produced it (see causeFits). */
export const OCCURS_ON: { readonly [C in CauseName]: readonly ItemKind[] } = {
  // A sheet that is not read at all, or one entry whose field is malformed on a sheet that is
  // still read and evaluated (the entry named by the finding).
  'not-read': ['sheet', 'value', 'transistor', 'search', 'requirement'],
  // The part says which it is by its name. Its currents are not known, so the balance of each of its
  // nodes states nothing, and what only that balance gives is withheld on the part.
  'not-supported': ['part'],
  // On the sheet, or on a value the sheet marks as assumed that the design rests on; on the
  // transistor or the selector a finding of the netlist check names; and on a solved param whose own
  // relation does not read it, which validation and the solve both refuse on its item.
  'not-determined': ['sheet', 'value', 'transistor', 'search'],
  'outside-table': ['transistor'],
  // The current of the transistor flows against its line.
  exchanged: ['transistor'],
  // At an end of an operating range, on each item that has no result because a current turns round on the way.
  'turns-round': ['transistor', 'search'],
  // A block's sheet that is not evaluated because a value its parent sets gives no number.
  'cannot-evaluate': ['sheet', 'value', 'transistor', 'requirement', 'search'],
  'no-solution': ['search'],
  'no-crossing': ['search'],
  'none-in-range': ['search'],
  // On a value, that the circuit can't give what the sheet requires of it.
  'no-point': ['search', 'value'],
  'several-points': ['search'],
  // In place of the cause of a miss, where a design that was not calculated can be without it (Status.openBy).
  'not-all-designs': ['value', 'transistor', 'search', 'requirement'],
  'did-not-settle': ['search'],
  limit: ['search'],
  'outside-range': ['value', 'search'],
  // On a transistor, that the typed values contradict each other. On a value, the voltage of a node.
  impossible: ['value', 'transistor'],
  // On a value, that a typed value does not hold at another operating point of the circuit (ListedPoint.toCompare).
  fails: ['requirement', 'value'],
};

/** Whether a cause may occur on an item of this kind (OCCURS_ON). */
export const causeFits = (kind: ItemKind, c: Cause): boolean => OCCURS_ON[c.kind].includes(kind);

// ── Items ─────────────────────────────────────────────────────────────────────────────────────

/** A quantity computed by a fallback definition: the quantity, the column the table lacks, and the
 *  form that was used. */
export interface Fallback {
  readonly quantity: string;
  readonly missing: readonly string[];
  readonly form: string;
}

/** What an item that is ok carries. A value or a transistor: the quantities computed by a fallback. A
 *  search: where it landed, the range and where it came from, whether the root lay in the range
 *  searched first, and whether it was found by repeated searches and verified. A requirement: its
 *  sides, its margin, whether the margin is narrow, and whether it sits exactly on its limit. The sheet:
 *  whether another operating point can still leave its verdict open. */
export type Attributes =
  | {
      readonly kind: 'sheet';
      /** Another operating point is not compared with the error of the tables yet (ListedPoint.toCompare). */
      readonly toCompare?: true;
    }
  | { readonly kind: 'value' | 'transistor'; readonly fallbacks?: readonly Fallback[] }
  | {
      readonly kind: 'search';
      readonly value: number;
      readonly range: SolveRange;
      readonly inFirstRange: boolean;
      /** The other values that it depends on and that were found together with it. Absent where it was found
       *  by a search of its own. */
      readonly foundWith?: readonly string[];
    }
  | {
      readonly kind: 'requirement';
      readonly lhs: number;
      readonly rhs: number;
      readonly margin: number;
      readonly marginPct: number;
      readonly narrow: boolean;
      readonly onLimit: boolean;
      readonly hard: boolean;
    };

/** One item's status. A withheld item names the failed items it depends on, nearest first.
 *  `advisory` marks an item that is not ok and decides nothing: an advisory requirement, an
 *  equation that only advisory requirements read, or an equation withheld only on such equations
 *  (markAdvisory in items.ts). `openBy` marks a miss at the only operating point that was found, where
 *  another point can meet the item. It says why that is not known, and the miss decides nothing. */
export type Status =
  | { readonly status: 'ok'; readonly attributes?: Attributes }
  | {
      readonly status: 'failed';
      readonly cause: Cause;
      readonly advisory?: true;
      readonly openBy?: Cause;
    }
  | { readonly status: 'withheld'; readonly on: readonly WithheldOn[]; readonly advisory?: true };

export type Item = ItemRef & Status;

/** A failed item a withheld one depends on, with the kind of its cause, and with why its device
 *  gives no table where that is the cause (NotReadData.device). `unfound` where it is a value of a sheet
 *  file, and no value was found for it. */
export type WithheldOn =
  | (ItemRef & {
      readonly cause: CauseName;
      readonly device?: UnresolvedDevice;
      readonly unfound?: true;
      /** Where a sheet file does not determine the item: what it waits for (SheetResult.waitsFor). */
      readonly blockers?: readonly Blocker[];
      /** `run` in the list of a block, where the item is outside the block. It then has its name in the
       *  list of the run, from the top sheet. */
      readonly frame?: 'run';
    })
  /** An item of the parent sheet, named as the parent names it: a block that is not evaluated
   *  waits on what its parent did not give it. Its cause is read in the parent's list, which
   *  resolves the reference; the block's own list carries none. */
  | (ItemRef & {
      readonly frame: 'parent';
      readonly cause?: undefined;
      readonly blockers?: readonly Blocker[];
      /** The item outside the block that it follows from, by its full name in the top sheet. The list of
       *  the sheet that holds that item resolves the reference by it. */
      readonly from?: string;
      /** The block's own params whose value from the parent gives no number. */
      readonly inputs?: readonly string[];
    })
  /** An item of the design point's list, named as that list names it, with the kind of its cause:
   *  a range end that is not calculated waits on the design point, which gives no design. A
   *  pointer only; the item's own data is read in the design point's list. */
  | (ItemRef & {
      readonly frame: 'design';
      readonly cause: CauseName;
      readonly device?: UnresolvedDevice;
      readonly unfound?: true;
      readonly blockers?: undefined;
    });

/** The pointer that an item waiting on a failed one keeps. */
export const pointerTo = (
  f: ItemRef & { readonly cause: Cause },
): ItemRef & {
  readonly cause: CauseName;
  readonly device?: UnresolvedDevice;
  readonly unfound?: true;
} => {
  const device = f.cause.kind === 'not-read' ? f.cause.data.device?.problem : undefined;
  return {
    kind: f.kind,
    path: f.path,
    name: f.name,
    cause: f.cause.kind,
    ...(device ? { device } : {}),
    ...(isUnfound(f.cause) ? { unfound: true as const } : {}),
  };
};

/** Whether a value of a sheet file was not found: nothing says what it is, or its search failed. */
const isUnfound = (c: Cause): boolean => {
  if (c.kind === 'not-determined') return c.data.why === 'not-found';
  return (
    c.kind === 'no-solution' ||
    c.kind === 'no-crossing' ||
    c.kind === 'none-in-range' ||
    c.kind === 'no-point' ||
    c.kind === 'several-points' ||
    c.kind === 'did-not-settle' ||
    c.kind === 'limit' ||
    (c.kind === 'cannot-evaluate' && c.data.unevaluable !== undefined)
  );
};

// ── Mapping today's search outcomes to causes, in one place ───────────────────────────────────

/**
 * The cause of a search that found no solution in what it searched, from its data — where its
 * range came from (`range.from`) and how the search ended — whether both ends of the stretch read
 * the design, and what is shown of its roots where the engine looked (`direction`, see proof.ts). The
 * one place that decides whether a failed search is proved.
 *
 * "No solution (proved)" needs all of these. The search covered the whole range that the wiring allows,
 * and the relation has no sign change there. The relation is also shown to have no root in that range, or
 * only roots where a transistor is outside a region that it must be in. Anything less is "no solution
 * found (not proved)", undetermined, and names the first condition that failed.
 */
export function noSolutionCause(
  data: SearchData & NoSolutionRead,
  endsRead: boolean,
  direction?: ProofDirection,
): Cause {
  // In a stated range, no solution there only where both its ends were read: a search that
  // stopped short of an end did not look at what lies between.
  if (data.range.from !== 'wiring' && data.ended.kind === 'sign' && endsRead)
    return { kind: 'none-in-range', data: { ...data, endsRead } };
  const looked = direction ? { direction } : {};
  if (
    data.range.from === 'wiring' &&
    data.stage === 'physical' &&
    data.ended.kind === 'sign' &&
    direction?.shown
  )
    return { kind: 'no-solution', data: { ...data, ...looked } };
  // Over the circuit's own range with no proof, an end not read, a step across the target, or a
  // relation that singles out no value, in a range of any source: no crossing, and nothing proved.
  return {
    kind: 'no-crossing',
    data: { ...data, ...looked, endsRead, notProof: endsRead ? 'not-monotonic' : 'end-not-read' },
  };
}

/** The set a failed member of a set of searches was one of, where its cause records one. A limit
 *  of the calculations carries its set too, but as the set's own failure, not a member's. */
export function setOf(c: Cause): readonly SearchData[] | undefined {
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return c.data.set;
    case 'cannot-evaluate':
      return c.data.unevaluable?.set;
    case 'limit':
      return c.data.limit === 'probes' ? c.data.set : undefined;
    default:
      return undefined;
  }
}

/** The search a failed member's cause is about. */
export function memberOf(c: Cause): string | undefined {
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return c.data.unknown;
    case 'cannot-evaluate':
      return c.data.unevaluable?.member.unknown;
    case 'limit':
      return c.data.members[0]?.unknown;
    default:
      return undefined;
  }
}

/** A member's own cause with its set recorded, where the cause can carry one. */
export function withSet(
  c: Cause,
  set: readonly SearchData[],
  separatedBy: readonly string[] = [],
  declared: readonly string[] = [],
): Cause | undefined {
  const by = {
    ...(separatedBy.length ? { separatedBy } : {}),
    ...(declared.length ? { declared } : {}),
  };
  switch (c.kind) {
    case 'no-solution':
      return { kind: c.kind, data: { ...c.data, set, ...by } };
    case 'no-crossing':
      return { kind: c.kind, data: { ...c.data, set, ...by } };
    case 'none-in-range':
      return { kind: c.kind, data: { ...c.data, set, ...by } };
    case 'cannot-evaluate':
      return c.data.unevaluable
        ? {
            kind: c.kind,
            data: {
              ...c.data,
              unevaluable: {
                ...c.data.unevaluable,
                member: { ...c.data.unevaluable.member, ...by },
                set,
              },
            },
          }
        : undefined;
    case 'limit':
      return c.data.limit === 'probes' ? { kind: c.kind, data: { ...c.data, set } } : undefined;
    default:
      return undefined;
  }
}

/** A member's own cause without its set: the cause as the member's search alone wrote it. */
export function withoutSet(c: Cause): Cause {
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range': {
      const { set: _set, ...data } = c.data;
      return { kind: c.kind, data } as Cause;
    }
    case 'cannot-evaluate': {
      if (!c.data.unevaluable) return c;
      const { set: _set, ...unevaluable } = c.data.unevaluable;
      return { kind: c.kind, data: { ...c.data, unevaluable } };
    }
    case 'limit': {
      if (c.data.limit !== 'probes') return c;
      const { set: _set, ...data } = c.data;
      return { kind: c.kind, data };
    }
    default:
      return c;
  }
}

// ── The verdict ───────────────────────────────────────────────────────────────────────────────

/** The verdict of a design: at one point, over every point where it is checked, and of a block of it. */
export type DesignVerdict =
  'no-operating-point' | 'non-compliant' | 'compliant' | 'borderline' | 'undetermined';

/** The verdict of a topology: whether its circuit can meet the critical requirements with some values in the
 *  ranges of its choices. Nothing proves yet that it can't, so no topology is infeasible yet. */
export type TopologyVerdict = 'feasible' | 'borderline' | 'infeasible' | 'undetermined';

/** The word of a point that is one of many trials (RunOptions.trial). Its misses are not compared with the error
 *  of the table, so none of them reads borderline there. A proof that misses by less than that error leaves the
 *  point open. */
export const trialVerdict = <V extends string>(v: V): Exclude<V, 'borderline'> | 'undetermined' =>
  v === 'borderline' ? 'undetermined' : (v as Exclude<V, 'borderline'>);

/** An item with the name of the range end it is read at (`end`), where it is not one of the design
 *  point's list. */
export type AtEnd<R extends ItemRef = ItemRef> = R & { readonly end?: string };

/** A verdict, with the failed items it rests on: for an undetermined one, every failed item that can be more
 *  than borderline, and for every other one, the items that decide it. */
export interface Verdict extends Compared {
  readonly verdict: DesignVerdict;
  /** Each failed item the verdict rests on. */
  readonly failed: readonly AtEnd<ItemRef & { readonly cause: Cause }>[];
  /** The circuit that `failed` is about, where it is not the full circuit. The simplified circuit has no
   *  operating point, and the engine found none for the full circuit and proved nothing about it. */
  readonly circuit?: 'simplified';
  /** The advisory requirements that fail, with their numbers, where any does. They decide nothing,
   *  so a compliant design can carry them. */
  readonly missed?: readonly MissedRequirement[];
  /** The advisory requirements that give no number, where any does. They decide nothing either. */
  readonly notCalculated?: readonly AtEnd[];
}

/** An advisory requirement that fails, with its two sides and its margin. */
export type MissedRequirement = AtEnd<
  ItemRef & { readonly cause: Extract<Cause, { kind: 'fails' }> }
>;

/** Whether a verdict can still change once its misses are compared with the error of the table. */
export interface Compared {
  /** The verdict is non-compliant, and each miss that decides it still waits for that comparison: a requirement
   *  that fails, or a found value outside its range. It can still become borderline, or undetermined. Or the
   *  verdict is compliant, and the misses of another operating point wait for it. It can then become borderline. */
  readonly notCompared?: true;
}

/** One verdict over several points, with the points that decide it: none where every one complies. */
export interface VerdictOver<P> extends Compared {
  readonly verdict: DesignVerdict;
  readonly decidedBy: readonly P[];
}

/** A point of one run: the design's own point, or the range end of that name. */
export interface RunPoint {
  readonly rangeEnd?: string;
}

/** The verdict of a sheet over the points of one run (runVerdict in items.ts). It lists each item
 *  once: at the design point where that point lists it, else at the first range end that does. */
export type SheetVerdict = Verdict & VerdictOver<RunPoint>;

/**
 * Why one sample of a sweep has no numbers to measure: the failed items that its verdict rests on
 * (Verdict.failed), where none of them has its numbers. Its text is sampleReason's and stopLines' (./describe.ts).
 */
export interface SampleStop {
  readonly failed: Verdict['failed'];
  /** In a sweep that sizes the design at one condition and checks it at another: the engine gives
   *  no design where it sizes it, so it checked nothing. The items are those of that run. */
  readonly unsized?: true;
}

/** Whether a miss has the numbers of its design: a requirement that fails, or a choice that was found outside
 *  its range. A requirement can also fail beside a value that the design does not have. */
export const isMeasured = (c: Cause): boolean =>
  c.kind === 'fails' ? !c.data.at : isFoundOutside(c);

/** Why a sample whose verdict is `v` has no numbers to measure; null where it has them. The items decide, and
 *  not the word: a non-compliant sheet can have a range end without an operating point, or a choice that no
 *  value was found for. A borderline requirement has a design, and a borderline proof has none. */
export function stopOf(v: Verdict | undefined): SampleStop | null {
  if (!v || v.verdict === 'compliant') return null;
  const { verdict, failed } = v;
  const hasNumbers =
    verdict === 'non-compliant'
      ? !failed.length || failed.some((f) => isMeasured(f.cause))
      : verdict === 'borderline' &&
        failed.every((f) => isMeasured(f.cause) || isOneOfSeveral(f.cause));
  return hasNumbers ? null : { failed };
}

/** Whether a miss or a margin is smaller than the error of the table, so that the table cannot decide it. */
export const isBelowError = (by: number, error: Pick<TableError, 'error'> | undefined): boolean =>
  Math.abs(by) < (error?.error ?? 0);

/** Whether a failed item misses by less than the error of the table, so that the table cannot tell whether it
 *  holds: a requirement, a choice outside its range, the voltage of a node beyond its range, or a proof that a
 *  search has no solution. Where a part of the error is not known, a number is compared with the rest, and a
 *  proof is not compared. A designer can check a number with one simulation, and no simulation checks a proof. */
export function isWithinTableError(c: Cause): boolean {
  if (c.kind === 'fails') return isBelowError(c.data.margin, c.data.tableError);
  if (isFoundOutside(c)) return isBelowError(c.data.value - c.data.limit, c.data.tableError);
  if (c.kind === 'impossible') return c.data.why === 'wiring' && !!c.data.tableError;
  if (c.kind === 'several-points') return !!c.data.near || !!c.data.pastLimit?.near;
  const reason = openBy(c);
  return !!reason && !reason.gap && !setOf(c);
}

/** The error of the tables that leaves open whether a circuit has no solution. */
const openBy = (c: Cause): TableErrorReason | undefined =>
  (c.kind === 'no-crossing' || c.kind === 'no-point') &&
  c.data.direction?.shown === false &&
  c.data.direction.reason.kind === 'table-error'
    ? c.data.direction.reason
    : undefined;

/** Where most of the error comes from that leaves a borderline verdict open, for the first miss that names it. */
export function sourceOfMiss({ failed }: Pick<Verdict, 'failed'>): ErrorSource | undefined {
  for (const { cause: c } of failed) {
    if (!isWithinTableError(c)) continue;
    const source = 'tableError' in c.data ? c.data.tableError?.source : openBy(c)?.source;
    if (source) return source;
  }
  return undefined;
}

/** Whether a value was found outside the range of its choice. The circuit has that value, so a reader may
 *  take its number and the design that rests on it. */
export const isFoundOutside = (
  c: Cause,
): c is Extract<Cause, { kind: 'outside-range' }> & { readonly data: { readonly value: number } } =>
  c.kind === 'outside-range' && c.data.value !== undefined;

/** Whether a failed item has its number still in place, so that a reader may take it. */
const keepsNumber = (c: Cause): boolean => isFoundOutside(c) || isOneOfSeveral(c);

/** Whether a voltage has its value at the operating point of the sheet, where the circuit can have another one that
 *  meets every requirement. */
export const isOneOfSeveral = (c: Cause): boolean =>
  c.kind === 'several-points' && !!c.data.hasNumbers;

/** The kinds of item that hold a number another item reads. A requirement holds none: what it
 *  could not say is the verdict's business, and a reader of its margin reads its own status. Nor does
 *  a part that is not supported: each quantity that follows from it is withheld on its own item. */
const HOLDS_NUMBER: ReadonlySet<ItemKind> = new Set(['value', 'transistor', 'search', 'sheet']);

/** Whether an item's number is there: it is ok, or failed with a cause that leaves its number in
 *  place (keepsNumber). A value that reads a name no entry declares has none. */
export const hasNumber = (i: Item): boolean =>
  i.status === 'ok' || (i.status === 'failed' && keepsNumber(i.cause));

/** Whether an item is not ok and decides nothing: an advisory requirement, or an equation that has
 *  no number only because of what advisory requirements read (Status.advisory). */
export const decidesNothing = (i: Item): boolean =>
  (i.status !== 'ok' && i.advisory === true) ||
  (i.status === 'failed' && i.cause.kind === 'fails' && !i.cause.data.hard);

/** The items whose number a run does not have: each value, device, search or sheet item that is
 *  withheld, or failed with a cause that leaves no number (hasNumber). Empty where the run is
 *  complete. An equation that only advisory requirements read is left out: the rest of the design
 *  is calculated without it. */
export const incompleteOn = (items: readonly Item[]): Item[] =>
  items.filter((i) => HOLDS_NUMBER.has(i.kind) && !hasNumber(i) && !decidesNothing(i));

/** Whether a requirement's own margin may be read: it holds, or it fails on the numbers it has. A
 *  requirement that gives no number, is not read or is withheld has no margin to show, and a miss that another
 *  operating point can meet, or one beside a value that the design misses, is not the margin of the design. The one rule every reader of a requirement's margin
 *  applies, beside the point's verdict. */
export const marginReadable = (i: Item): boolean =>
  i.kind === 'requirement' &&
  (i.status === 'ok' ||
    (i.status === 'failed' && !i.openBy && i.cause.kind === 'fails' && !i.cause.data.at));

/** Whether every number of a run is there, from its items (incompleteOn). It answers completeness,
 *  not what the design is: a run where a hard requirement fails and a search also fails reads
 *  non-compliant, and is not complete. A
 *  reader that takes numbers from a run reads this; one that takes a requirement's margin also reads
 *  the verdict and that requirement's own status. */
export const isComplete = (res: { items?: readonly Item[] }): boolean =>
  res.items !== undefined && incompleteOn(res.items).length === 0;

/** Whether an item says that another operating point still waits for the error of the tables. */
export const isToCompare = (i: Item): i is Item & { readonly status: 'ok' } =>
  i.status === 'ok' && i.attributes?.kind === 'sheet' && !!i.attributes.toCompare;

const HARDWARE: ReadonlySet<ItemKind> = new Set(['transistor', 'search', 'sheet']);

const isBesideNear = (c: Cause): boolean => c.kind === 'several-points' && !!c.data.near;

/** Whether a run has a design: every transistor, search and sheet item is ok, at every depth of the
 *  list. A value outside the range of its choice counts as ok (isFoundOutside), and so does a voltage where the design
 *  is at the only operating point that passes and another one just misses (SeveralPointsData.near). Values and
 *  requirements do not
 *  enter: a value that gives no number or a requirement that fails leaves the hardware in place, so the range
 *  ends and checked conditions still run on it. Nor does a part that is not supported: where it keeps a transistor
 *  from its size, that transistor is not ok. */
export const hasDesign = (items: readonly Item[]): boolean =>
  items.every(
    (i) =>
      !HARDWARE.has(i.kind) ||
      i.status === 'ok' ||
      (i.status === 'failed' && (isFoundOutside(i.cause) || isBesideNear(i.cause))),
  );

/** How far ahead a failed item comes in a verdict: anything the engine cannot read, then the rest, then a
 *  part that is not supported. A part has no fix on the sheet, so whatever the designer can correct comes
 *  before it. */
const rootRank = ({ cause }: { cause: Cause }): number =>
  cause.kind === 'not-read' ? 0 : cause.kind === 'not-supported' ? 2 : 1;

/** Failed items with the roots first (rootRank), the order kept within each rank. */
export const rootsFirst = <F extends ItemRef & { cause: Cause }>(fs: readonly F[]): F[] =>
  [0, 1, 2].flatMap((r) => fs.filter((f) => rootRank(f) === r));

/** The cause of a requirement that does not hold. An advisory one is failed all the same, with
 *  `hard: false`, and decides nothing (decidesNothing). */
export const failsCause = (r: {
  kind: CheckKind;
  text: { lhs: string; op: CheckOp; rhs: string };
  lhsValue: number;
  rhsValue: number;
  margin: number;
  marginPct: number;
  above?: number;
  tolPct?: number;
  unit?: string;
  region?: Region;
  regionByDefault?: true;
  needsLoadAt?: string;
  minWidth?: true;
  transistor?: string;
  currentSource?: SourceRead;
  tableError?: MarginError;
}): Cause => ({
  kind: 'fails',
  data: {
    text: r.text,
    ...(r.unit !== undefined ? { unit: r.unit } : {}),
    ...(r.region !== undefined ? { region: r.region } : {}),
    ...(r.regionByDefault ? { regionByDefault: true as const } : {}),
    ...(r.needsLoadAt !== undefined ? { needsLoadAt: r.needsLoadAt } : {}),
    ...(r.minWidth ? { minWidth: true as const } : {}),
    ...(r.transistor !== undefined ? { transistor: r.transistor } : {}),
    ...(r.currentSource !== undefined ? { currentSource: r.currentSource } : {}),
    ...(r.tableError !== undefined ? { tableError: r.tableError } : {}),
    lhs: r.lhsValue,
    rhs: r.rhsValue,
    margin: r.margin,
    marginPct: r.marginPct,
    ...(r.above !== undefined ? { above: r.above, tolPct: r.tolPct } : {}),
    hard: r.kind === 'physical' || r.kind === 'spec',
  },
});
