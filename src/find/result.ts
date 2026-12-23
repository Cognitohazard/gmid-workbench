// What a search over the values of a choice reports: what stops the choice, what each requirement
// allows, and why no value passes. Pure; zero DOM.

import type { PointAt } from '../corners';
import type { CheckMargin, CornerKey, Line } from '../sheet';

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
  /** The range holds no length that the tables hold and that can be drawn. */
  | { readonly why: 'no-length'; readonly table?: readonly [number, number] }
  /** The length before it in the order was not found, so it was not searched. */
  | { readonly why: 'waits'; readonly on: string };
