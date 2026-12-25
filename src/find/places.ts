// Where a choice is searched: the two ends of its range, the values between them that are tried, and
// the scale that every value a search can give lies on. Pure; zero DOM.

import type { PointProbe } from '../corners';
import type { AnyTable } from '../types';
import type { SheetBlockReport, SheetVar } from '../sheet';
import { chainOf } from '../sheet/depends';
import { setBy } from '../sheet/setters';
import { fingerChoices } from '../sheet/fingers';
import type { Values } from './readings';
import type { NoValue } from './result';

/** The step a length can be drawn in where no table gives one [m]. */
export const DEFAULT_DRAWING_GRID = 5e-9;

/** Where the search looked. */
export interface FindRange {
  /** The shortest and the longest length it can return: inside the range the sheet accepts and the
   *  lengths the tables hold, on the drawing grid. */
  readonly lo: number;
  readonly hi: number;
  /** The lengths it steps through, shortest first: `lo`, the lengths the tables store, and `hi`. */
  readonly stored: readonly number[];
  /** The shortest and the longest length that every table it reads holds. */
  readonly table: readonly [number, number];
  readonly grid: number;
  /** No table gives the drawing grid, so it is DEFAULT_DRAWING_GRID. */
  readonly gridAssumed?: true;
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

  const lengths = devices('L');
  if (lengths.length) {
    const length = lengthsOf([...new Set(lengths.flatMap((c) => probe.tables(c)))], p.range);
    if ('why' in length) return length;
    const scale = evenScale(length.grid, true);
    return {
      steps: { ...scale, stops: length.stored.map((l) => Math.round(scale.at(l))) },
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
  let at: Pick<SheetBlockReport, 'sizing' | 'blocks'> | undefined = probe.at(set, probe.points[0])
    .run.result;
  for (const { name } of chain) at = at?.blocks?.find((b) => b.name === name);
  return at?.sizing?.gmIds;
}

/** The lengths that the search steps through: those every table stores between the ends of what the
 *  sheet accepts, on the drawing grid. */
function lengthsOf(tables: readonly AnyTable[], accepts: SheetVar['range']): FindRange | NoValue {
  const axes = tables.map((t) => [...(t.grid.axes.find((a) => a.name === 'l')?.values ?? [])]);
  if (!axes.length || axes.some((a) => !a.length)) return { why: 'no-length' };
  const table = [
    Math.max(...axes.map((a) => a[0])),
    Math.min(...axes.map((a) => a[a.length - 1])),
  ] as const;
  // Where the tables give different grids, the coarsest one is drawn in all of them.
  const given = tables.flatMap((t) => t.meta.drawingGrid ?? []);
  const grid = given.length ? Math.max(...given) : DEFAULT_DRAWING_GRID;
  // A stored length is the product of a decimal number and a power of ten, so a step is reached to
  // within the rounding noise.
  const steps = (l: number): number => Number((l / grid).toPrecision(12));
  const lo = Math.ceil(steps(Math.max(table[0], accepts?.min ?? 0)));
  const hi = Math.floor(steps(Math.min(table[1], accepts?.max ?? Infinity)));
  if (!(lo <= hi)) return { why: 'no-length', table };
  const inside = axes.flat().map((l) => Math.round(steps(l)));
  const stored = [...new Set([lo, ...inside.filter((n) => n > lo && n < hi), hi])]
    .sort((a, b) => a - b)
    .map((n) => Number((n * grid).toPrecision(12)));
  return {
    lo: stored[0],
    hi: stored[stored.length - 1],
    stored,
    table,
    grid,
    ...(given.length ? {} : { gridAssumed: true as const }),
  };
}

export const searchedIn = ({ steps: { stops, value }, ends, scale }: Place): SearchedRange => ({
  lo: value(stops[0]),
  hi: value(stops[stops.length - 1]),
  ends,
  scale,
});

/** The value in the middle of the ones that are tried. */
export const middle = ({ stops, value }: Steps): number => value(stops[stops.length >> 1]);

/** The middle of the range of each of `params` that has one. */
export const middleOf = (probe: PointProbe, params: readonly SheetVar[]): Values =>
  Object.fromEntries(
    params.flatMap((p) => {
      const place = placeFor(probe, p);
      return place && 'steps' in place ? [[p.name, middle(place.steps)]] : [];
    }),
  );
