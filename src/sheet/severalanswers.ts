// The data of the causes that say that a sheet has more than one answer: several operating points, or more designs than
// were calculated. Types only.

import type { OutsideTable } from '../types';
import type { FailsData, OutsideRangeData, SearchData, Verdict } from './states';
import type { Limits, PointsStanding } from './types';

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

/** Several designs fit the sheet, and some of them were not calculated. Each one that was calculated fails, which says
 *  nothing about the others. */
export interface NotAllDesignsData {
  /** How many were calculated. */
  readonly tried: number;
  /** A transistor that has others with the same typed quantities, by its path, and the quantity that tells these apart.
   *  Absent where none is known. */
  readonly choose?: { readonly device: string; readonly by: 'gm_id' | 'vgs' };
}
