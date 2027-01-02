// The places at which one design is checked together: its design point, and its sizes at corners and at the ends of its
// operating range. Each place has node voltages and currents of its own, and the design point gives it every size. Pure;
// zero DOM.

import { REGION_OPS } from '../checks';
import type { Compared, Conditions } from '../conditions';
import { joined, type Problem, type Sum } from '../cut';
import type { Ranges } from '../divide';
import type { Region } from '../types';
import type { SaidAt } from '../unknowns';

/** One limit that a design has to keep. */
export interface Aim extends Compared {
  readonly op: '>=' | '<=';
  /** How much of a margin that all targets share counts for this one. A value that has to be equal to another one leaves
   *  less room. */
  readonly share: number;
}

/** What a design has to do at one place. */
export interface Aims {
  /** The critical requirements of the sheet. Each of them can be met with a margin. */
  readonly targets: readonly Aim[];
  /** What only has to hold, such as the least voltage across a current source. */
  readonly limits: readonly Aim[];
  /** That transistors are in their stated regions, each as the requirement at the level of the transistor says it. */
  readonly regions: readonly Aim[];
}

/** The stated region of each transistor by its path. */
export const regionsIn = ({ regions }: Aims): ReadonlyMap<string, Region> =>
  new Map(
    regions.map(({ left: { at }, op }) => [
      at,
      op === REGION_OPS.saturation ? 'saturation' : 'triode',
    ]),
  );

/** A tolerance of this part takes the whole margin of the other targets. */
export const WIDE_TOLERANCE = 0.1;

/** The limits of a requirement. A value that has to be equal to another one is at most the tolerance below it or above
 *  it. */
export function limitsOf({ left, op, right }: Compared, tolPct = 0): readonly Aim[] {
  if (op !== '==') return [{ left, op, right, share: 1 }];
  const part = tolPct / 100;
  const share = Math.min(part / WIDE_TOLERANCE, 1);
  const end = (op: Aim['op'], sign: string): Aim => ({
    ...{ left, op, share },
    right: { ...right, expr: `(${right.expr}) ${sign} ${part} * abs(${right.expr})` },
  });
  return [end('>=', '-'), end('<=', '+')];
}

/** One place. */
export interface Place extends Aims {
  readonly conditions: Conditions;
  /** What the design point gives this place: each value here by its id, with its expression there. */
  readonly given: ReadonlyMap<string, SaidAt>;
}

/** Several places as one problem. The first one is the design point. */
export interface Places {
  readonly all: readonly Place[];
  /** What the goal of the sheet makes small at the design point: the product of these. */
  readonly small: readonly SaidAt[];
  /** Where the values of each place start. */
  readonly starts: readonly number[];
  readonly problem: Problem;
  /** Whether the limits hold for the tables with their error and past their ends too. */
  readonly isProof: boolean;
  /** The same with everything that a design has to do, so that this cuts the ranges too. */
  readonly withAims: Problem;
}

/** The places with what the values can be. */
export interface PlacesOver {
  readonly places: Places;
  readonly ranges: Ranges;
}

/** The same for a proof that no design is there. A transistor can be past an end of its table in it. */
export function asProof({ places, ranges: { low, high } }: PlacesOver): PlacesOver {
  const { values } = places.problem;
  return {
    places: { ...places, isProof: true },
    ranges: {
      low: low.map((x, i) => values[i].beyond?.[0] ?? x),
      high: high.map((x, i) => values[i].beyond?.[1] ?? x),
    },
  };
}

/** Joins places. Each value that the design point gives is the same at both. */
export function placesOf(all: readonly Place[], small: readonly SaidAt[]): Places {
  const first = all[0].conditions;
  const starts: number[] = [];
  let count = 0;
  for (const { conditions } of all) {
    starts.push(count);
    count += conditions.names.length;
  }
  const given = all.flatMap(({ conditions, given: own }, place) =>
    [...own]
      .filter(([id]) => conditions.names.includes(id))
      .map(([id, said]) => {
        const by = conditions.written.unknowns.standsFor(id);
        const isLog = 'isLog' in by && by.isLog;
        const here = { expr: 'x', at: '', binds: { x: id } };
        return {
          at: starts[place] + conditions.names.indexOf(id),
          terms: all.map((_, i) => {
            if (i === 0) return first.termOf(said, isLog);
            const less = ({ term, times }: { term: number; times: number }) => ({
              ...{ term, times: -times },
            });
            return i === place ? conditions.termOf(here, isLog).map(less) : [];
          }),
        };
      }),
  );
  const aims = all.map((place) => [
    ...place.conditions.meeting([...place.targets, ...place.limits]),
    ...place.conditions.inRegions(regionsIn(place)),
  ]);
  // The terms above are new ones, so each problem is read after them.
  const problemWith = (more: readonly (readonly Sum[])[]): Problem => {
    const problem = joined(
      all.map(({ conditions }, i) => conditions.and(more[i] ?? [])),
      given.map(({ terms }) => terms),
    );
    const setBy = problem.setBy.slice();
    given.forEach(({ at }, i) => (setBy[at] = problem.sums.length - given.length + i));
    return { ...problem, setBy };
  };
  return {
    ...{ all, small, starts, isProof: false },
    ...{ problem: problemWith([]), withAims: problemWith(aims) },
  };
}
