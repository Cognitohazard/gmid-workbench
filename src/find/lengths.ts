// The lengths that the requirements set, each found from the end of its range that the designer
// prefers. Pure; zero DOM.

import type { ConditionKey } from '../types';
import { pointProbe, type CharacterizedDevice, type DeviceLookup } from '../corners';
import {
  finds,
  type LinedSheet,
  type RunOptions,
  type SheetDoc,
  type SheetRefIndex,
} from '../sheet';
import { findOrderOf, foundFor } from './inputs';
import { middleOf, placeFor, toSimulate, type FindRange, type TransistorLength } from './places';
import { Readings } from './readings';
import type { AllowedBy, Limit, NoValue } from './result';
import { ChoiceSearch, sideOf } from './step';

/** What was found for one length, and why. */
export interface LengthFound {
  /** The param. */
  readonly name: string;
  readonly prefer: 'min' | 'max';
  readonly range?: FindRange;
  /** The length. Absent where none was found; `none` then says why. */
  readonly value?: number;
  readonly none?: NoValue;
  /** What fails at the next stored length closer to the preferred end. Absent where the found length is
   *  at that end of the range: no requirement limits it. */
  readonly by?: Limit;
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
  /** The other lengths of the order while this one was searched: found before it, or at the value
   *  typed. */
  readonly beside: Readonly<Record<string, number>>;
  /** The requirements that fail whatever the length is, which the search leaves to the verdict. */
  readonly unmoved: readonly Limit[];
  /** The rest of the reasons, where they were asked for. */
  readonly reasons?: LengthReasons;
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

/** What a search found for every length a sheet gives it, in the order they were found. */
export interface FindResult {
  readonly lengths: readonly LengthFound[];
  /** The inputs all of them were found for (foundFor). */
  readonly for: string;
}

/** How far a search is: the length it is on, and how many values of it were evaluated. */
export interface FindProgress {
  readonly name: string;
  readonly count: number;
}

export interface FindOptions extends Pick<RunOptions, 'settings'> {
  /** Called each time a further length was evaluated. */
  readonly onProgress?: (p: FindProgress) => void;
}

/** A search that found its lengths and can still be asked for the rest of its reasons (searchLengths). */
export interface LengthsSearch {
  readonly result: FindResult;
  /** `result` with the reasons of every length: its other limit, and what each requirement allows.
   *  It evaluates more lengths, and changes nothing that was found. */
  reasons(): FindResult;
}

/**
 * Find every length `doc` gives to the search, one after the other in its order. A length is
 * searched with the ones before it at the value found for them, and the ones after it at the value
 * typed. Each is asked about at the points runConditions checks: the design is sized at `base`, and
 * held at the ends of its operating range and at the other conditions of `keys`. The result is not
 * written on the sheet (withFindResult). Pure. It throws only for a document in a format that is not read
 * here (foundFor).
 */
export function searchLengths(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: FindOptions = {},
): LengthsSearch {
  const inputs = foundFor(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const order = findOrderOf(doc);
  const values: Record<string, number> = Object.fromEntries(
    doc.params.filter(finds).map((p) => [p.name, p.value]),
  );
  const readings = new Readings(
    probe,
    middleOf(probe, doc.params.filter(finds)),
    () => {},
    'length',
  );
  const searches: ((reasons: boolean) => LengthFound)[] = [];
  const lengths: LengthFound[] = [];
  let missing: string | undefined;
  for (const name of order) {
    const p = doc.params.find((q) => q.name === name)!;
    const prefer = p.prefer!;
    const { [name]: _own, ...beside } = values;
    const none = (why: NoValue): LengthFound => ({
      name,
      prefer,
      none: why,
      tried: [],
      count: 0,
      beside,
      unmoved: [],
    });
    if (missing !== undefined) {
      lengths.push(none({ why: 'waits', on: missing }));
      continue;
    }
    const place = placeFor(probe, p, beside) ?? { why: 'no-length' };
    if ('why' in place) {
      lengths.push(none(place));
      missing = name;
      continue;
    }
    const search = new ChoiceSearch(name, prefer, readings, place.steps, beside, (count) =>
      opts.onProgress?.({ name, count }),
    );
    const got = search.first();
    const found = 'why' in got ? undefined : got;
    const between = search.between(found);
    const result = (reasons: boolean): LengthFound => {
      const more = found && reasons ? { reasons: search.reasons(found) } : {};
      return {
        name,
        prefer,
        range: place.length,
        ...(found ? { value: place.steps.value(found.at) } : { none: got as NoValue }),
        ...(found?.by ? { by: search.limit(found.by, found.at, sideOf(prefer)) } : {}),
        ...(between
          ? {
              between: {
                lengths: between.values,
                at: between.at,
                simulate: toSimulate(probe, p, beside, between.at),
              },
            }
          : {}),
        ...search.asked(),
        beside,
        ...more,
      };
    };
    searches.push(result);
    lengths.push(result(false));
    if (found) values[name] = place.steps.value(found.at);
    else missing = name;
  }
  return {
    result: { lengths, for: inputs },
    reasons: () => ({
      lengths: lengths.map((l, i) => searches[i]?.(true) ?? l),
      for: inputs,
    }),
  };
}

/** Every length `doc` gives to the search, with all of its reasons (searchLengths). */
export const findLengths = (...asked: Parameters<typeof searchLengths>): FindResult =>
  searchLengths(...asked).reasons();
