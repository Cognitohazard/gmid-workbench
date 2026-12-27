// The length that the requirements set, found from the end of its range that the designer prefers.
// Pure; zero DOM.

import type { ConditionKey } from '../types';
import { pointProbe, type CharacterizedDevice, type DeviceLookup } from '../corners';
import type { LinedSheet, RunOptions } from '../sheet';
import type { TableError } from '../sheet/tableshift';
import { foundFor, openLength } from './inputs';
import { middle, placeFor, toSimulate, type FindRange, type TransistorLength } from './places';
import { Readings } from './readings';
import type { AllowedBy, Limit, NoValue, RequirementRead } from './result';
import { ChoiceSearch, sideOf } from './step';

/** What was found for a length, and why. */
export interface LengthFound {
  /** The param. */
  readonly name: string;
  readonly prefer: 'min' | 'max';
  readonly range?: FindRange;
  /** The length. Absent where none was found; `none` then says why. */
  readonly value?: number;
  readonly none?: NoValue;
  /** What misses at the found length, each by less than the error of the table. The table then has no length
   *  that passes every requirement. */
  readonly misses?: readonly Limit[];
  /** The stored lengths at which the design has no answer and no requirement is known to fail, where no length
   *  passes. Absent where there is none. */
  readonly open?: readonly number[];
  /** What fails at the next stored length closer to the preferred end. Absent where the found length is
   *  at that end of the range: no requirement limits it. */
  readonly by?: Limit;
  /** The found length and that next one, each with what the requirement of `by` compares there. Where the found
   *  length misses, that length and the one with the next smaller misses, each with its largest miss. */
  readonly compared?: readonly LengthRead[];
  /** A length between two neighbours of the table at which the design could pass. It is an estimate from
   *  the margins at the two, and it is never the found one, because the table holds nothing there. */
  readonly between?: {
    readonly lengths: readonly [number, number];
    readonly at: number;
    /** What to simulate for it: the length itself, and each one that follows from it, where a table does
     *  not store it. */
    readonly simulate: readonly TransistorLength[];
  };
  /** The stored lengths tried, from the preferred end, and whether each passed. */
  readonly tried: readonly { readonly at: number; readonly passes: boolean }[];
  /** How many lengths were evaluated. */
  readonly count: number;
  /** The requirements that fail whatever the length is, which the search leaves to the verdict. */
  readonly unmoved: readonly Limit[];
  /** The rest of the reasons, where they were asked for. */
  readonly reasons?: LengthReasons;
}

/** A stored length with what one requirement compares there. */
export interface LengthRead {
  readonly length: number;
  readonly by: Limit;
  /** Absent where the design has no answer there, and at a length that passes beside one with no answer. */
  readonly read?: RequirementRead;
  /** The table error of the margin, where the requirement misses by less than that. */
  readonly tableError?: TableError;
}

/** What lies on the other side of a found length. */
export interface LengthReasons {
  /** The last length that passes on the way to the other end, with what fails at the next one.
   *  Absent where every stored length up to that end passes. */
  readonly far?: {
    readonly at: number;
    readonly by: Limit;
    /** The first stored length beyond it that was tried and fails. */
    readonly fails?: number;
    /** A stored length further on where `by` passes again. The others were not checked there. */
    readonly again?: number;
  };
  /** What each requirement that limits the length allows. */
  readonly allowed: readonly AllowedBy[];
}

/** What a search found for the length that a sheet leaves open. */
export interface FindResult {
  /** Absent where the sheet leaves none open. */
  readonly length?: LengthFound;
  /** The inputs that it was found for (foundFor). */
  readonly for: string;
}

export interface FindOptions extends Pick<RunOptions, 'settings'> {
  /** Called each time a further length was evaluated, with how many were. */
  readonly onProgress?: (count: number) => void;
}

/** A search that found its length and can still be asked for the rest of its reasons (searchLength). */
export interface LengthSearch {
  readonly result: FindResult;
  /** `result` with the reasons of the length: its other limit, and what each requirement allows. It
   *  evaluates more lengths, and changes nothing that was found. */
  reasons(): FindResult;
}

/**
 * Find the length that `doc` leaves open to the search. It is asked about at the points runConditions
 * checks: the design is sized at `base`, and held at the ends of its operating range and at the other
 * conditions of `keys`. The result is not written on the sheet (withFindResult). Pure.
 */
export function searchLength(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  opts: FindOptions = {},
): LengthSearch {
  const inputs = foundFor(doc, primaryDevice, keys, deviceOf, base, opts);
  const withLength = (length?: LengthFound): FindResult => ({
    ...(length ? { length } : {}),
    for: inputs,
  });
  const settled = (length?: LengthFound): LengthSearch => {
    const result = withLength(length);
    return { result, reasons: () => result };
  };
  const p = openLength(doc);
  if (!p) return settled();
  const { name, prefer } = p;
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, base, opts);
  const place = placeFor(probe, p) ?? { why: 'no-length' };
  if ('why' in place)
    return settled({ name, prefer, none: place, tried: [], count: 0, unmoved: [] });
  const { steps, length: range } = place;
  const readings = new Readings(probe, { [name]: middle(steps) }, () => {}, 'length');
  const search = new ChoiceSearch(name, prefer, readings, steps, {}, opts.onProgress);
  const got = search.first();
  const found = 'why' in got ? undefined : got;
  const between = search.between(found);
  const { near, next, open = [] } = found ? {} : search.nearest();
  const length: LengthFound = {
    name,
    prefer,
    range,
    ...(near
      ? {
          value: steps.value(near.at),
          misses: near.by.map((b) => search.limit(b, near.at)),
          compared: [near, ...(next ? [next] : [])].map((m) => search.missAt(m)),
        }
      : 'why' in got
        ? { none: got }
        : { value: steps.value(got.at) }),
    ...(open.length ? { open: open.map((n) => steps.value(n)) } : {}),
    ...(found?.by
      ? {
          by: search.limit(found.by, found.at, sideOf(prefer)),
          compared: search.compared(found.at, found.by),
        }
      : {}),
    ...(between
      ? {
          between: {
            lengths: between.values,
            at: between.at,
            simulate: toSimulate(probe, p, between.at),
          },
        }
      : {}),
    ...search.asked(),
  };
  return {
    result: withLength(length),
    reasons: () =>
      withLength(found ? { ...length, reasons: search.reasons(found), ...search.asked() } : length),
  };
}

/** The length that `doc` leaves open to the search, with all of its reasons (searchLength). */
export const findLength = (...asked: Parameters<typeof searchLength>): FindResult =>
  searchLength(...asked).reasons();
