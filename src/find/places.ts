// Where a choice is searched: the two ends of its range, the values between them that are tried, and
// the scale that every value a search can give lies on. Pure; zero DOM.

import { conditionKeyOf } from '../condition';
import type { PointProbe } from '../corners';
import { lengthsIn, SAME_LENGTH, sameLength, sharedLengths } from '../sheet/lengths';
import type { AnyTable } from '../types';
import { PATH_SEP, devicesIn } from '../sheet';
import type { NoStep, SheetVar, SideValues } from '../sheet';
import { chainOf } from '../sheet/depends';
import { lengthsFrom, setBy } from '../sheet/setters';
import { fingerChoices } from '../sheet/fingers';
import type { Values } from './readings';
import type { NoValue, TableOf, Unshared } from './result';

/** Where the search looked. */
export interface FindRange {
  /** The lengths that every table it reads holds, inside the range that the sheet accepts, shortest
   *  first. A search returns no other length, because a table says nothing of the ones between. */
  readonly stored: readonly number[];
  /** The shortest and the longest length that every table it reads holds. */
  readonly table: readonly [number, number];
  /** What keeps out the other lengths of the tables. Absent where every length in the range is tried. */
  readonly leftOut?: Unshared;
}

/** The values that a search can give one choice, each with a whole number as its place, so that two
 *  values are the same exactly when their places are. A value between two of them, such as one that
 *  the designer typed, has a place between two whole numbers. */
export interface Scale {
  readonly at: (value: number) => number;
  readonly value: (n: number) => number;
  /** Every value is above zero, so the margins are read along equal ratios of it. */
  readonly ratios: boolean;
}

/** The scale of one choice, and the places on it that a search tries. */
export interface Steps extends Scale {
  /** The two ends of the range and the places between them that are tried, lowest first. A
   *  requirement can pass, fail and pass again over the range, so its two ends don't say what
   *  happens between them. */
  readonly stops: readonly number[];
  /** The choice is a current. */
  readonly current?: true;
}

/** A number without the rounding noise of the calculation it comes from. */
const clean = (x: number): number => Number(x.toPrecision(12));

/** Every whole number of `step`. */
const evenScale = (step: number, ratios: boolean): Scale => ({
  ratios,
  at: (x) => clean(x / step),
  value: (n) => clean(n * step),
});

/** The digits of a value that is not a length. */
const DIGITS = 4;
const FIRST = 10 ** (DIGITS - 1);
const PER_DECADE = 9 * FIRST;
/** The numbers above zero with that many digits. */
const digitScale: Scale = {
  ratios: true,
  at: (x) => {
    const [digits, decade] = x.toExponential(11).split('e').map(Number);
    return clean(decade * PER_DECADE + (digits - 1) * FIRST);
  },
  value: (n) => {
    const decade = Math.floor(n / PER_DECADE);
    return clean((n - decade * PER_DECADE + FIRST) * 10 ** (decade - DIGITS + 1));
  },
};

/** The values of a list, lowest first, each with its index as its place. */
function listScale(list: readonly number[]): Scale {
  const last = list.length - 1;
  // The two values around the place, or the two next to it outside the list.
  const from = (i: number): number => Math.min(Math.max(i, 0), Math.max(last - 1, 0));
  const step = (i: number): number => (last ? list[i + 1] - list[i] : list[0]);
  return {
    ratios: true,
    at: (x) => {
      const near = list.findIndex((v) => sameLength(x, v));
      if (near >= 0) return near;
      const i = from(list.findIndex((v) => v > x) - 1);
      const k = x > list[last] ? from(last) : i;
      return k + (x - list[k]) / step(k);
    },
    value: (n) => {
      if (Number.isInteger(n) && n >= 0 && n <= last) return list[n];
      const k = from(Math.floor(n));
      return clean(list[k] + (n - k) * step(k));
    },
  };
}

/** What gives an end of the range that a choice is searched in: the range that the designer accepts,
 *  what the tables hold, or the range that a sweep of the choice walks (`min` and `max`). */
export type EndSource = 'range' | 'table' | 'sweep';

/** Where a choice is searched: the two ends, and what gives each. */
export interface SearchedRange {
  readonly lo: number;
  readonly hi: number;
  readonly ends: readonly [EndSource, EndSource];
  /** How a designer reads the values between the ends: a length, a current and any range of a decade
   *  or more in equal ratios, and gm/ID in equal steps. */
  readonly scale: 'log' | 'linear';
  /** The only values that it can have, where the choice is a length: the lengths of the tables [m]. */
  readonly lengths?: readonly number[];
}

/** The same with the values that are tried. */
export interface Place {
  readonly steps: Steps;
  readonly ends: SearchedRange['ends'];
  readonly scale: SearchedRange['scale'];
  /** What a result says of the range, where the choice is a length. */
  readonly length?: FindRange;
}

/** The most that gm/ID moves between two values that are tried [1/V]. */
const GM_ID_STEP = 1.5;
/** How many steps any other range is tried in. */
const STEPS = 8;

/** `count` steps of the range from `lo` to `hi`, on a scale that also holds the value `here`: equal
 *  ratios where a designer reads the range on a logarithmic scale, and equal differences otherwise. */
function evenSteps(
  lo: number,
  hi: number,
  count: number,
  here: number,
  read: SearchedRange['scale'],
): Steps {
  const scale =
    Math.min(lo, here) > 0
      ? digitScale
      : evenScale(10 ** (Math.floor(Math.log10(hi - lo)) - DIGITS + 1), false);
  const inner = Array.from({ length: count - 1 }, (_, i) => {
    const part = (i + 1) / count;
    return Math.round(scale.at(read === 'log' ? lo * (hi / lo) ** part : lo + (hi - lo) * part));
  });
  const [first, last] = [scale.at(lo), scale.at(hi)];
  const stops = [first, ...new Set(inner.filter((n) => n > first && n < last)), last];
  return { ...scale, stops };
}

/** The values from `lo` to `hi` that are tried for anything but a length or a gm/ID, on a scale that holds
 *  the value `here`: in equal ratios over a decade or more, or with `inRatios`. */
export function placeBetween(
  lo: number,
  hi: number,
  here: number,
  inRatios = false,
): Pick<Place, 'steps' | 'scale'> {
  const scale = lo > 0 && (inRatios || hi / lo >= 10) ? 'log' : 'linear';
  return { steps: evenSteps(lo, hi, STEPS, here, scale), scale };
}

/**
 * Where the choice `p` is searched, or why it can't be. The range that the designer accepts comes
 * first. Without one, a choice that sets the length or the gm/ID of a transistor is searched over
 * what the tables hold, and any other choice over the range that a sweep of it walks. Undefined
 * where nothing gives a range. What the tables hold for a gm/ID depends on the design: it is read with
 * the choices of `at` at the values given.
 */
export function placeFor(
  probe: PointProbe,
  p: SheetVar,
  at: Values = {},
): Place | NoValue | undefined {
  // Between two finger widths there is no table to try.
  if (fingerChoices(probe.doc).has(p.name)) return undefined;
  const here = at[p.name] ?? p.value;
  const { min, max } = p.range ?? {};
  const inside = (
    [lo, hi]: readonly [number, number],
    source: EndSource,
  ): Pick<Place, 'ends'> & { lo: number; hi: number } => ({
    lo: Math.max(lo, min ?? -Infinity),
    hi: Math.min(hi, max ?? Infinity),
    ends: [
      min !== undefined && min >= lo ? 'range' : source,
      max !== undefined && max <= hi ? 'range' : source,
    ],
  });
  const devices = (quantity: 'L' | 'gm_id') =>
    (setBy(probe.doc, quantity).get(p.name) ?? []).map(chainOf);

  if (devices('L').length) {
    const length = lengthsOf(probe, p, at);
    if ('why' in length) return length;
    return {
      steps: { ...listScale(length.stored), stops: length.stored.map((_, i) => i) },
      ends: inside(length.table, 'table').ends,
      scale: 'log',
      length,
    };
  }

  const placed = devices('gm_id').flatMap((c) => {
    const range = gmIdsOf(probe, c, at);
    return range ? [range] : [];
  });
  if (placed.length) {
    const table = [
      Math.max(...placed.map(([lo]) => lo)),
      Math.min(...placed.map(([, hi]) => hi)),
    ] as const;
    // Rounded inwards, so that the table holds both ends.
    const { at, value } = digitScale;
    const held = [value(Math.ceil(at(table[0]))), value(Math.floor(at(table[1])))] as const;
    const { lo, hi, ends } = inside(held, 'table');
    if (!(lo < hi)) return undefined;
    const steps = evenSteps(lo, hi, Math.ceil((hi - lo) / GM_ID_STEP), here, 'linear');
    return { steps, ends, scale: 'linear' };
  }

  const lo = min ?? p.min;
  const hi = max ?? p.max;
  if (lo === undefined || hi === undefined || !(lo < hi)) return undefined;
  const current = p.unit === 'A';
  const { steps, scale } = placeBetween(lo, hi, here, current);
  return {
    steps: { ...steps, ...(current ? { current: true as const } : {}) },
    scale,
    ends: [min === undefined ? 'sweep' : 'range', max === undefined ? 'sweep' : 'range'],
  };
}

/** The lowest and the highest gm/ID that the table gives the transistor at `chain`, at its length and
 *  its voltages in the design with the choices of `set` at the values given. Undefined where it is not sized. */
function gmIdsOf(
  probe: PointProbe,
  chain: readonly { readonly name: string }[],
  set: Values,
): readonly [number, number] | undefined {
  const { result } = probe.at(set, probe.points[0]).run;
  const path = chain.map(({ name }) => name).join(PATH_SEP);
  const [found] = result ? devicesIn(result, (t, device) => (device === path ? [t] : [])) : [];
  return found?.sizing?.gmIds;
}

/** A sheet, with the tables of each of its transistors. */
export type SheetOnTables = Pick<PointProbe, 'doc' | 'tables'>;

/** The lengths that a search tries for the choice `p` (lengthsOf). There are none where the tables share none in its
 *  range. Undefined where `p` is not the length of a transistor. */
export function lengthsTried(on: SheetOnTables, p: SheetVar): readonly number[] | undefined {
  if (!setBy(on.doc, 'L').has(p.name)) return undefined;
  const length = lengthsOf(on, p, {});
  return 'why' in length ? [] : length.stored;
}

/** What the table of a transistor says of the lengths that a search tries. */
interface TableRead {
  readonly table: TableOf;
  readonly values: AnyTable;
  readonly lengths: readonly number[];
  /** The length that its transistor has where the searched one is `l`. Undefined where it follows from a
   *  calculated value too. */
  readonly own: (l: number) => number | undefined;
  /** Whether it stores that length. One that follows from a calculated value is no choice, so it can lie
   *  between two stored ones. */
  readonly holds: (l: number) => boolean;
}

/** The tables of each transistor whose length is the length `p` or follows from it. */
const readsOf = (probe: SheetOnTables, p: SheetVar, beside: Values): TableRead[] =>
  lengthsFrom(probe.doc, p.name).flatMap(({ of, at }) => {
    const path = chainOf(of).map((m) => m.name);
    return probe.tables(chainOf(of)).map((values): TableRead => {
      const lengths = lengthsIn(values);
      const own = (l: number): number | undefined => at({ ...beside, [p.name]: l });
      const holds = (l: number): boolean => {
        const x = own(l);
        return x === undefined || lengths.some((y) => sameLength(x, y));
      };
      return { table: { path, key: conditionKeyOf(values.id) }, values, lengths, own, holds };
    });
  });

/** The transistors that have the length `p` itself, and not one that follows from it, such as `2*L_in`. With
 *  the lengths that some of their tables store, and those that all of them store. */
function sharedBy(all: readonly TableRead[]) {
  const direct = all.filter(({ own, lengths }) => lengths.every((l) => sameLength(own(l) ?? 0, l)));
  const candidates = distinctLengths(direct.flatMap(({ lengths }) => lengths));
  const common = sharedLengths([candidates, ...direct.map(({ lengths }) => lengths)]);
  return { direct, candidates, common };
}

/** What the length `p` goes to on its two sides in the tables at the points of `probe`. Undefined where no transistor
 *  that has this length has a table there. */
export function lengthsBeside(probe: PointProbe, p: SheetVar): SideValues | undefined {
  const { direct, common } = sharedBy(readsOf(probe, p, {}));
  if (!direct.length) return undefined;
  const { min = 0, max = Infinity } = p.range ?? {};
  const nearest = (way: 1 | -1): number | NoStep => {
    const isBeyond = (l: number): boolean => way * (l - p.value) > 0 && !sameLength(l, p.value);
    const beyond = common.filter(isBeyond);
    if (!beyond.length)
      return direct.every(({ lengths }) => lengths.some(isBeyond)) ? 'apart' : 'table';
    const next = way > 0 ? beyond[0] : beyond[beyond.length - 1];
    return next >= min * (1 - SAME_LENGTH) && next <= max * (1 + SAME_LENGTH) ? next : 'range';
  };
  return { more: nearest(1), less: nearest(-1) };
}

/** The lengths that a search of the length `p` tries: each one that every table stores, inside what the
 *  sheet accepts. A length that follows from it, such as `2*L_in`, is stored too. */
function lengthsOf(probe: SheetOnTables, p: SheetVar, beside: Values): FindRange | NoValue {
  const all = readsOf(probe, p, beside);
  const without = all.find(({ lengths }) => !lengths.length);
  if (!all.length || without)
    return { why: 'no-length', ...(without ? { empty: without.table } : {}) };
  const { direct, candidates, common } = sharedBy(all);
  if (!common.length) return { why: 'no-length', apart: apartIn(direct, candidates) };
  /** The tables that don't store what follows from some of the lengths. */
  const followers = (of: readonly number[]): TableOf[] =>
    all.filter(({ holds }) => !of.every(holds)).map((r) => r.table);
  const shared = common.filter((l) => all.every(({ holds }) => holds(l)));
  if (!shared.length) {
    const alone = all.filter(({ holds }) => !common.some(holds)).map((r) => r.table);
    return { why: 'no-length', follow: alone.length ? alone : followers(common) };
  }
  const table = [shared[0], shared[shared.length - 1]] as const;
  const { min = 0, max = Infinity } = p.range ?? {};
  const [first, last] = [min * (1 - SAME_LENGTH), max * (1 + SAME_LENGTH)];
  const accepted = (of: readonly number[]): number[] => of.filter((l) => l >= first && l <= last);
  const follow = followers(accepted(common));
  const left: Unshared = {
    ...(accepted(candidates).length > accepted(common).length
      ? { apart: distinctTables(direct).map((r) => r.table) }
      : {}),
    ...(follow.length ? { follow } : {}),
  };
  const leftOut = left.apart || left.follow ? { leftOut: left } : {};
  const stored = accepted(shared);
  if (stored.length) return { stored, table, ...leftOut };
  const around = [shared.filter((l) => l < first).pop(), shared.find((l) => l > last)];
  return { why: 'no-length', around: around.flatMap((l) => l ?? []), ...leftOut };
}

/** Each table once, with the first transistor that reads it. */
const distinctTables = (reads: readonly TableRead[]): TableRead[] =>
  reads.filter((r, i) => reads.findIndex(({ values }) => values === r.values) === i);

/** A transistor, by the names of the blocks down to it, with a length. */
export interface TransistorLength {
  readonly path: readonly string[];
  readonly length: number;
}

/** The lengths to simulate before the length `p` can be `l`: each one that a transistor then has and that
 *  a table of it does not store. One simulation is enough for all the transistors that read one table, so
 *  the first one names it. */
export function toSimulate(probe: PointProbe, p: SheetVar, l: number): TransistorLength[] {
  const out: TransistorLength[] = [];
  const named: { readonly values: AnyTable; readonly length: number }[] = [];
  for (const { table, values, own, holds } of readsOf(probe, p, {})) {
    const length = clean(own(l) ?? l);
    if (holds(l) || named.some((n) => n.values === values && sameLength(n.length, length)))
      continue;
    named.push({ values, length });
    const { path } = table;
    if (!out.some((o) => o.path.join() === path.join() && sameLength(o.length, length)))
      out.push({ path, length });
  }
  return out;
}

/** The lengths of a list once each, shortest first. */
const distinctLengths = (list: readonly number[]): number[] =>
  [...list]
    .sort((a, b) => a - b)
    .map(clean)
    .filter((l, i, sorted) => i === 0 || !sameLength(sorted[i - 1], l));

/** The tables that have no length in common: two of them where two are enough, and else all. */
function apartIn(reads: readonly TableRead[], candidates: readonly number[]): TableOf[] {
  const meet = (some: readonly TableRead[]): boolean =>
    candidates.some((l) => some.every(({ holds }) => holds(l)));
  for (const [i, a] of reads.entries())
    for (const b of reads.slice(i + 1)) if (!meet([a, b])) return [a.table, b.table];
  return reads.map(({ table }) => table);
}

export const searchedIn = ({
  steps: { stops, value },
  ends,
  scale,
  length,
}: Place): SearchedRange => ({
  lo: value(stops[0]),
  hi: value(stops[stops.length - 1]),
  ends,
  scale,
  ...(length ? { lengths: length.stored } : {}),
});

/** The same place, where a length that the sheet has now is one of the values that are tried, although
 *  the tables do not store it. */
export const withLength = (place: Place, length: number): Place => {
  if (!place.length || place.length.stored.some((l) => sameLength(length, l))) return place;
  const tried = [...place.length.stored, length].sort((a, b) => a - b);
  return { ...place, steps: { ...listScale(tried), stops: tried.map((_, i) => i) } };
};

/** The value in the middle of the ones that are tried. */
export const middle = ({ stops, value }: Steps): number => value(stops[stops.length >> 1]);
