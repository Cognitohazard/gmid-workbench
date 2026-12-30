// How close the values beyond the end of a feasible range are to passing. The mark is the largest miss of a
// design as a part of its table error, its share: 0 at the limit, below 1 where the table cannot tell the miss
// from a pass, and nothing is left of the mark at 2.
//
// Each comparison with the table is a design of its own, so few of them are made. The miss and its error change
// smoothly with a value, so a straight line through two shares says where the next one is worth it: where the
// share is 1, and where it is 2. The line is followed only as far as a comparison confirms it, because another
// requirement can fail on the way, and the error grows fast where a transistor comes close to the end of its
// table. Pure; zero DOM.

import type { Scale } from './places';

/** The share at which nothing is left of the mark. */
export const GONE = 2;
/** A share that is looked for, and how far below it is close enough. */
interface Goal {
  readonly goal: number;
  readonly within: number;
}
/** What a mark is looked for with: the last borderline value, as a number that a reader gets, and where nothing is
 *  left of the mark. */
export const WITH_NUMBER: readonly Goal[] = [
  { goal: 1, within: 0.02 },
  { goal: GONE, within: 0.2 },
];
/** The same without the number, for a mark that is only drawn. */
export const DRAWN: readonly Goal[] = [{ goal: GONE, within: 0.4 }];
/** The most comparisons for each of them. */
const TRIES = 4;
/** A mark that is thinner than this part of the range is not followed. It is about one pixel of a bar. */
const THIN = 1 / 400;

/** The share at a place. Undefined where the design has no answer or no error is known. */
export interface Share {
  readonly n: number;
  readonly share?: number;
}
export type KnownShare = Required<Share>;

/** Whether a share has a number. */
export const isKnown = (s: Share): s is KnownShare => s.share !== undefined;

/** A place a part of the way from one to another, or beyond it. */
export function partWay({ value, at, ratios }: Scale, a: number, b: number, part: number): number {
  return ratios
    ? at(Math.exp(Math.log(value(a)) * (1 - part) + Math.log(value(b)) * part))
    : a + (b - a) * part;
}

/**
 * The shares from the place `from` on, up to `to` at most, the nearest first. `from` is the last value that passes,
 * with its margin as a negative share, or a value that misses. `known` has the shares beyond it that are known. The
 * last place is the first one where nothing is left of the mark, or the last one that has an answer. Empty where the
 * mark is too thin to see in a range that is `whole` wide, on the scale of `apart`.
 */
export function fadeFrom(
  from: KnownShare,
  to: number,
  scale: Scale,
  shareAt: (n: number) => number | undefined,
  known: readonly Share[],
  goals: readonly Goal[],
  { apart, whole }: { readonly apart: (a: number, b: number) => number; readonly whole: number },
): readonly KnownShare[] {
  const way = Math.sign(to - from.n);
  if (!way) return [];
  const nearestFirst = (a: Share, b: Share): number => way * (a.n - b.n);
  const seen: Share[] = [from, ...known].sort(nearestFirst);
  const look = (n: number): void => {
    const share = shareAt(n);
    seen.push(share === undefined ? { n } : { n, share });
    seen.sort(nearestFirst);
  };
  const shareOf = (n: number): number | undefined => seen.find((s) => s.n === n)?.share;
  /** Where the line through two shares has the share `aim`. */
  const onLine = (a: KnownShare, b: KnownShare, aim: number): number =>
    b.share > a.share ? partWay(scale, a.n, b.n, (aim - a.share) / (b.share - a.share)) : to;

  const step = way === 1 ? Math.floor(from.n) + 1 : Math.ceil(from.n) - 1;
  const next = way * (to - step) > 0 ? step : to;
  if (!seen.some((s) => s.n === next)) look(next);
  const [, first] = seen;
  if (!isKnown(first) || first.share >= GONE) return [];
  if (apart(from.n, onLine(from, first, GONE)) < THIN * whole) return [];
  for (const { goal, within } of goals)
    for (let i = 0, stuck = false; i < TRIES; i++) {
      const k = seen.findIndex((s) => !isKnown(s) || s.share >= goal);
      const past = k < 0 ? undefined : seen[k];
      const [before, last] = seen.slice(0, k < 0 ? undefined : k).slice(-2) as KnownShare[];
      // The value nearest to passing can miss by more than the error, so the mark can start above a goal.
      const near: KnownShare | undefined = last ?? before;
      if (!near || near.n === to || near.share >= goal - within) break;
      if (past && Math.abs(past.n - near.n) <= 1) break;
      const aim = goal - within / 2;
      const guess: number = !past
        ? onLine(before, near, aim)
        : isKnown(past) && !stuck
          ? onLine(near, past, aim)
          : partWay(scale, near.n, past.n, 0.5);
      const far = past ? past.n - way : to;
      const inside = way * Math.max(way * near.n + 1, Math.min(way * Math.round(guess), way * far));
      look(way * (to - inside) > 0 ? inside : to);
      // Where another requirement fails on the way, the line stays short of the goal each time.
      stuck = past !== undefined && (shareOf(inside) ?? goal) < goal;
    }
  const end = seen.findIndex((s) => !isKnown(s) || s.share >= GONE);
  return seen
    .slice(0, end < 0 ? undefined : isKnown(seen[end]) ? end + 1 : end)
    .filter(isKnown)
    .map(({ n, share }) => ({ n, share: Math.max(share, 0) }));
}
