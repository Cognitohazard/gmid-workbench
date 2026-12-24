// How far a value from outside the circuit can go, as its row in the Design tab shows it: the two ends,
// the bar between them, and what fails beyond each. It is data, so a test reads it without a browser.
//
// The bar has a scale of its own. What works takes the same part of every bar, so you see how close the
// design point is to each end.

import {
  choiceText,
  feasibleText,
  type Limit,
  type SheetVar,
  type WorksOver,
} from '@gmid/mostab-core';
import type { ComponentProps } from 'svelte';
import type BarTrack from './BarTrack.svelte';

type Track = ComponentProps<typeof BarTrack>;

/** Where what works begins and ends on the bar, in percent. */
const WORKS = [22, 78] as const;

/** One end of what works. */
export interface WorksOverEnd {
  /** The value, or how far the search went where nothing failed. */
  readonly text: string;
  /** What fails beyond it. Absent where nothing failed up to the end of the search. */
  readonly by?: Limit;
  /** What `text` says, in words. Absent where it is the value of an end. */
  readonly title?: string;
  /** Whether the range that the design must work over goes beyond it. */
  readonly isShort: boolean;
}

export interface WorksOverRow {
  /** What stands in place of the ends where no value was found. */
  readonly text?: string;
  /** What fails at every value that was tried. */
  readonly fails: readonly Limit[];
  readonly ends?: readonly [WorksOverEnd, WorksOverEnd];
  readonly bar?: Pick<Track, 'spans' | 'brackets'> & {
    readonly here: number;
    /** The range that the design must work over, in its parts inside and outside of what works. */
    readonly asked: readonly {
      readonly from: number;
      readonly to: number;
      readonly isOutside: boolean;
    }[];
  };
}

/** The place of a value on the bar in percent, where the values `ends` stand at `places`. */
function placeOn(
  { searched }: WorksOver,
  ends: readonly [number, number],
  places: readonly [number, number],
): (v: number) => number {
  const read = searched?.scale === 'log' ? Math.log : (v: number) => v;
  const [a, b] = ends.map(read);
  const [from, to] = places;
  // One value that works stands in the middle, on the scale of the whole search.
  const [start, perUnit] =
    b > a
      ? [from, (to - from) / (b - a)]
      : [50, 100 / (read(searched?.hi ?? NaN) - read(searched?.lo ?? NaN))];
  return (v) => {
    const place = start + perUnit * (read(v) - a);
    return place > 0 ? Math.min(place, 100) : 0;
  };
}

const drawn = (spans: Track['spans']): Track['spans'] => spans.filter((s) => s.to > s.from);

/** The row of what was found for the value `p`, whose number at the design point is `p.value`. */
export function worksOverRow(range: WorksOver, p: SheetVar): WorksOverRow {
  const { asked, isShort = [false, false], ends, none, fails = [] } = range;
  /** The asked range on a bar where the values from `lo` to `hi` work. */
  const askedOn = (at: (v: number) => number, lo: number, hi: number) =>
    asked === undefined
      ? []
      : [
          { from: at(asked[0]), to: at(Math.min(asked[1], lo)), isOutside: true },
          { from: at(Math.max(asked[0], lo)), to: at(Math.min(asked[1], hi)), isOutside: false },
          { from: at(Math.max(asked[0], hi)), to: at(asked[1]), isOutside: true },
        ].filter((s) => s.to > s.from);

  if (ends) {
    const [lo, hi] = ends;
    const [from, to] = [lo.by ? WORKS[0] : 0, hi.by ? WORKS[1] : 100];
    const at = placeOn(range, [lo.at, hi.at], [from, to]);
    const [low, high] = [at(lo.at), at(hi.at)];
    const end = (k: 0 | 1): WorksOverEnd => {
      const { at, by } = ends[k];
      const value = choiceText(at, p);
      if (by) return { text: value, by, isShort: isShort[k] };
      const title = `nothing fails ${k === 0 ? 'down' : 'up'} to ${value}`;
      return { text: `${k === 0 ? '<' : '>'}\u00a0${value}`, title, isShort: false };
    };
    return {
      fails: [],
      ends: [end(0), end(1)],
      bar: {
        spans: drawn([
          { kind: 'removed', from: 0, to: low },
          { kind: 'allowed', from: low, to: high },
          { kind: 'removed', from: high, to: 100 },
        ]),
        brackets: [
          ...(lo.by ? [{ x: low, opens: 'right' as const }] : []),
          ...(hi.by ? [{ x: high, opens: 'left' as const }] : []),
        ],
        here: at(p.value),
        asked: askedOn(at, lo.at, hi.at),
      },
    };
  }

  const text = feasibleText(range, p);
  if (none?.why !== 'conflict') return { text, fails };
  // Two requirements whose ends cross. Between the two values neither of them holds.
  const [below, above] = [none.far.to, none.near.from];
  if (below === undefined || above === undefined) return { text, fails };
  const at = placeOn(range, [below, above], WORKS);
  return {
    text,
    fails: [none.far, none.near],
    bar: {
      spans: drawn([
        { kind: 'removed', from: 0, to: at(below) },
        { kind: 'gap', from: at(below), to: at(above) },
        { kind: 'removed', from: at(above), to: 100 },
      ]),
      brackets: [
        { x: at(below), opens: 'left' },
        { x: at(above), opens: 'right' },
      ],
      here: at(p.value),
      asked: asked ? [{ from: at(asked[0]), to: at(asked[1]), isOutside: true }] : [],
    },
  };
}
