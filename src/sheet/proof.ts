// What a failed search says about its relation: that it has no root in the range of the search, or why
// that is not shown. A reason is never evidence that there is a root. Pure; zero DOM.

import type { OnePointReason } from './onepoint';
import type { Range } from './span';
import type { ErrorSource, ReadBetween, TableErrorGap } from './tableshift';
import type { StretchReason } from './stretches';
import type { TableCheckRecord } from './tablecheck';
import type { SourceRead } from './types';
import type { PastEnd } from './tablespan';

/** That the error of the table leaves a proof open. */
export type TableErrorReason = Extract<ProofReason, { kind: 'table-error' }>;

/** Why a proof was not compared with the error of the tables. */
export type ProofGap =
  | TableErrorGap
  /** The width of this transistor comes from a table. */
  | { readonly why: 'size'; readonly device: string }
  /** The table of this transistor does not have this axis. */
  | { readonly why: 'no-axis'; readonly axis: string; readonly device: string }
  /** The sheet leaves the voltage of a supply open. */
  | { readonly why: 'supply' }
  /** The calculation limit came first. */
  | { readonly why: 'limit' };

/** Why a search is not a proof. Each carries what a sentence about it needs. */
export type ProofReason =
  | StretchReason
  /** The relation has a root in the part `at` of the range. */
  | { readonly kind: 'root'; readonly at: Range }
  /** At fixed sizes, the circuit isn't shown to move one way with the unknown (oneWayOf). A pair is
   *  not checked there, so it has no `why`. */
  | { readonly kind: 'circuit'; readonly why?: OnePointReason }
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
  /** The relation has no root on the table as it is, but the error of the table can give it one. It misses
   *  zero by `miss` where it is closest, and `error` is how far that can be off. For a relation that is a ratio,
   *  both are on the logarithm of the ratio. Without `error`, it is not proved on a table that is shifted
   *  within its error, or `gap` says why nothing shows the error. Several relations that have no root together
   *  have no `miss`. `lengths` has the transistors that are read between two stored lengths. */
  | {
      readonly kind: 'table-error';
      readonly miss?: number;
      readonly error?: number;
      readonly gap?: ProofGap;
      readonly lengths: readonly ReadBetween[];
      /** Where most of the error comes from. */
      readonly source?: ErrorSource;
      /** The current source that alone keeps the node at the end of the range where the relation misses. */
      readonly currentSource?: SourceRead;
    }
  /** For the outer search of a pair, `name` is the inner value, and the wiring gives it no range. */
  | { readonly kind: 'inner-range'; readonly name: string }
  /** The unknown is settled together with others by repetition. */
  | { readonly kind: 'group'; readonly members: readonly string[] }
  /** The relation reads `name`, an unknown found earlier whose root is not shown to be the only
   *  one in its own range. */
  | { readonly kind: 'earlier'; readonly name: string }
  /** At fixed sizes, the relation reads `name` where another search landed on it, within that search's
   *  tolerance of its root, and the engine could not show the sign that the proof needs at every
   *  value that tolerance allows. `why` says what stopped it:
   *  - `tolerance`: the relation reads opposite signs, or zero, at the two ends of the bracket
   *    around that root, so a root of the relation within the tolerance is not excluded;
   *  - `end`: the search took an end of its range as the root by its tolerance, with no bracket
   *    around the root;
   *  - `chain`: the search for `name` read other params found before it, so the tolerance of those
   *    moves its root by an amount that the engine does not bound;
   *  - `corner`: at a corner of the brackets, a device is outside its table or not sized;
   *  - `budget`: the evaluations ran out before every corner of the brackets was read;
   *  - `circuit`: the circuit isn't shown to move one way with `name` (`circuit` is the reason);
   *  - `many`: more params than the engine reads the corners of. */
  | {
      readonly kind: 'landed';
      readonly name: string;
      readonly why: 'tolerance' | 'end' | 'chain' | 'corner' | 'budget' | 'circuit' | 'many';
      readonly circuit?: OnePointReason;
    }
  /** The relation reads `name`, which is found again inside its block at each trial value. */
  | { readonly kind: 'block-search'; readonly name: string }
  /** The search is of a block's param, and what its parent sets for the block may still be moving. */
  | { readonly kind: 'block' };

/** Whether a search that found no crossing proves that its relation has no root in its range. */
export type ProofDirection =
  | {
      readonly shown: true;
      /** Which way the relation moves, where it moves one way across the whole range. */
      readonly way?: 'rising' | 'falling';
      /** Each part of the range where a transistor is outside its region, with that transistor. */
      readonly outside?: readonly { readonly device: string; readonly at: Range }[];
      /** The transistors that go past an end of their table, where the proof takes the current or V_GS from its
       *  value at the end. */
      readonly past?: readonly PastEnd[];
      /** At fixed sizes, the table checks that the proof rests on. */
      readonly checks: readonly TableCheckRecord[];
      /** The sheet also declares a simplification, and this proof is about its full circuit. */
      readonly fullCircuit?: true;
      /** The search is the outer one of a pair: the proof covers every value of `inner` that
       *  solves its own relation. */
      readonly nested?: { readonly inner: string };
      /** Where most of the error of the tables comes from, where a transistor behind the proof is read between
       *  two stored lengths. The relation misses by more than that error. */
      readonly source?: ErrorSource;
      /** The current source that would need less than 0 V across it past the end where the relation is closest
       *  to zero. Nothing else keeps the node within the range there. */
      readonly currentSource?: SourceRead;
    }
  | { readonly shown: false; readonly reason: ProofReason };
