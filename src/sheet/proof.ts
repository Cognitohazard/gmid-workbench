// What a failed search says about its relation: that it has no root in the range of the search, or why
// that is not shown. A reason is never evidence that there is a root. Pure; zero DOM.

import type { Range } from './span';
import type { ErrorSource, ReadBetween, TableErrorGap } from './tableshift';
import type { AgainstPath, Region, SetsGate, SourceRead } from './types';

/** That the error of the table leaves a proof open. */
export type TableErrorReason = Extract<ProofReason, { kind: 'table-error' }>;

/** Where a root can lie that was not searched for: at a node outside the voltages that were tried, or where a
 *  transistor carries its current against its drawing. */
export type UntriedReason = Extract<ProofReason, { kind: 'free-node' | 'turned' }>;

/** Why a proof was not compared with the error of the tables. */
export type ProofGap =
  | TableErrorGap
  /** The width of this transistor comes from a table. */
  | { readonly why: 'size'; readonly device: string }
  /** The table of this transistor does not have this axis. */
  | { readonly why: 'no-axis'; readonly axis: string; readonly device: string }
  /** The sheet leaves a source or a part open, so a node can lie outside the voltages that were tried. */
  | { readonly why: 'source' }
  /** The calculation limit came first. */
  | { readonly why: 'limit' };

/** Why a search is not a proof. Each carries what a sentence about it needs. */
export type ProofReason =
  /** A transistor `device` goes past the range `held` that its table has on `axis`. */
  | {
      readonly kind: 'table-reach';
      readonly device: string;
      readonly axis: string;
      readonly asked: Range;
      readonly held: Range;
    }
  /** Nothing shows how the relation moves with the unknown. */
  | { readonly kind: 'circuit' }
  /** The circuit does not keep the node `wire` within the range that was searched on one side of it, so the
   *  node `name` can be beyond that range. `source` is the source that can take it there, and
   *  `part` is the part that can, which is not supported. */
  | {
      readonly kind: 'free-node';
      readonly name: string;
      readonly wire: string;
      readonly side: 'below' | 'above';
      readonly source?: { readonly name: string; readonly kind: 'I' | 'V' };
      readonly part?: string;
    }
  /** The proof leaves out a part of the range where the transistor `device` would carry its current against its
   *  drawing, between the nodes `flows`. Nothing shows which way its current flows. */
  | { readonly kind: 'turned'; readonly device: string; readonly flows?: AgainstPath }
  /** The relation has no root on the table as it is, but the error of the table can give it one. It misses
   *  zero by `miss` where it is closest, or at `at`, and `error` is how far that can be off. For a relation that is a ratio,
   *  both are on the logarithm of the ratio. Without `error`, it is not proved on a table that is shifted
   *  within its error, or `gap` says why nothing shows the error. Several relations that have no root together
   *  have no `miss`. `lengths` has the transistors that are read between two stored lengths. */
  | {
      readonly kind: 'table-error';
      readonly miss?: number;
      readonly at?: number;
      readonly error?: number;
      readonly gap?: ProofGap;
      readonly lengths: readonly ReadBetween[];
      /** Where most of the error comes from. */
      readonly source?: ErrorSource;
      /** The current source that alone keeps the node at the end of the range where the relation misses. */
      readonly currentSource?: SourceRead;
    }
  /** The unknown is settled together with others by repetition. */
  | { readonly kind: 'group'; readonly members: readonly string[] }
  /** The relation reads `name`, an unknown found earlier whose root is not shown to be the only
   *  one in its own range. */
  | { readonly kind: 'earlier'; readonly name: string };

/** What only the stated regions rule out. Without them, the tables leave a solution possible. */
export interface InRegions {
  /** The value of the unknown at one place where a solution is possible without the regions. There is none where the
   *  proof read no such place. */
  readonly at?: number;
  /** The transistors that are outside their region at every such place. The region of each one rules out every value by
   *  itself. There is none where only several regions together do. */
  readonly outside: readonly OutOfRegion[];
}

/** A transistor outside its region, with the sizes of its V_DS and its V_DSAT at InRegions.at [V]. The V_DS is below
 *  zero where it is against the drawing. */
export interface OutOfRegion {
  readonly device: string;
  readonly region: Region;
  readonly vds?: number;
  /** Absent also where the table does not hold it there. */
  readonly vdsat?: number;
}

/** The transistors whose W a search finds together with its unknowns, and the range [m] that each W has there. */
export interface SearchedWidths {
  readonly devices: readonly string[];
  readonly range: Range;
}

/** That a transistor goes past an end of its table in the range of a proof. */
export interface PastEnd {
  readonly device: string;
  readonly axis: 'vgs' | 'vsb';
  readonly end: number;
  readonly side: 'below' | 'above';
}

/** Whether a search that found no crossing proves that its relation has no root in its range. */
export type ProofDirection =
  | {
      readonly shown: true;
      /** Which way the relation moves with the unknown, where it moves one way over the whole range. */
      readonly way?: 'rising' | 'falling';
      /** It holds only with each transistor in its stated region. */
      readonly inRegions?: InRegions;
      /** The transistors that go past an end of their table, where the proof takes their current or their V_GS from the
       *  value at the end. */
      readonly past?: readonly PastEnd[];
      /** The transistors whose W is found with the unknown, and the range that it was searched in. */
      readonly widths?: SearchedWidths;
      /** The sheet also declares a simplification, and this proof is about its full circuit. */
      readonly fullCircuit?: true;
      /** Where most of the error of the tables comes from, where a transistor behind the proof is read between
       *  two stored lengths. The relation misses by more than that error. */
      readonly source?: ErrorSource;
      /** The current source that would need less than 0 V across it past the end where the relation is closest
       *  to zero. Nothing else keeps the node within the range there. */
      readonly currentSource?: SourceRead;
    }
  | { readonly shown: false; readonly reason: ProofReason };

/** A change that makes the miss of a search smaller: of the typed voltage of a node, or of a typed quantity of a
 *  transistor. */
export type Helps = { readonly way: 'raise' | 'lower' } & ({ readonly node: string } | SetsGate);

/** A transistor whose current may flow against the way that the sheet draws it, between the nodes `flows`. */
export interface TurnedDevice {
  readonly device: string;
  readonly flows?: AgainstPath;
}

/** The current of one part at a node. */
export interface FlowAt {
  readonly part: string;
  /** The current [A], positive into the node. */
  readonly into: number;
}

/** The currents at a node that has no voltage, at the end of its range where they come closest to balance. */
export interface ClosestBalance {
  readonly node: string;
  readonly volts: number;
  readonly flows: readonly FlowAt[];
  /** What makes the miss smaller. */
  readonly helps?: readonly Helps[];
  /** How much closer to balance the error of the tables can take the currents there [A]. */
  readonly error?: number;
}
