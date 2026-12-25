// The outcome of one evaluation as a list of items, each with one status: ok, failed with exactly
// one cause from a closed list, or withheld because it depends on items that failed. The verdict is
// read from the list by four rules. Pure data and pure functions: what a reader sees is built from
// these in one place (describe.ts), never written by the code that produces them.

import type { AxisGap, EntryProblem, NetlistAbout, NetlistProblem, OutsideTable } from '../types';
import type {
  CheckKind,
  CheckOp,
  Region,
  SizingReport,
  SolveRange,
  NodeInRange,
  SourceRead,
  VoltageFrom,
} from './types';
import type { ProofDirection } from './proof';
import type { Blocker, StructureProblem, StructureWhy } from './gate';
import type { NoNumber } from './nonumber';
import type { NoMeanings } from './structure';
import type { ErrorSource, TableError } from './tableshift';
import type { SyntaxProblem } from '../expr';

/** What an item is: the sheet itself (always the first item of a result), a value (a param or an
 *  equation), a device, a search (one solved param), a requirement (a check), or a part of the circuit
 *  that has no table and no law here. */
export type ItemKind = 'sheet' | 'value' | 'device' | 'search' | 'requirement' | 'part';

/** Where an item is: the names of the blocks from the top sheet down to the sheet that owns it
 *  (empty for the top sheet's own), and its name there — a param's or an equation's name, a
 *  check's id, a solved param's name, `givens` for a sheet's own device, a part's name, empty for the
 *  sheet. */
export interface ItemRef {
  readonly kind: ItemKind;
  readonly path: readonly string[];
  readonly name: string;
}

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
  /** The finger width of the transistor has no value yet. `candidates` are those that the device has. */
  | 'finger-open'
  /** The device has tables of several finger widths (`candidates`) and the sheet states none. */
  | 'several-fingers'
  /** The device has no table of the finger width of the transistor. `candidates` are those it has. */
  | 'finger-not-loaded';

/** The reasons that are about a finger width. */
export const isFingerProblem = (why: UnresolvedDevice): boolean =>
  why === 'finger-open' || why === 'several-fingers' || why === 'finger-not-loaded';

/** A sheet that could not be read: an unknown format, a reference that does not resolve, a field
 *  that is malformed. `message` is the reading code's own sentence (see describe.ts). */
export interface NotReadData {
  readonly why: 'format' | 'reference' | 'field';
  readonly where: string;
  readonly message: string;
  /** For a format this app does not read: the version the document declares. */
  readonly declared?: unknown;
  /** For a block whose device has no table to size on: the binding the block names, the name it is
   *  said by (the resolver's `nameOf`, else the binding), and why there is no table (the
   *  resolver's `whyNot`, else not loaded), which names the fix. */
  readonly device?: {
    readonly binding: string;
    readonly name: string;
    readonly problem: UnresolvedDevice;
    /** For `unchosen`: the devices of the declared type the block could be bound to, by name. For a
     *  finger width: those that the device has tables for, as a reader sees them. */
    readonly candidates?: readonly string[];
    /** It is a transistor of a sheet file. In an earlier format a transistor is a block. */
    readonly isTransistor?: true;
    /** For `finger-not-loaded`: the finger width [m] of the transistor. */
    readonly finger?: number;
  };
  /** For a finding whose rule the finding table does not list: that rule. */
  readonly rule?: string;
  /** For a field that is not well formed: the kind of entry it is in, as its rule knows it. */
  readonly entry?:
    | 'param'
    | 'selector'
    | 'check'
    | 'tolerance'
    | 'device'
    | 'block'
    | 'expression'
    | 'range-end'
    | 'simplification';
  /** For a field that is not well formed: the field, its value as the sheet writes it (absent
   *  where the field is missing), and for a field that maps names, the key. */
  readonly field?: {
    readonly name: string;
    readonly value?: unknown;
    readonly key?: string;
    readonly problem: EntryProblem;
    readonly refused?: string;
    readonly relation?: 'designConstraint' | 'solveFor';
  };
  /** Set where the finding came from validating the document before it was evaluated, rather
   *  than from the evaluation. */
  readonly stage?: 'validation';
}

/** A read beyond a device's table, with what sets the quantity it asked for: the value on the sheet,
 *  where that is one value the designer types, or the nodes, for a voltage between two of them. Ground
 *  is left out of the nodes, because its voltage does not change. `setAbove` counts the sheets from the
 *  device's own up to the one that holds the value, and is absent where that is its own. */
export type OutsideTableData = OutsideTable & {
  readonly setBy?: string;
  readonly setAbove?: number;
  readonly nodes?: readonly string[];
};

/** A sheet whose decisions do not determine one design: one missing, one made twice, a level it
 *  marks as assumed, or a choice given to the search with no value found for it (`not-found`).
 *  `names` are the params or wires involved. */
export interface NotDeterminedData {
  readonly why:
    | 'decision-missing'
    | 'range-missing'
    | 'decision-twice'
    | 'assumed-level'
    | 'range-outside'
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
  /** For a search range outside the range its wires permit: each range, and the wires'. */
  readonly ranges?: readonly {
    readonly name: string;
    readonly unit?: string;
    readonly search: readonly [number, number];
    readonly wires: readonly [number, number];
  }[];
  /** For a node voltage that its own relation gives beyond the range that the nodes around it permit:
   *  the value, and that range. */
  readonly beyond?: {
    readonly value: number;
    readonly unit?: string;
    readonly wires: readonly [number, number];
  };
  /** For a value that more than one statement sets: each value, and the fields that set it. */
  readonly statements?: readonly {
    readonly name: string;
    readonly fields: readonly RelationField[];
  }[];
  /** For a typed voltage that carries no class: the devices whose sizing reads it, by block path
   *  (`givens` for the sheet's own). */
  readonly sizes?: readonly string[];
  /** For findings of the netlist check: each finding, in the order raised, with its problem and
   *  the wires and devices it is about (devices by block path, `givens` for the sheet's own); for
   *  a selector, the param. */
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
  readonly why:
    'no-sweep' | 'no-bias' | 'no-column' | 'illegal-pair' | 'not-finite' | 'not-defined' | 'syntax';
  readonly name: string;
  readonly reason: string;
  /** For a requirement: which side gave no number. */
  readonly side?: 'lhs' | 'rhs' | 'both';
  /** For a check: the name each side reads that no entry declares. */
  readonly sides?: { readonly lhs?: string; readonly rhs?: string };
  /** For a name of a sheet file that reads a node or a part and that does not resolve: why, by the name. */
  readonly noMeaning?: NoMeanings;
  /** For a hold that gives no number where the design is sized: the param it sets and its
   *  statement, as the sheet writes it. */
  readonly hold?: {
    readonly path: readonly string[];
    readonly param: string;
    readonly statement: string;
  };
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
  /** For the check of a region requirement: the device it tests, and what gave no number: the
   *  device, which is not sized, or its drain-source voltage or vdsat. `byDefault` where the sheet
   *  states no region, so the requirement is the default one, saturation. */
  readonly region?: {
    readonly device: string;
    readonly missing: 'device' | 'vds' | 'vdsat';
    readonly byDefault?: true;
    /** The check is a least headroom, which covers this device. */
    readonly headroom?: true;
  };
  /** For a device refused for want of a vds sweep: the drain voltage was asked for by a declared
   *  simplification, not by the device's own connection. */
  readonly bySimplification?: true;
  /** For a device whose table does not sweep an axis (`no-sweep`), or whose givens state no value on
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
  /** For an expression that gives no number though every name it reads has one: the operation
   *  inside it that gives none. */
  readonly operation?: NoNumber;
  /** For a block that is not evaluated because a value its parent sets for it gives no number:
   *  the block's own params that value is for. */
  readonly inputs?: readonly string[];
  /** For a device whose sizing is given or derives a quantity that is not a positive finite number:
   *  which quantity, and its value. */
  readonly sizing?: NonNullable<SizingReport['notPositive']>;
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

/** Which field of a param holds the relation a search solves. */
export type RelationField = 'designConstraint' | 'solveFor' | 'hold';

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
  /** What the relation says of the circuit. Absent for a sheet that writes the relation itself. */
  readonly law?: Law;
  readonly lhs: string;
  readonly rhs: string;
  readonly field: RelationField;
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
  readonly fromHold: boolean;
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
  /** For the outer member of a pair found by a search inside a search: the inner member, which the
   *  engine searched for at each trial value of this one, and whether the engine also searched the
   *  pair with the roles swapped (`swapped`), which found nothing either. */
  readonly nested?: { readonly inner: string; readonly swapped?: true };
}

/** What a search that found no solution read: the two ends of the stretch it searched, and how it
 *  ended — no sign change across the stretch (`sign`); a bracket that closed `at` a point where
 *  the relation still reads `lhs - rhs` far beyond the `band` its slope allows (`step`); a held
 *  relation that moves by `moves` where its own param accounts for `own` (`held-flat`); or a
 *  relation that reads the same at both ends and the middle (`flat`). */
export interface NoSolutionRead {
  readonly ends: readonly [SearchEnd, SearchEnd];
  /** The points between the two ends that the search of a typed range read too, the lowest first.
   *  Absent where it read only the ends. */
  readonly between?: readonly SearchEnd[];
  readonly ended:
    | { readonly kind: 'sign' }
    | { readonly kind: 'step'; readonly at: SearchEnd; readonly band: number }
    | { readonly kind: 'hold-flat'; readonly moves: number; readonly own: number }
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
  readonly limit: 'evaluations' | 'probes';
  readonly count: number;
  /** For a member of a set: the set it was searched in, which its message names. `members[0]` is
   *  the member whose search the limit stopped. */
  readonly set?: readonly SearchData[];
  /** For the probe limit: the ends of the stretch the search had bracketed. */
  readonly ends?: readonly [SearchEnd, SearchEnd];
}

/** A `hold` that does not hold where the design is sized: it gives no number, or a current balance
 *  that does not read zero. */
export interface StatementFalseData {
  readonly path: readonly string[];
  readonly param: string;
  readonly statement: string;
  /** For a current balance that does not read zero: what it reads, and the tolerance. Absent where
   *  the statement gives no number. */
  readonly balance?: { readonly reads: number; readonly tolerance: number };
}

/** A value that the designer typed, named from the top sheet as a line of a sheet file names it, such as
 *  `M1.id` or `amp.I_tail`. */
export interface TypedValue {
  readonly name: string;
  readonly value: number;
  readonly unit?: string;
}

/** A value that is found outside the range of its choice, which holds the values that the designer
 *  accepts (SheetVar.range). The circuit gives the value, so its number stays. */
export interface OutsideRangeData {
  /** Absent where no value was found. */
  readonly value?: number;
  readonly unit?: string;
  /** The end of the range that the value misses. */
  readonly end: 'min' | 'max';
  readonly limit: number;
  /** The line or the law of the circuit that gives the value. */
  readonly law?: Law;
  /** What the value must be at least, past the high end, or at most, past the low end. The typed values and
   *  Kirchhoff's current law alone show it (boundsOf), so no design has a value in the range. Absent
   *  where they don't. */
  readonly proved?: number;
  /** For a transistor, whose current is never negative: the values that contradict each other, because with
   *  them `proved` is negative. That is its current, or its V_DS where its current is known to flow. */
  readonly typed?: readonly TypedValue[];
  /** The voltage of a node that follows from other values, and that the circuit cannot take. */
  readonly node?: NodeBeyond;
  /** The error of the tables in that voltage, where the miss is smaller. The tables then do not decide. */
  readonly tableError?: MarginError;
}

/** A node whose voltage lies outside the range that the transistors and current sources on it allow. */
export interface NodeBeyond extends NodeInRange {
  readonly from: VoltageFrom;
  /** The typed quantities that take the voltage of the node past the limit, each with its transistor. */
  readonly takes?: SourceRead['takes'];
  /** Where most of the error of the tables comes from, where a transistor behind the voltage is read between
   *  two stored lengths. */
  readonly source?: ErrorSource;
}

/** A requirement that does not hold: its two sides, the margin, and whether it is hard. */
export interface FailsData {
  /** The two sides as the sheet writes them, and how they compare. */
  readonly text: { readonly lhs: string; readonly op: CheckOp; readonly rhs: string };
  readonly lhs: number;
  readonly rhs: number;
  readonly margin: number;
  readonly marginPct: number;
  readonly hard: boolean;
  /** The unit of the two sides, where the sheet declares one for a name either side is. */
  readonly unit?: string;
  /** For the check of a region requirement: the region. Its left side is the magnitude of the
   *  device's drain-source voltage, its right side the device's vdsat, both in volts. */
  readonly region?: Region;
  /** The sheet states no region for the device, so `region` is the default one, saturation. */
  readonly regionByDefault?: true;
  /** The check is that of the smallest width: its left side is the width of the device, its right
   *  side the smallest width of its table, in metres. */
  readonly minWidth?: true;
  /** The check is a least headroom: its left side is the headroom of this transistor, by its path from
   *  the sheet that holds the check, and its right side the limit, both in volts. */
  readonly transistor?: string;
  /** The check is that an ideal current source has at least 0 V across it: its left side is the voltage of
   *  the node that has to be the higher one, its right side that of the other node. */
  readonly currentSource?: SourceRead;
  /** The error of the margin, from the reads of the tables between their stored points (borderline.ts).
   *  Absent where it was not calculated. */
  readonly tableError?: MarginError;
}

/** The table error of the margin of a requirement. */
export interface MarginError extends TableError {
  /** Where most of it comes from, on the first requirement that a borderline verdict names. */
  readonly source?: ErrorSource;
}

/** The closed list of causes, each with its data. */
export type Cause =
  | { readonly kind: 'not-read'; readonly data: NotReadData }
  | { readonly kind: 'not-supported'; readonly data: Readonly<Record<string, never>> }
  | { readonly kind: 'not-determined'; readonly data: NotDeterminedData }
  | { readonly kind: 'outside-table'; readonly data: OutsideTableData }
  | { readonly kind: 'cannot-evaluate'; readonly data: CannotEvaluateData }
  | { readonly kind: 'no-solution'; readonly data: NoSolutionData }
  | { readonly kind: 'no-crossing'; readonly data: NoCrossingData }
  | { readonly kind: 'none-in-range'; readonly data: NoneInRangeData }
  | { readonly kind: 'did-not-settle'; readonly data: DidNotSettleData }
  | { readonly kind: 'limit'; readonly data: LimitData }
  | { readonly kind: 'statement-false'; readonly data: StatementFalseData }
  | { readonly kind: 'outside-range'; readonly data: OutsideRangeData }
  | { readonly kind: 'fails'; readonly data: FailsData };

export type CauseName = Cause['kind'];

/** Every cause, in the order the definition lists them. */
export const CAUSES: readonly CauseName[] = [
  'not-read',
  'not-supported',
  'not-determined',
  'outside-table',
  'cannot-evaluate',
  'no-solution',
  'no-crossing',
  'none-in-range',
  'did-not-settle',
  'limit',
  'statement-false',
  'outside-range',
  'fails',
];

/** The kinds of item each cause may occur on. A cause on any other kind is a defect in the code
 *  that produced it (see causeFits). */
export const OCCURS_ON: { readonly [C in CauseName]: readonly ItemKind[] } = {
  // A sheet that is not read at all, or one entry whose field is malformed on a sheet that is
  // still read and evaluated (the entry named by the finding).
  'not-read': ['sheet', 'value', 'device', 'search', 'requirement'],
  // The part says which it is by its name. Its currents are not known, so the balance of each of its
  // nodes states nothing, and what only that balance gives is withheld on the part.
  'not-supported': ['part'],
  // On the sheet, or on a value the sheet marks as assumed that the design rests on; on the
  // device or the selector a finding of the netlist check names; and on a solved param whose own
  // relation does not read it, which validation and the solve both refuse on its item.
  'not-determined': ['sheet', 'value', 'device', 'search'],
  'outside-table': ['device'],
  // A block's sheet that is not evaluated because a value its parent sets gives no number.
  'cannot-evaluate': ['sheet', 'value', 'device', 'requirement', 'search'],
  'no-solution': ['search'],
  'no-crossing': ['search'],
  'none-in-range': ['search'],
  'did-not-settle': ['search'],
  limit: ['search'],
  'statement-false': ['search'],
  // On a transistor, that the typed values give it a negative current.
  'outside-range': ['value', 'search', 'device'],
  fails: ['requirement'],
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

/** What an item that is ok carries. A value or a device: the quantities computed by a fallback. A
 *  search: where it landed, the range and where it came from, whether the root lay in the range
 *  searched first, and whether it was found by repeated searches and verified. A requirement: its
 *  sides, its margin, whether the margin is narrow, and whether it sits exactly on its limit. */
export type Attributes =
  | { readonly kind: 'sheet' }
  | { readonly kind: 'value' | 'device'; readonly fallbacks?: readonly Fallback[] }
  | {
      /** A value to find that the run imposed at a given one instead of finding it: the value, and the
       *  relation that was not checked there. A sheet file writes no relation. The point evaluated is
       *  not a solution of the sheet. */
      readonly kind: 'imposed';
      readonly value: number;
      readonly unit?: string;
      readonly relation?: {
        readonly lhs: string;
        readonly rhs: string;
        readonly field: RelationField;
      };
    }
  | {
      readonly kind: 'search';
      readonly value: number;
      readonly range: SolveRange;
      readonly inFirstRange: boolean;
      /** Found in a set of several solved params that read each other, settled by repetition;
       *  false where it was found by one search of its own. */
      readonly settledInSet: boolean;
      /** Found as one of a pair of solved params that read each other, by a search inside a
       *  search: at each trial value of `outer`, the engine searched for `inner`. */
      readonly nested?: { readonly outer: string; readonly inner: string };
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
 *  (markAdvisory in items.ts). */
export type Status =
  | { readonly status: 'ok'; readonly attributes?: Attributes }
  | { readonly status: 'failed'; readonly cause: Cause; readonly advisory?: true }
  | { readonly status: 'withheld'; readonly on: readonly WithheldOn[]; readonly advisory?: true };

export type Item = ItemRef & Status;

/** A failed item a withheld one depends on, with the kind of its cause, and with why its device
 *  gives no table where that is the cause (NotReadData.device). `unfound` where it is a value of a sheet
 *  file, and no value was found for it. */
export type WithheldOn =
  | (ItemRef & {
      readonly cause: CauseName;
      readonly device?: UnresolvedDevice;
      /** For `device`, as in NotReadData. */
      readonly isTransistor?: true;
      readonly unfound?: true;
      /** Where a sheet file does not determine the item: what it waits for (SheetResult.waitsFor). */
      readonly blockers?: readonly Blocker[];
      readonly frame?: undefined;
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
      /** For `device`, as in NotReadData. */
      readonly isTransistor?: true;
      readonly unfound?: true;
      readonly blockers?: undefined;
    });

/** The pointer that an item waiting on a failed one keeps. */
export const pointerTo = (
  f: ItemRef & { readonly cause: Cause },
): ItemRef & {
  readonly cause: CauseName;
  readonly device?: UnresolvedDevice;
  readonly isTransistor?: true;
  readonly unfound?: true;
} => {
  const { problem: device, isTransistor } =
    (f.cause.kind === 'not-read' ? f.cause.data.device : undefined) ?? {};
  return {
    kind: f.kind,
    path: f.path,
    name: f.name,
    cause: f.cause.kind,
    ...(device ? { device } : {}),
    ...(isTransistor ? { isTransistor } : {}),
    ...(isUnfound(f.cause) ? { unfound: true as const } : {}),
  };
};

/** Whether a value of a sheet file was not found: nothing says what it is, or its search failed. */
const isUnfound = (c: Cause): boolean => {
  if (c.kind === 'not-determined') return c.data.why === 'not-found';
  const searches =
    c.kind === 'no-solution' || c.kind === 'no-crossing' || c.kind === 'none-in-range'
      ? [c.data]
      : c.kind === 'did-not-settle' || c.kind === 'limit'
        ? c.data.members
        : c.kind === 'cannot-evaluate' && c.data.unevaluable
          ? [c.data.unevaluable.member]
          : [];
  return searches.some((s) => s.relation.law !== undefined);
};

// ── Mapping today's search outcomes to causes, in one place ───────────────────────────────────

/**
 * The choices not yet ruled on, in one place, so that each is a change here alone:
 *  - `simplifiedProof`: what a proof on the simplified circuit — a search there that ends "no
 *    solution (proved)" — does to the verdict of a full circuit that has no design. Read in one
 *    place (withSimplifiedProof). It leaves the verdict undetermined until it is ruled.
 *  - `equationOnly`: the verdict of a sheet that sizes no device and solves nothing, where every
 *    item is ok. It has no design to be feasible; "feasible" stands until its word is ruled.
 *  - `unreadValue`: what a failed or withheld value that no requirement and no output reads
 *    (unreadValues) does to the verdict: it makes it undetermined, as every failed item does, or
 *    it only shows as not calculated and decides nothing. Undetermined stands until it is ruled.
 */
export const OPEN_RULINGS: {
  readonly equationOnly: DesignVerdict;
  readonly unreadValue: 'undetermined' | 'not-calculated';
  readonly simplifiedProof: 'undetermined' | 'infeasible';
} = { equationOnly: 'feasible', unreadValue: 'undetermined', simplifiedProof: 'undetermined' };

/**
 * The verdict of a sheet, given what its simplified circuit proved (SimplifiedReport.items): the
 * one place that reads OPEN_RULINGS.simplifiedProof. Where the full circuit has a design, the full
 * circuit decides and `v` stands. Where it has none, a search on the simplified circuit that ends
 * "no solution (proved)", not as a member of a set, gives the verdict the ruling names; while that
 * ruling is undetermined, `v` stands. A search that only found no solution proves nothing.
 */
export function withSimplifiedProof(
  v: Verdict,
  design: readonly Item[],
  simplified: readonly Item[] | undefined,
): Verdict {
  // The full circuit decides where it has a design, and where it proved there is none.
  if (!simplified?.length || hasDesign(design) || v.verdict === 'infeasible') return v;
  const proved = failedItems(simplified).filter(
    (f) => f.cause.kind === 'no-solution' && !setOf(f.cause),
  );
  if (!proved.length || OPEN_RULINGS.simplifiedProof === 'undetermined') return v;
  return { verdict: 'infeasible', failed: proved };
}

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

/** The verdict of a sheet, over every point where it is checked (sheetVerdictOf), and of a block
 *  where it is sized. */
export type DesignVerdict =
  'infeasible' | 'non-compliant' | 'feasible' | 'borderline' | 'undetermined';
/** The verdict of one point: the design point, a range end, another process condition. */
export type SizedVerdict =
  'no-operating-point' | 'non-compliant' | 'compliant' | 'borderline' | 'undetermined';

/** The word of a point that is one of many trials, such as a sample of a sweep. Its requirements are not
 *  compared with the error of the table, so none of them reads borderline there. A proof that misses by less
 *  than that error leaves the point open. */
export const trialVerdict = <V extends string>(v: V): Exclude<V, 'borderline'> | 'undetermined' =>
  v === 'borderline' ? 'undetermined' : (v as Exclude<V, 'borderline'>);

/** An item with the name of the range end it is read at (`end`), where it is not one of the design
 *  point's list. */
export type AtEnd<R extends ItemRef = ItemRef> = R & { readonly end?: string };

/** A verdict, with the failed items it rests on: for an infeasible, non-compliant or borderline one, the
 *  items that decide it; for an undetermined one, every failed item that can be more than borderline. */
export interface Verdict<V extends string = DesignVerdict> extends Compared {
  readonly verdict: V;
  /** Each failed item the verdict rests on. */
  readonly failed: readonly AtEnd<ItemRef & { readonly cause: Cause }>[];
  /** The solved params the run imposed instead of solving, where any was: the reason the verdict is
   *  undetermined. */
  readonly imposed?: readonly ItemRef[];
  /** The advisory requirements that fail, with their numbers, where any does. They decide nothing,
   *  so a feasible design can carry them. */
  readonly missed?: readonly MissedRequirement[];
  /** The advisory requirements that give no number, where any does. They decide nothing either. */
  readonly notCalculated?: readonly AtEnd[];
}

/** An advisory requirement that fails, with its two sides and its margin. */
export type MissedRequirement = AtEnd<
  ItemRef & { readonly cause: Extract<Cause, { kind: 'fails' }> }
>;

/** Whether a verdict can still change once the misses of its requirements are compared with the error of the
 *  table. */
export interface Compared {
  /** The verdict is non-compliant, and no miss that decides it was compared yet. It can still become
   *  borderline, or undetermined. */
  readonly notCompared?: true;
}

/** One verdict over several points, with the points that decide it: none where every one complies. */
export interface VerdictOver<V extends string, P> extends Compared {
  readonly verdict: V;
  readonly decidedBy: readonly P[];
}

/** A point of one run: the design's own point, or the range end of that name. */
export interface RunPoint {
  readonly rangeEnd?: string;
}

/** The verdict of a sheet over the points of one run (runVerdict in items.ts). It lists each item
 *  once: at the design point where that point lists it, else at the first range end that does. */
export type SheetVerdict = Verdict & VerdictOver<DesignVerdict, RunPoint>;

/**
 * Why one sample of a sweep has no design to measure: the failed items that its verdict rests on
 * (Verdict.failed), where that verdict is undetermined, infeasible or no operating point, or borderline by a
 * proof. Its text is stopClause's and stopLines' (./describe.ts).
 */
export interface SampleStop {
  readonly failed: Verdict['failed'];
  /** In a sweep that sizes the design at one condition and checks it at another: the engine gives
   *  no design where it sizes it, so it checked nothing. The items are those of that run. */
  readonly unsized?: true;
}

/** Why a sample whose verdict is `v` has no design to measure; null where it has one. A sheet with
 *  no operating point at a range end is non-compliant with no requirement that fails, so it has the
 *  items that prove it. A borderline requirement has a design, and a borderline proof has none. */
export function stopOf(v: Verdict<DesignVerdict | SizedVerdict> | undefined): SampleStop | null {
  if (!v) return null;
  const fails = v.failed.filter((f) => f.cause.kind === 'fails').length;
  const stops =
    v.verdict === 'undetermined' ||
    v.verdict === 'infeasible' ||
    v.verdict === 'no-operating-point' ||
    (v.verdict === 'borderline' && fails < v.failed.length) ||
    (v.verdict === 'non-compliant' && v.failed.length > 0 && !fails);
  return stops ? { failed: v.failed } : null;
}

/** Whether a failed item misses by less than the error of the table, so that the table cannot tell whether it
 *  holds: a requirement, the voltage of a node beyond its range, or a proof that a search has no solution. Where a part of the error is not known, a
 *  requirement is compared with the rest, and a proof is not compared. A designer can check a requirement
 *  with one simulation, and no simulation checks a proof. */
export function isWithinTableError(c: Cause): boolean {
  if (c.kind === 'fails') return Math.abs(c.data.margin) < (c.data.tableError?.error ?? 0);
  if (c.kind === 'outside-range') return !!c.data.tableError;
  if (c.kind !== 'no-crossing' || setOf(c) || c.data.direction?.shown !== false) return false;
  const { reason } = c.data.direction;
  return reason.kind === 'table-error' && !reason.gap;
}

/** Where most of the error comes from that leaves a borderline verdict open, for the first miss that names it. */
export function sourceOfMiss({ failed }: Pick<Verdict<string>, 'failed'>): ErrorSource | undefined {
  for (const { cause: c } of failed) {
    if (!isWithinTableError(c)) continue;
    if ((c.kind === 'fails' || c.kind === 'outside-range') && c.data.tableError?.source)
      return c.data.tableError.source;
    const why = c.kind === 'no-crossing' && c.data.direction;
    if (why && !why.shown && why.reason.kind === 'table-error' && why.reason.source)
      return why.reason.source;
  }
  return undefined;
}

/** Whether a value misses the range of its choice. */
export const isOutsideRange = (
  i: Item,
): i is Item & {
  readonly status: 'failed';
  readonly cause: Extract<Cause, { kind: 'outside-range' }>;
} => i.status === 'failed' && i.cause.kind === 'outside-range';

/** Whether a value was found outside the range of its choice. The circuit has that value, so a reader may
 *  take its number and the design that rests on it. */
const isFoundOutside = (c: Cause): boolean =>
  c.kind === 'outside-range' && c.data.value !== undefined;

/** Whether a failed item has its number still in place, so that a reader may take it. A design that
 *  rests on a level the sheet marks as assumed was calculated on that value. */
const keepsNumber = (c: Cause): boolean =>
  (c.kind === 'not-determined' && c.data.why === 'assumed-level') || isFoundOutside(c);

/** The kinds of item that hold a number another item reads. A requirement holds none: what it
 *  could not say is the verdict's business, and a reader of its margin reads its own status. Nor does
 *  a part that is not supported: each quantity that follows from it is withheld on its own item. */
const HOLDS_NUMBER: ReadonlySet<ItemKind> = new Set(['value', 'device', 'search', 'sheet']);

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
 *  requirement that gives no number, is not read or is withheld has no margin to show. The one rule
 *  every reader of a requirement's margin applies, beside the point's verdict and its completeness. */
export const marginReadable = (i: Item): boolean =>
  i.kind === 'requirement' &&
  (i.status === 'ok' || (i.status === 'failed' && i.cause.kind === 'fails'));

/** Whether every number of a run is there, from its items (incompleteOn). It answers completeness,
 *  not what the design is: a run where a hard requirement fails and a search also fails reads
 *  non-compliant, and is not complete; one on an assumed level is complete, and undetermined. A
 *  reader that takes numbers from a run reads this; one that takes a requirement's margin also reads
 *  the verdict and that requirement's own status. */
export const isComplete = (res: { items?: readonly Item[] }): boolean =>
  res.items !== undefined && incompleteOn(res.items).length === 0;

/** Whether an item is a value to find that the run imposed at a given one instead of finding it. */
export const isImposed = (
  i: Item,
): i is Item & { readonly attributes: Extract<Attributes, { kind: 'imposed' }> } =>
  i.status === 'ok' && i.attributes?.kind === 'imposed';

const HARDWARE: ReadonlySet<ItemKind> = new Set(['device', 'search', 'sheet']);

/** Whether a run has a design: every device, search and sheet item is ok, at every depth of the
 *  list. A search imposed at a given value instead of solved counts as ok (isImposed), and so does a
 *  value outside the range of its choice (isFoundOutside). Values and requirements do not enter: a value
 *  that gives no number or a requirement that fails leaves the hardware in place, so the range ends and
 *  checked conditions still run on it. Nor does a part that is not supported: where it keeps a transistor
 *  from its size, that transistor is not ok. */
export const hasDesign = (items: readonly Item[]): boolean =>
  items.every(
    (i) =>
      !HARDWARE.has(i.kind) ||
      i.status === 'ok' ||
      (i.status === 'failed' && isFoundOutside(i.cause)),
  );

const failedItems = (items: readonly Item[]): (ItemRef & { cause: Cause })[] =>
  rootsFirst(
    items.flatMap((i) =>
      i.status === 'failed' ? [{ kind: i.kind, path: i.path, name: i.name, cause: i.cause }] : [],
    ),
  );

/** How far ahead a failed item comes in a verdict: anything the engine cannot read, then
 *  an axis-sign selector its table contradicts, then the rest, then a part that is not supported, and
 *  a hold that gives no number because an item that failed too gives it none. What else failed may
 *  only follow from the first two (a search a contradicted selector put past its table), and the hold
 *  follows from the item it reads, so a reader starts from the cause and its fix. A part has no fix
 *  on the sheet, so whatever the designer can correct comes before it. */
const rootRank = (f: { cause: Cause }, failed: readonly ItemRef[]): number => {
  const c = f.cause;
  if (c.kind === 'not-read') return 0;
  if (
    c.kind === 'not-determined' &&
    c.data.why === 'netlist' &&
    (c.data.netlist ?? []).some((n) => n.problem === 'selector')
  )
    return 1;
  return c.kind === 'not-supported' || holdWaitsOn(f, failed) ? 3 : 2;
};

/** The failed item that gives a hold no number, where `f` is such a hold: a reader is told that
 *  other item, and nothing of the hold. */
export const holdWaitsOn = (
  f: { readonly cause: Cause },
  failed: readonly ItemRef[],
): ItemRef | undefined => {
  const c = f.cause;
  const by = c.kind === 'cannot-evaluate' && c.data.hold ? c.data.by : undefined;
  return (
    by &&
    failed.find(
      (x) => x.kind === by.kind && x.name === by.name && x.path.join('.') === by.path.join('.'),
    )
  );
};

/** Failed items with the roots first (rootRank), the order kept within each rank. */
export const rootsFirst = <F extends ItemRef & { cause: Cause }>(fs: readonly F[]): F[] =>
  [0, 1, 2, 3].flatMap((r) => fs.filter((f) => rootRank(f, fs) === r));

/**
 * The verdict of one result, by four rules, the first that applies, after two rules ahead of them. Both
 * give undetermined, because the point evaluated is not a solution of the sheet. One is for an item that
 * the run imposed at a given value instead of solving, which the verdict names in `imposed`. The other is
 * for a node whose currents do not balance, and for a line with a mistake (isOtherDesign).
 * The five rules are:
 *  1. a search failed with "no solution (proved)", or it is proved that a choice cannot be in its range or
 *     that a current source has less than 0 V: infeasible (at a checked point, no operating point);
 *  2. a critical requirement or a physical limit failed with "fails", by more than the error of the table or
 *     not compared with it: non-compliant;
 *  3. every item is ok: feasible (at a checked point, compliant); a sheet with no device and no
 *     search reads OPEN_RULINGS.equationOnly;
 *  4. every failed item misses by less than the error of the table (isWithinTableError), and nothing else is
 *     withheld than what waits for them: borderline;
 *  5. otherwise: undetermined, with each other failed item and its cause.
 * A part that is not supported fails, so the verdict is undetermined where rules 1 and 2 decide
 * nothing. Those two read only numbers that do not follow from the part.
 * No rule reads an item that decides nothing (decidesNothing): an advisory requirement that fails or
 * gives no number, or an equation that only such requirements read. The verdict lists those
 * requirements in `missed` and `notCalculated`.
 * Rule 2 before rule 3 is three-valued logic: one requirement that fails decides, whatever else is
 * not known. The sheet is an item, so a sheet that was not read cannot reach rule 3. Withheld items
 * follow from failed ones, which the list already holds.
 */
export function verdictOf(items: readonly Item[], unread: ReadonlySet<string> = NONE): Verdict {
  const counted = items.filter((i) => !decidesNothing(i) && !onlyNotCalculated(i, unread));
  const failed = failedItems(counted);
  const open = failed.filter((f) => !isWithinTableError(f.cause));
  let v: Verdict = { verdict: 'undetermined', failed: open.length ? open : failed };
  for (const rule of VERDICT_RULES) {
    const by = rule(counted, failed);
    if (!by) continue;
    v = by;
    break;
  }
  return { ...v, ...advisoryOf(items) };
}

/** The advisory requirements of a list that fail, and those that give no number (Verdict). */
function advisoryOf(items: readonly Item[]): Pick<Verdict, 'missed' | 'notCalculated'> {
  const missed: MissedRequirement[] = [];
  const notCalculated: ItemRef[] = [];
  for (const i of items) {
    if (i.kind !== 'requirement' || !decidesNothing(i)) continue;
    const ref = { kind: i.kind, path: i.path, name: i.name };
    if (i.status === 'failed' && i.cause.kind === 'fails') missed.push({ ...ref, cause: i.cause });
    else notCalculated.push(ref);
  }
  return {
    ...(missed.length ? { missed } : {}),
    ...(notCalculated.length ? { notCalculated } : {}),
  };
}

const NONE: ReadonlySet<string> = new Set();

/** Whether an item only shows as not calculated and decides nothing (OPEN_RULINGS.unreadValue): a
 *  value of the sheet's own that is not ok and that no requirement and no output reads (`unread`,
 *  see unreadValues). Never, until that is ruled. */
const onlyNotCalculated = (i: Item, unread: ReadonlySet<string>): boolean =>
  OPEN_RULINGS.unreadValue === 'not-calculated' &&
  i.kind === 'value' &&
  i.path.length === 0 &&
  i.status !== 'ok' &&
  unread.has(i.name);

type Failed = (ItemRef & { cause: Cause })[];
type VerdictRule = (items: readonly Item[], failed: Failed) => Verdict | undefined;

/** A solved param imposed instead of solved: the point evaluated is not a solution of the sheet. */
const imposedRule: VerdictRule = (items, failed) => {
  const held = items.filter(isImposed).map((i) => ({ kind: i.kind, path: i.path, name: i.name }));
  return held.length ? { verdict: 'undetermined', failed, imposed: held } : undefined;
};

/** What the structure check finds where a line has a mistake. A value that is left to set is none. */
const MISTAKES: ReadonlySet<StructureWhy> = new Set(['file', 'unresolved', 'cycle', 'duplicate']);

/** What the check of the netlist finds where its values are not those of the design. */
const OFF_DESIGN: ReadonlySet<NetlistProblem> = new Set(['unbalanced', 'one-way', 'not-finite']);

/** Whether the values are not those of the design in the sheet: the currents at a node cannot balance or
 *  do not, a component has no finite value, or a line has a mistake, such as one that cannot be read or that reads itself. */
const isOtherDesign = (c: Cause): boolean =>
  c.kind === 'not-determined'
    ? (c.data.netlist ?? []).some((n) => OFF_DESIGN.has(n.problem)) ||
      (c.data.structure ?? []).some((f) => MISTAKES.has(f.why))
    : c.kind === 'cannot-evaluate' &&
      (c.data.why === 'syntax' || !!c.data.notFinite?.includes(c.data.name));

/** The values are not those of the design, so a requirement that fails on them says nothing about it. */
const otherDesignRule: VerdictRule = (_items, failed) => {
  const off = failed.filter((f) => isOtherDesign(f.cause));
  return off.length ? { verdict: 'undetermined', failed: off } : undefined;
};

/** Rule 1. A search with the others of its set held where they stood says nothing about the set,
 *  even proved. */
const provedRule: VerdictRule = (_items, failed) => {
  // Nothing that is still to set or to load can bring a value back into its range, or give a current source
  // the voltage that known values take from it. One statement too many can be the one that does this.
  const isContradicted = failed.some(
    ({ cause: c }) =>
      (c.kind === 'not-read' && !c.data.device) ||
      (c.kind === 'not-determined' && !!c.data.structure?.some((f) => f.why === 'many')),
  );
  const beyond = failed.filter(
    ({ cause: c }) =>
      (c.kind === 'outside-range' && c.data.proved !== undefined) ||
      (c.kind === 'fails' && c.data.currentSource?.proved),
  );
  if (beyond.length && !isContradicted) return { verdict: 'infeasible', failed: beyond };
  // Another proof rests on the sheet as written, its wiring among it: where the sheet itself is not read
  // or does not determine one design, nothing is proved, and the verdict is undetermined.
  if (failed.some((f) => f.cause.kind === 'not-read' || f.cause.kind === 'not-determined'))
    return undefined;
  const proved = failed.filter((f) => f.cause.kind === 'no-solution' && !setOf(f.cause));
  return proved.length ? { verdict: 'infeasible', failed: proved } : undefined;
};

/** Rule 2. */
const failsRule: VerdictRule = (_items, failed) => {
  const fails = failed.filter((f) => f.cause.kind === 'fails' && !isWithinTableError(f.cause));
  if (!fails.length) return undefined;
  const isCompared = fails.some((f) => f.cause.kind === 'fails' && f.cause.data.tableError);
  return {
    verdict: 'non-compliant',
    failed: fails,
    ...(isCompared ? {} : { notCompared: true as const }),
  };
};

/** Rule 3. */
const okRule: VerdictRule = (items, failed) =>
  failed.length === 0 && items.every((i) => i.status !== 'withheld')
    ? {
        verdict: items.some((i) => i.kind === 'device' || i.kind === 'search')
          ? 'feasible'
          : OPEN_RULINGS.equationOnly,
        failed: [],
      }
    : undefined;

/** Rule 4. */
const borderlineRule: VerdictRule = (items, failed) => {
  const isAmong = (o: ItemRef): boolean =>
    failed.some(
      (f) => f.kind === o.kind && f.name === o.name && f.path.join('.') === o.path.join('.'),
    );
  return failed.length &&
    failed.every((f) => isWithinTableError(f.cause)) &&
    items.every((i) => i.status !== 'withheld' || i.on.every((o) => !o.frame && isAmong(o)))
    ? { verdict: 'borderline', failed }
    : undefined;
};

/** The rules in the order they apply; rule 5, undetermined, is what none of them decides. The
 *  imposed rule comes first: whether an imposed value or a failing hard requirement decides first is an
 *  open ruling, and this order is the one line that holds it. */
const VERDICT_RULES: readonly VerdictRule[] = [
  imposedRule,
  otherDesignRule,
  provedRule,
  failsRule,
  okRule,
  borderlineRule,
];

/**
 * The sheet item of a range end's own list where the end's own entry is not well formed: the item
 * of kind sheet with no path, wherever it is in the list, failed with a finding of validation, or
 * with a `set` expression that does not parse (cannot-evaluate, `syntax`, with `rangeEnd`), the one
 * case where the evaluation's more specific cause replaces validation's. Undefined where the entry
 * is well formed: a `set` that gives no number at this design is the end's own business, as when it
 * reads a device beyond its table.
 */
export function endEntryNotWellFormed(
  items: readonly Item[] | undefined,
): (Item & { status: 'failed' }) | undefined {
  for (const i of items ?? []) {
    if (i.kind !== 'sheet' || i.path.length || i.status !== 'failed') continue;
    const c = i.cause;
    const validated =
      (c.kind === 'not-read' || c.kind === 'not-determined') && c.data.stage === 'validation';
    const syntax =
      c.kind === 'cannot-evaluate' && c.data.why === 'syntax' && c.data.rangeEnd !== undefined;
    if (validated || syntax) return i;
  }
  return undefined;
}

/** A verdict in the words of one point. */
export function atPoint(v: Verdict): Verdict<SizedVerdict> {
  const word: Record<DesignVerdict, SizedVerdict> = {
    infeasible: 'no-operating-point',
    'non-compliant': 'non-compliant',
    feasible: 'compliant',
    borderline: 'borderline',
    undetermined: 'undetermined',
  };
  return { ...v, verdict: word[v.verdict] };
}

/** The verdict of a checked point: verdictOf, in the words of one point. */
export const sizedVerdictOf = (
  items: readonly Item[],
  unread: ReadonlySet<string> = NONE,
): Verdict<SizedVerdict> => atPoint(verdictOf(items, unread));

/** A point where one design is checked. */
export interface PointChecked<P> {
  readonly at: P;
  /** The design is sized here, so a proof that this point has no operating point is a proof that no
   *  design exists. At every other point only the sizes of one design were checked. */
  readonly sized?: boolean;
  /** Absent where the engine did not calculate the point. */
  readonly verdict?: Compared & { readonly verdict: SizedVerdict };
}

/** The verdicts of a point that decide over several points, the first that any point has. */
const DECIDING = ['non-compliant', 'no-operating-point', 'undetermined', 'borderline'] as const;

/**
 * The worst of several points of one design, in the words of one point (DECIDING). A point that the
 * engine did not calculate counts as undetermined, because nothing shows that the design complies
 * there. Absent where the engine calculated none of them.
 */
export function worstOf<P>(
  points: readonly PointChecked<P>[],
): VerdictOver<SizedVerdict, P> | undefined {
  if (!points.some((p) => p.verdict)) return undefined;
  for (const verdict of DECIDING) {
    const by = points.filter((p) => (p.verdict?.verdict ?? 'undetermined') === verdict);
    if (!by.length) continue;
    // A point where the engine proved that there is no operating point decides as much.
    const isOpen =
      by.every((p) => p.verdict?.notCompared) &&
      !points.some((p) => p.verdict?.verdict === 'no-operating-point');
    return {
      verdict,
      decidedBy: by.map((p) => p.at),
      ...(isOpen ? { notCompared: true as const } : {}),
    };
  }
  return { verdict: 'compliant', decidedBy: [] };
}

/**
 * The verdict of a sheet over every point where it is checked: the design point, each range end and
 * each other condition. The first line that applies decides:
 *  1. the engine proved at the point where the design is sized that no design exists: infeasible;
 *  2. a critical requirement fails at any point: non-compliant;
 *  3. the engine proved that the sized design has no operating point at a point: non-compliant,
 *     because a design with other sizes can have one there;
 *  4. a point is undetermined, or the engine did not calculate it: undetermined;
 *  5. a point is borderline: borderline;
 *  6. otherwise: feasible.
 * Absent where the engine calculated no point.
 */
export function sheetVerdictOf<P>(
  points: readonly PointChecked<P>[],
): VerdictOver<DesignVerdict, P> | undefined {
  const none = points.filter((p) => p.sized && p.verdict?.verdict === 'no-operating-point');
  if (none.length) return { verdict: 'infeasible', decidedBy: none.map((p) => p.at) };
  const worst = worstOf(points);
  const word: Record<SizedVerdict, DesignVerdict> = {
    'non-compliant': 'non-compliant',
    'no-operating-point': 'non-compliant',
    undetermined: 'undetermined',
    borderline: 'borderline',
    compliant: 'feasible',
  };
  return worst && { ...worst, verdict: word[worst.verdict] };
}

/** The cause of a requirement that does not hold. An advisory one is failed all the same, with
 *  `hard: false`, and decides nothing (decidesNothing). */
export const failsCause = (r: {
  kind: CheckKind;
  text: { lhs: string; op: CheckOp; rhs: string };
  lhsValue: number;
  rhsValue: number;
  margin: number;
  marginPct: number;
  unit?: string;
  region?: Region;
  regionByDefault?: true;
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
    ...(r.minWidth ? { minWidth: true as const } : {}),
    ...(r.transistor !== undefined ? { transistor: r.transistor } : {}),
    ...(r.currentSource !== undefined ? { currentSource: r.currentSource } : {}),
    ...(r.tableError !== undefined ? { tableError: r.tableError } : {}),
    lhs: r.lhsValue,
    rhs: r.rhsValue,
    margin: r.margin,
    marginPct: r.marginPct,
    hard: r.kind === 'physical' || r.kind === 'spec',
  },
});
