// What a search over the values of a choice reports: what stops the choice, what each requirement
// allows, and why no value passes. Pure; zero DOM.

import type { PointAt } from '../corners';
import type { ConditionKey } from '../types';
import type { CheckMargin, CheckResult, CornerKey, Line } from '../sheet';

/** What stops a choice: a requirement at one checked point, or, with no `id`, that the design has no
 *  answer there. */
export interface Limit {
  /** The check, by its tree key: its id, after the path of the block that holds it. */
  readonly id?: string;
  readonly at: PointAt;
  /** At a corner of the operating axes, the value of each axis there. */
  readonly corner?: CornerKey;
  /** Why there is no answer, where the limit is that. */
  readonly reason?: readonly Line[];
}

/** A requirement at one value of a choice: the two numbers that it compares, and its margin. */
export type RequirementRead = CheckMargin & Pick<CheckResult, 'op' | 'lhsValue' | 'rhsValue'>;

/** The values that one requirement allows around the found one, for a reader who asks why. */
export interface AllowedBy extends Limit {
  /** The smallest value of the stretch it allows. Absent where it sets none. */
  readonly from?: number;
  /** The largest value of that stretch. Absent where it sets none. */
  readonly to?: number;
  /** The last value it was seen to allow away from the preferred end, where it fails further on and
   *  the search did not look for the limit. */
  readonly seenTo?: number;
  /** Its margin at the lower and at the upper end of the range. */
  readonly ends: readonly [CheckMargin | undefined, CheckMargin | undefined];
  /** Its smallest and its largest relative margin over the values it was evaluated at. */
  readonly span: MarginSpan;
}

/** Two margins of one requirement, the smaller relative margin first. */
export type MarginSpan = readonly [CheckMargin, CheckMargin];

/** A table by what it is for: the names of the blocks down to the transistor that reads it, and the
 *  condition. */
export interface TableOf {
  readonly path: readonly string[];
  readonly key: ConditionKey;
}

/** The tables that keep lengths out of a search, because every table that it reads has to store them. */
export interface Unshared {
  /** Tables that store different lengths: the first transistor of each. */
  readonly apart?: readonly TableOf[];
  /** Tables that don't store the length that their transistor then has, where that follows from the one
   *  that is searched, such as `2*L_in`. */
  readonly follow?: readonly TableOf[];
}

/** Why no stored length can be tried. Without any of the first four, no table is there. */
export interface NoLength extends Unshared {
  /** A table that holds no lengths. */
  readonly empty?: TableOf;
  /** The stored lengths next to the range that the sheet accepts, where that range holds none: one below
   *  it, one above it or both. */
  readonly around?: readonly number[];
  /** What keeps out the lengths that some of the tables store in that range. */
  readonly leftOut?: Unshared;
}

/** Why a search found no value. */
export type NoValue =
  /** Two limits leave no value between them: `near` allows only values away from the preferred end,
   *  and `far` only values closer to it. `short` is the margin of `near` at the last value that `far`
   *  allows. A feasible range is searched from its lower end. */
  | {
      readonly why: 'conflict';
      readonly near: AllowedBy;
      readonly far: AllowedBy;
      readonly short?: CheckMargin;
    }
  /** One requirement fails at every value tried: its best margin, and the value it has it at. */
  | {
      readonly why: 'never';
      readonly by: Limit;
      readonly best: CheckMargin & { readonly at: number };
      readonly span: MarginSpan;
    }
  /** The design has no answer at any value tried. */
  | { readonly why: 'no-answer'; readonly by: Limit }
  /** No stored length can be tried. */
  | ({ readonly why: 'no-length' } & NoLength);
