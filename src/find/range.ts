// The feasible range of one choice: the values around its present one at which every hard requirement
// passes, while the other choices stay as they are. Pure; zero DOM.

import type { ConditionKey } from '../types';
import { pointProbe, type CharacterizedDevice, type DeviceLookup } from '../corners';
import {
  choiceKnobs,
  nameIn,
  sweepable,
  type LinedSheet,
  type RunOptions,
  type SheetVar,
  type SideValues,
} from '../sheet';
import { findableLengths } from './inputs';
import {
  lengthsBeside,
  middle,
  placeFor,
  searchedIn,
  type SearchedRange,
  type Steps,
} from './places';
import { Readings } from './readings';
import type { Limit, NoValue } from './result';
import { ChoiceSearch, type End, type Reach, type Stretch, type Way } from './step';
import type { KnownShare } from './fade';

/** A sheet and the points it is checked at, as runConditions takes them. */
export type SheetAsked = [
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  opts?: Pick<RunOptions, 'settings'>,
];

/** One end of a feasible range. */
export interface RangeEnd {
  /** The last value that passes. */
  readonly at: number;
  /** What fails one step beyond it. Absent where the range that was searched ends there. */
  readonly by?: Limit;
  /** The first value beyond it that was tried and fails. */
  readonly fails?: number;
  /** A value further on where `by` passes again. */
  readonly again?: number;
}

/** A value at which a requirement misses, with its largest miss as a part of its table error. Below 1 the table
 *  cannot tell the miss from a pass, so the design with that value is borderline. */
export interface NearValue {
  readonly at: number;
  readonly share: number;
}

/** How close the values outside a range are to passing: stretches of values, each lowest first. Between two values
 *  of a stretch, the share is close to a straight line, and nothing is left of it at 2 (GONE). For a length, each
 *  stretch is one stored length with a share below 1. */
export type NearValues = readonly (readonly NearValue[])[];

/** The values of one choice at which every hard requirement passes at every checked point, while the
 *  other choices stay as they are. */
export interface FeasibleRange {
  readonly name: string;
  /** Where the search looked. Absent where nothing gives a range. */
  readonly searched?: SearchedRange;
  /** The lower and the upper end. Absent where no value that was tried passes; `none` then says
   *  why, unless nothing gives a range. */
  readonly ends?: readonly [RangeEnd, RangeEnd];
  readonly none?: NoValue;
  /** The values outside the range that miss by about the error of the table. A stretch that is too thin to see on the
   *  range that was searched is left out. */
  readonly near?: NearValues;
}

/** The params that a feasible range or a map can move: each choice, and any other param with the ends of a sweep
 *  (withEnds), such as a target. */
export const movable = (doc: LinedSheet): SheetVar[] => {
  const choices = choiceKnobs(doc);
  return doc.params.filter((p) => sweepable(p) || choices.includes(p));
};

/** Where feasibleRange searches each param that it can move, by name: undefined where its range holds no
 *  length that can be drawn. One that nothing gives a range is left out. It evaluates one design
 *  at most. */
export function searchedRanges(...asked: SheetAsked): Map<string, SearchedRange | undefined> {
  const probe = pointProbe(...asked);
  return new Map(
    movable(probe.doc).flatMap((p) => {
      const place = placeFor(probe, p);
      if (!place) return [];
      return [[p.name, 'why' in place ? undefined : searchedIn(place)] as const];
    }),
  );
}

/** What each choice of `doc` that is the length of a transistor goes to on its two sides, by name: the next longer
 *  and the next shorter length that the tables store at the condition `key`, for sheetSensitivities. Every table of
 *  the transistors that have this length stores it, and a length that follows from it can lie between two stored
 *  ones. It evaluates nothing. */
export function nextLengths(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
): Map<string, SideValues> {
  const probe = pointProbe(doc, primaryDevice, [key], deviceOf);
  const lengths = findableLengths(probe.doc);
  return new Map(
    choiceKnobs(probe.doc).flatMap((p) => {
      const beside = lengths.has(p.name) ? lengthsBeside(probe, p) : undefined;
      return beside ? [[p.name, beside] as const] : [];
    }),
  );
}

/**
 * The feasible range of the choice `name` of `doc`: the values around its present one at which every
 * hard requirement passes, at the points runConditions checks. Where the present value fails, it is
 * the range nearest to it. Each end is where one requirement just holds, with the complete design
 * checked there. Between the ends some values are tried, so the range passes at every value tried.
 * `at` is the name of the choice, or its address in the design, such as `M1.gm_id`, and the result has it as
 * `name`. A target with the ends of a sweep (withEnds) has such a range too. Pure; never throws.
 */
export function feasibleRange(at: string, ...asked: SheetAsked): FeasibleRange {
  const probe = pointProbe(...asked);
  const name = nameIn(probe.doc, at);
  const p = movable(probe.doc).find((q) => q.name === name);
  const place = p && placeFor(probe, p);
  if (!p || !place) return { name: at };
  if ('why' in place) return { name: at, none: place };
  const { steps } = place;
  const searched = searchedIn(place);
  const readings = new Readings(probe, { [name]: middle(steps) });
  const { search, got, range } = searchAround(p, readings, steps);
  const near = nearValues(search.near(got, !!searched.lengths), steps);
  return { name: at, searched, ...range, ...(near.length ? { near } : {}) };
}

/** The shares that a search found, at the values of its places. */
export const nearValues = (
  near: readonly (readonly KnownShare[])[],
  { value }: Steps,
): NearValues => near.map((stretch) => stretch.map(({ n, share }) => ({ at: value(n), share })));

type Ends = Pick<FeasibleRange, 'ends' | 'none'>;

/** The values around the present one of `p` at which every hard requirement passes, or why there are
 *  none. */
export const rangeAround = (...asked: Parameters<typeof searchAround>): Ends =>
  searchAround(...asked).range;

/** The same with the search that found it. */
function searchAround(
  { name, value: here }: Pick<SheetVar, 'name' | 'value'>,
  readings: Readings,
  steps: Steps,
  reach?: Reach,
): { search: ChoiceSearch; got: readonly Stretch[] | NoValue; range: Ends } {
  const { at, value } = steps;
  const search = new ChoiceSearch(name, 'min', readings, steps, {});
  const got = search.around(at(here), reach);
  if ('why' in got) return { search, got, range: { none: got } };
  const end = ({ at, by, fails, again }: End, way: Way): RangeEnd => ({
    at: value(at),
    ...(by ? { by: search.limit(by, at, way) } : {}),
    ...(fails === undefined ? {} : { fails: value(fails) }),
    ...(again === undefined ? {} : { again: value(again) }),
  });
  const [[lo, hi]] = got;
  return { search, got, range: { ends: [end(lo, -1), end(hi, 1)] } };
}
