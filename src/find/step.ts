// The search over the values of one choice of a sheet. A length that the requirements set and the
// feasible range of a choice both use it.
//
// The search asks a value one requirement at a time. From a value where a requirement fails, it goes
// to where that requirement just holds, and there it checks the complete design: every hard
// requirement at every checked point. What fails there is the next requirement to follow. A length
// is found in this way from the end of its range that the designer prefers (SheetVar.prefer). The
// feasible range of a choice is found from its present value, to both sides.
//
// It also tries fixed values on the way, because a requirement does not always move one way with a
// choice: on a measured table, the gain can pass, fail and pass again over length. For a length,
// they are the lengths that the tables store. Between two values that were tried, a stretch that
// passes or fails can be missed. The result therefore says that a value passes where it was
// evaluated, and never that it is the smallest possible. Between two stored lengths the tables hold
// nothing, so the search returns none there, and it can only name one that is worth a simulation.
//
// The engine never sees the search. Each trial is one complete design with the choice typed.
//
// Pure; zero DOM.

import { marginOf, type CheckMargin } from '../sheet';
import { limitMargins, nearerMargin, type LimitMargin } from '../sheet/checks';
import { compareMisses, MARGIN_PCT_CAP, sameMargin } from '../sheet/quantity';
import { isBelowError } from '../sheet/states';
import type { TableError } from '../sheet/tableshift';
import {
  DRAWN,
  fadeFrom,
  GONE,
  isKnown,
  partWay,
  WITH_NUMBER,
  type KnownShare,
  type Share,
} from './fade';
import type { LengthFound, LengthRead, LengthReasons } from './lengths';
import type { Steps } from './places';
import { marginTo, type Reading, type Readings, type Values } from './readings';
import type { AllowedBy, Limit, MarginSpan, NoValue, RequirementRead } from './result';

/** What fails at a value: a requirement at the point of that index, or that the point has no answer
 *  (no `id`). A requirement with `==` has two limits, and `limit` says which of them. The search goes to each one as
 *  it goes to that of a requirement with one limit, so it finds values between the two that no stop shows. */
export interface Blocker {
  readonly id?: string;
  readonly point: number;
  readonly limit?: LimitMargin['op'];
}

/** Whether two are the same requirement at the same point, whichever limit of it. */
const same = (a: Blocker, b: Blocker): boolean => a.id === b.id && a.point === b.point;

/** Two node voltages closer than this are the same [V]. */
const SAME_NODE = 1e-4;

/** The side of a value that a search goes to: the higher values, or the lower ones. */
export type Way = 1 | -1;
/** The side that the preferred end is on. */
export const sideOf = (prefer: 'min' | 'max'): Way => (prefer === 'min' ? -1 : 1);

/** A value at which every requirement passes, and what fails one step before it on the way there. */
export interface Passes {
  readonly at: number;
  readonly by?: Blocker;
}

/** A value with what misses there. */
export interface NearMiss {
  readonly at: number;
  readonly by: readonly Blocker[];
}

/** A requirement at the point where it misses most, and how much. */
interface SizedMiss {
  readonly by: Blocker;
  readonly size: number;
}

/** The value with the smallest misses, the first one of those that are equal. `by` has each requirement at the point
 *  where it misses most, the largest miss first. */
function leastOf(
  of: readonly NearMiss[],
  sizeOf: (n: number, b: Blocker) => number,
): NearMiss | undefined {
  const sizes = (misses: readonly SizedMiss[]): number[] => misses.map(({ size }) => size);
  const [least] = of
    .map(({ at, by }) => {
      const sorted = by
        .map((b) => ({ by: b, size: sizeOf(at, b) }))
        .sort((a, b) => b.size - a.size);
      const isFirst = (m: SizedMiss, i: number): boolean =>
        sorted.findIndex((o) => o.by.id === m.by.id) === i;
      return { at, misses: sorted.filter(isFirst) };
    })
    .sort((a, b) => compareMisses(sizes(a.misses), sizes(b.misses)));
  return least && { at: least.at, by: least.misses.map(({ by }) => by) };
}

/** How far a choice can move to one side: the last value that passes, and what fails one step beyond
 *  it, or nothing where that is the end of the range. */
export interface End extends Passes {
  /** The first value beyond it that was tried and fails. */
  readonly fails?: number;
  /** A value further on where `by` passes again. */
  readonly again?: number;
}

/** How far a search looks beyond the stretch that it is asked for. */
export type Reach = 'every' | 'nearest';

/** A value between two neighbours of those that are tried, where a design could pass. */
export interface Between {
  readonly values: readonly [number, number];
  readonly at: number;
}

/** A large miss is not compared with the table error at its own value. It is more than CLEAR of the limit. It is also
 *  more than the nearest known error times FAR, and times FAR again for each value on the way that is always tried. The
 *  error is 0 at a stored point of the table and grows from there, so it can grow by any factor between two values.
 *  Both numbers are measured. A miss that is left out wrongly shortens a mark, and never changes a verdict. */
const FAR = 10;
const CLEAR = 0.2;

/** How far from the found value another one has to be, as a part of it, to be worth a simulation. */
const WORTH_IT = 0.05;

/** A value with two digits, rounded up or down where `way` says so. */
function twoDigits(x: number, way?: Way): number {
  const step = 10 ** (Math.floor(Math.log10(x)) - 1);
  const n = Number((x / step).toPrecision(9));
  const whole = way === undefined ? Math.round(n) : way === 1 ? Math.ceil(n) : Math.floor(n);
  return Number((whole * step).toPrecision(2));
}

/** The values between two ends, both included. */
export type Stretch = readonly [End, End];

/** The search over the values of one choice, at the places of `steps` and between them, with the
 *  choices of `beside` at the values given. */
export class ChoiceSearch {
  /** The places that are always tried, from the preferred end. */
  readonly #stops: readonly number[];
  readonly #seen = new Map<number, (Reading | undefined)[]>();
  readonly #unmoved: Blocker[] = [];
  readonly #tried = new Map<number, boolean>();
  /** The share at a value, with how many points decided then. */
  readonly #shares = new Map<number, { readonly of: number; readonly share: number | undefined }>();
  readonly #errors: { readonly n: number; readonly b: Blocker; readonly error: number }[] = [];

  constructor(
    private readonly name: string,
    private readonly prefer: 'min' | 'max',
    private readonly readings: Readings,
    private readonly steps: Steps,
    private readonly beside: Values,
    private readonly onTried: (count: number) => void = () => {},
  ) {
    this.#stops = prefer === 'min' ? steps.stops : [...steps.stops].reverse();
  }

  // -- the readings --

  #read(n: number, point: number): Reading {
    let at = this.#seen.get(n);
    if (!at) this.#seen.set(n, (at = []));
    const known = at[point];
    if (known) return known;
    const reading = this.readings.at({ ...this.beside, [this.name]: this.steps.value(n) }, point);
    at[point] = reading;
    if (at.filter(Boolean).length === 1) this.onTried(this.#seen.size);
    return reading;
  }

  /** The margin of `b` at a value; none where its point has no answer or the check none. A point
   *  that `b` says has no answer has a margin of one side or the other. */
  #margin(n: number, b: Blocker): number | undefined {
    const r = this.#read(n, b.point);
    if (b.id === undefined) return r.answered ? 1 : -1;
    const read = this.#requirementAt(n, b);
    return read && marginTo(read, b.limit);
  }

  /** The requirement of `b` at a value. */
  #requirementAt(n: number, b: Blocker): RequirementRead | undefined {
    const r = this.#read(n, b.point);
    return r.answered && b.id !== undefined ? r.margins.get(b.id) : undefined;
  }

  /** The margin of the requirement of `b` for a reader. */
  #marginAt(n: number, b: Blocker): CheckMargin | undefined {
    const read = this.#requirementAt(n, b);
    return read && marginOf(read);
  }

  #passes = (n: number, b: Blocker): boolean => (this.#margin(n, b) ?? -1) >= 0;

  /** What fails at one point, the lowest margin first; that it has no answer, where it has none. */
  #blockersAt(n: number, point: number): Blocker[] {
    const r = this.#read(n, point);
    if (!r.answered) return [{ point }];
    return [...r.margins]
      .filter(([id, m]) => m.marginPct < 0 && !this.#unmoved.some((u) => same(u, { id, point })))
      .sort(([, a], [, b]) => a.marginPct - b.marginPct)
      .map(([id, m]) => ({ id, point, ...(m.op === '==' ? { limit: nearerMargin(m).op } : {}) }));
  }

  /** What fails at a value, at the points that decide, or undefined where it passes at all of them. */
  #blocker(n: number): Blocker | undefined {
    for (const p of this.readings.deciding) {
      const [worst] = this.#blockersAt(n, p);
      if (worst) return worst;
    }
    return undefined;
  }

  /** The answer of `ask`, whose values `reported` pass at every point. Where one of them fails at a
   *  point that did not count among those that decide, that point counts from then on, and `ask` starts
   *  again. */
  #settled<T>(ask: () => T, reported: (got: T) => readonly number[]): T {
    for (;;) {
      const got = ask();
      const fails = reported(got).flatMap(
        (n) => this.readings.others.find((p) => this.#blockersAt(n, p).length) ?? [],
      );
      if (!fails.length) return got;
      fails.forEach((p) => this.readings.decides(p));
    }
  }

  /** The check of one of the values that are always tried. */
  #try(n: number): Blocker | undefined {
    const b = this.#blocker(n);
    this.#tried.set(n, !b);
    return b;
  }

  // -- the search --

  /** The stops beyond `n` on one side, the nearest first. */
  #beyond = (n: number, way: Way): number[] =>
    this.#stops.filter((s) => way * (s - n) > 0).sort((a, b) => way * (a - b));

  /** Whether the choice moves `b` at all: its margin over the stops. That a point has no answer
   *  always counts as moved, because the choice may be the cause. */
  #moves(b: Blocker): boolean {
    if (b.id === undefined || this.#stops.length < 2) return true;
    const [a, ...rest] = this.#stops.map((n) => this.#margin(n, b));
    return a === undefined || rest.some((m) => m === undefined || !sameMargin(m, a));
  }

  /** The value next to one where `b` fails and where `b` itself passes, between a value where it
   *  fails and one where it passes. */
  #edge(bad: number, good: number, b: Blocker): number {
    let [lo, hi] = [bad, good];
    // How often in a row one end stayed: a line through the margins can creep up on the limit from
    // one side.
    let [failed, passed] = [0, 0];
    for (;;) {
      const n = this.#between(lo, hi, b, Math.max(failed, passed) > 1);
      if (n === undefined) return hi;
      if (this.#passes(n, b)) [hi, failed, passed] = [n, 0, passed + 1];
      else [lo, failed, passed] = [n, failed + 1, 0];
    }
  }

  /** The next value to try between one where `b` fails and one where it passes: where a straight
   *  line through the two margins crosses zero, or the middle where a margin is missing or `halve`
   *  asks for it. Undefined where no step lies between the two. */
  #between(bad: number, good: number, b: Blocker, halve: boolean): number | undefined {
    const first = Math.floor(Math.min(bad, good)) + 1;
    const last = Math.ceil(Math.max(bad, good)) - 1;
    if (first > last) return undefined;
    const [f, g] = [this.#margin(bad, b), this.#margin(good, b)];
    const line = !halve && b.id !== undefined && f !== undefined && g !== undefined && g > f;
    const part = line ? -f / (g - f) : 0.5;
    const place = partWay(this.steps, bad, good, part);
    return Math.min(Math.max(Math.round(place), first), last);
  }

  /** The first value from `bad` on to one side at which everything passes. `bad` fails by `b`. It
   *  goes to where `b` just holds and checks the design there. What fails there is next. The stops on
   *  the way are asked only for the requirement that fails, because it can pass, fail and pass
   *  again. Undefined where a requirement fails up to the end of the range, or up to `within` from
   *  `bad`. */
  #next(bad: number, b: Blocker, way: Way, within = Infinity): Passes | undefined {
    const from = bad;
    for (const stop of this.#beyond(bad, way)) {
      if (this.#apart(bad, from) >= within) return undefined;
      while (this.#passes(stop, b)) {
        const at = this.#edge(bad, stop, b);
        const other = this.#blocker(at);
        if (!other) {
          if (at === stop) this.#tried.set(stop, true);
          return { at, by: b };
        }
        [bad, b] = [at, other];
        if (at === stop) break;
      }
      this.#tried.set(stop, false);
      bad = stop;
    }
    return undefined;
  }

  /** The last value that passes on the way from `good` to `bad`, and what fails one step beyond it:
   *  `b`, which fails at `bad`, or a requirement that fails closer to `good` than `b` does. */
  #close(bad: number, good: number, b: Blocker): { at: number; by: Blocker } {
    let by = b;
    let from = bad;
    for (;;) {
      const at = this.#edge(from, good, by);
      const other = at === good ? undefined : this.#blocker(at);
      if (!other) return { at, by };
      [from, by] = [at, other];
    }
  }

  /** Whether every node has the same voltage at two values, at the points that decide. */
  #still(a: number, b: number): boolean {
    return this.readings.deciding.every((p) => {
      const [x, y] = [a, b].map((n) => this.#read(n, p).nodes);
      return x && y?.length === x.length && x.every((v, i) => Math.abs(v - y[i]) < SAME_NODE);
    });
  }

  /** How far the choice can move to one side from `good`, where everything passes. The stops are
   *  checked, the nearest first, and the first one that fails gives the end. A current that moves no
   *  node voltage changes only the scale of the design, so for it only the end of the range is
   *  checked, unless `reach` asks for every stretch. */
  #reach(good: number, way: Way, reach?: Reach): End {
    const stops = this.#beyond(good, way);
    if (!stops.length) return { at: good };
    const last = stops[stops.length - 1];
    const walk = (over: readonly number[]): Passes => {
      let passed = good;
      for (const n of over) {
        const b = this.#try(n);
        if (b) return this.#close(n, passed, b);
        passed = n;
      }
      return { at: passed };
    };
    const scales = reach !== 'every' && this.steps.current;
    let end = walk(scales ? [last] : stops);
    if (scales && !this.#still(good, end.at)) end = walk(stops);
    const { by } = end;
    if (!by) return end;
    if (reach === 'nearest')
      return { ...end, fails: stops.find((n) => this.#tried.get(n) === false) };
    // Beyond the end, only what sets it is asked: whether it passes again.
    let fails: number | undefined;
    for (const n of stops.filter((s) => way * (s - end.at) > 0)) {
      if (this.#tried.get(n) !== false && this.#passes(n, by)) return { ...end, fails, again: n };
      this.#tried.set(n, false);
      fails ??= n;
    }
    return { ...end, fails };
  }

  /** The value nearest the preferred end at which everything passes, or why there is none. A
   *  requirement that the choice does not move is left to the verdict (unmoved), and the search goes
   *  on with the others. */
  first(): Passes | NoValue {
    return this.#settled(
      () => this.#first(),
      (got) => ('why' in got ? [] : [got.at]),
    );
  }

  #first(): Passes | NoValue {
    const [start] = this.#stops;
    for (;;) {
      const b = this.#try(start);
      const got = (b ? this.#next(start, b, this.#away) : { at: start }) ?? this.#why();
      if (!('point' in got)) return got;
      if (this.#moves(got)) return this.#never(got);
      this.#unmoved.push(got);
    }
  }

  /** Where no value passes: of the values at which each miss is smaller than the error of the table, the one with the
   *  smallest misses (`near`), the values that have no answer and no larger miss (`open`), and of all others the one
   *  with the smallest misses (`next`). A requirement that the choice does not move is left to the verdict here too. */
  nearest(): { near?: NearMiss; next?: NearMiss; open: readonly number[] } {
    for (const p of [...this.readings.deciding, ...this.readings.others])
      this.#unmoved.push(...this.#blockersAt(this.#stops[0], p).filter((b) => !this.#moves(b)));
    const all = this.#stops.flatMap((at) => this.#nearAt(at) ?? []);
    const near = all.filter(({ by }) => by.every(({ id }) => id !== undefined));
    const open = all.filter((v) => !near.includes(v)).map(({ at }) => at);
    // A miss of a limit at 0 has no percentage. All of them are then taken as a part of their errors.
    const percent = (n: number, b: Blocker): number => Math.abs(this.#margin(n, b)!);
    const share = (n: number, b: Blocker): number =>
      this.#shortBy(n, b) / this.#errorAt(n, b)!.error;
    const isPercent = near.every(({ at, by }) => by.every((b) => percent(at, b) <= MARGIN_PCT_CAP));
    const least = leastOf(near, isPercent ? percent : share);
    const others = this.#stops.flatMap((at) => {
      const by = this.readings.deciding.flatMap((p) => this.#blockersAt(at, p));
      return at === least?.at || by.some(({ id }) => id === undefined) ? [] : [{ at, by }];
    });
    return { near: least, next: least && leastOf(others, percent), open };
  }

  /** What misses at a value over every point, or undefined where one requirement misses by more than the error of
   *  the table. A point that has no answer is among them (no `id`). */
  #nearAt(n: number): NearMiss | undefined {
    const by: Blocker[] = [];
    for (const p of [...this.readings.deciding, ...this.readings.others])
      for (const b of this.#blockersAt(n, p)) {
        if (b.id !== undefined && !this.#isNear(n, b)) return undefined;
        by.push(b);
      }
    return { at: n, by };
  }

  /** The table error of the requirement of `b`, where it misses. */
  #errorAt(n: number, { id, point }: Blocker): TableError | undefined {
    const set = { ...this.beside, [this.name]: this.steps.value(n) };
    return id === undefined ? undefined : this.readings.compared(set, point).errors.get(id);
  }

  /** How far the requirement of `b` is past its limit at a value, and negative where it is inside. */
  #shortBy(n: number, b: Blocker): number {
    const read = this.#requirementAt(n, b)!;
    const { limit = nearerMargin(read).op } = b;
    return -limitMargins(read).find((m) => m.op === limit)!.margin;
  }

  /** Whether the requirement of `b` misses by less than the error of the table. */
  #isNear = (n: number, b: Blocker): boolean =>
    isBelowError(this.#shortBy(n, b), this.#errorAt(n, b));

  // -- how close a value that fails is to passing --

  /** The largest miss at a value as a part of its table error, over the points of `points`: 0 where everything
   *  passes. A miss without an error takes the error of the nearest value that has one. Once an ideal source has less
   *  than 0 V by more than the error, the design has no operating point, and nothing is estimated for it. A miss that
   *  is far above that error is not compared (FAR). Undefined where a point has no answer, or where no error is
   *  known. From GONE on, it is not always the largest one. */
  #shareOver(n: number, points: readonly number[]): number | undefined {
    let most = 0;
    for (const b of points.flatMap((p) => this.#blockersAt(n, p))) {
      if (b.id === undefined) return undefined;
      const nearest = this.#nearestError(n, b);
      if (nearest && this.#isFar(n, b, nearest)) return FAR;
      const error = this.#errorAt(n, b)?.error ?? nearest?.error;
      if (error === undefined) return undefined;
      // At a stored point of the table there is no error, and it says nothing about the values beside it.
      if (!error) return FAR;
      this.#errors.push({ n, b, error });
      most = Math.max(most, this.#shortBy(n, b) / error);
      if (most >= GONE) return most;
    }
    return most;
  }

  /** The known error of the requirement of `b` that is nearest to a value, with its place. */
  #nearestError(n: number, b: Blocker): { readonly n: number; readonly error: number } | undefined {
    const [near] = this.#errors
      .filter((e) => same(e.b, b))
      .sort((x, y) => Math.abs(x.n - n) - Math.abs(y.n - n));
    return near;
  }

  /** Whether a miss is so large that it is not compared (FAR). `nearest` is the nearest known error. */
  #isFar(n: number, b: Blocker, nearest: { readonly n: number; readonly error: number }): boolean {
    const between = this.#stops.filter((s) => (s - n) * (s - nearest.n) < 0).length;
    const { rhsValue } = this.#requirementAt(n, b)!;
    const least = Math.max(nearest.error * FAR ** (between + 1), CLEAR * Math.abs(rhsValue));
    return this.#shortBy(n, b) > least;
  }

  /** The share at the points that decide. */
  #shareAt = (n: number): number | undefined => {
    const deciding = this.readings.deciding;
    const known = this.#shares.get(n);
    if (known?.of === deciding.length) return known.share;
    const share = this.#shareOver(n, deciding);
    this.#shares.set(n, { of: deciding.length, share });
    return share;
  };

  /** The share at a value where everything passes, as its margin below 0. It is that of the requirement that
   *  misses most at the value `next` to it. */
  #marginShare(n: number, next: number): number {
    const size = (b: Blocker): number =>
      this.#shortBy(next, b) / (this.#nearestError(next, b)?.error ?? 0);
    const [b] = this.readings.deciding
      .flatMap((p) => this.#blockersAt(next, p))
      .filter((b) => b.id !== undefined && this.#nearestError(next, b) !== undefined)
      .sort((x, y) => size(y) - size(x));
    return b && this.#requirementAt(n, b)
      ? this.#shortBy(n, b) / this.#nearestError(next, b)!.error
      : 0;
  }

  /** The shares outside the stretches `got`, or around the value nearest to passing where there is none. Each
   *  part has the lowest value first. In a list of values, such as the lengths of a table, each part is one value
   *  with a share below 1. A mark that is only `drawn` is read at the points that decide. */
  near(
    got: readonly Stretch[] | NoValue,
    isList: boolean,
    drawn = false,
  ): readonly (readonly KnownShare[])[] {
    if (isList) return this.#nearOnList(got).map((s) => [s]);
    if ('why' in got) return [this.#fadeOfNone(got, drawn)].filter((s) => s.length);
    const out: (readonly KnownShare[])[] = [];
    got.forEach(([lo, hi], i) => {
      // Between two stretches, the first part can reach from one to the other.
      const isDone = out[out.length - 1]?.at(-1)?.n === lo.at;
      if (lo.by && !isDone)
        out.push([...this.#fade(lo.at, -1, drawn, got[i - 1]?.[1].at ?? lo.again)].reverse());
      if (hi.by) out.push(this.#fade(hi.at, 1, drawn, got[i + 1]?.[0].at ?? hi.again));
    });
    return out.filter((s) => s.length);
  }

  /** The shares beyond the edge between a value that passes and one that fails, for a mark that is only drawn. The
   *  lowest value comes first. */
  nearBetween(good: number, bad: number): readonly KnownShare[] {
    const b = this.#blocker(bad);
    if (!b) return [];
    const { at } = this.#close(bad, good, b);
    return bad > good ? this.#fade(at, 1, true) : [...this.#fade(at, -1, true)].reverse();
  }

  /** The shares beyond the value `from` on one side (fadeFrom), up to `to` at most, where everything passes
   *  again. The last one below 1 is asked at every point, unless the mark is only `drawn`, because the verdict there
   *  is borderline. */
  #fade(from: number, way: Way, drawn: boolean, to?: number): readonly KnownShare[] {
    const { stops } = this.steps;
    const last = to ?? (way === 1 ? stops[stops.length - 1] : stops[0]);
    const next = this.outside(from, way);
    if (next === undefined) return [];
    const apart = (a: number, b: number): number => this.#apart(a, b);
    const whole = apart(stops[0], stops[stops.length - 1]);
    for (;;) {
      if (this.#shareAt(next) === undefined) return [];
      const share = this.#shareAt(from) || this.#marginShare(from, next);
      const known = this.#known().filter((s) => way * (s.n - from) > 0);
      const goals = drawn ? DRAWN : WITH_NUMBER;
      const got = fadeFrom({ n: from, share }, last, this.steps, this.#shareAt, known, goals, {
        apart,
        whole,
      });
      if (drawn) return got;
      const near = got.filter((s) => s.share < 1).at(-1);
      const worse = near && this.#worseAt(near);
      if (worse === undefined) return got;
      this.readings.decides(worse);
    }
  }

  /** The shares around the value nearest to passing, where no value passes: `none` says why. The values that are
   *  always tried are compared, and the place between two limits that cross. Empty where every miss is too large. */
  #fadeOfNone(none: NoValue, drawn: boolean): readonly KnownShare[] {
    this.#stops.forEach(this.#shareAt);
    if (none.why === 'conflict') {
      const [a, b] = [none.far.to, none.near.from].map((v) =>
        v === undefined ? undefined : this.steps.at(v),
      );
      const [x, y] = [a, b].map((n) => (n === undefined ? undefined : this.#shareAt(n)));
      if (x !== undefined && y !== undefined && x + y > 0)
        this.#shareAt(Math.round(partWay(this.steps, a!, b!, x / (x + y))));
    }
    const [best] = this.#known()
      .filter(isKnown)
      .sort((a, b) => a.share - b.share);
    if (!best || best.share >= GONE) return [];
    const [down, up] = [this.#fade(best.n, -1, drawn), this.#fade(best.n, 1, drawn)];
    // The value itself stays where the mark beside it is too thin to see.
    return [...down.slice(1).reverse(), best, ...up.slice(1)];
  }

  /** The values of a list beyond the stretches of `got`, or all of them where nothing passes, that miss by less than
   *  the error of the table at every point. */
  #nearOnList(got: readonly Stretch[] | NoValue): readonly KnownShare[] {
    const all = [...this.readings.deciding, ...this.readings.others];
    const share = (n: number): KnownShare | undefined => {
      const known = this.#shareOver(n, all);
      return known === undefined ? undefined : { n, share: known };
    };
    const beyond = ({ at, by }: End, way: Way): KnownShare[] => {
      const out: KnownShare[] = [];
      for (const n of by ? this.#beyond(at, way) : []) {
        const s = share(n);
        if (!s || s.share >= GONE) break;
        out.push(s);
      }
      return out;
    };
    const near =
      'why' in got
        ? this.#stops.flatMap((n) => share(n) ?? [])
        : got.flatMap(([lo, hi]) => [...beyond(lo, -1), ...beyond(hi, 1)]);
    return near.filter((s) => s.share > 0 && s.share < 1).sort((a, b) => a.n - b.n);
  }

  /** A point that does not count among those that decide, where a value misses by a larger part of its error. */
  #worseAt = ({ n, share }: KnownShare): number | undefined =>
    this.readings.others.find((p) => (this.#shareOver(n, [p]) ?? Infinity) > share);

  /** The shares at the values that were asked, at the points that decide. */
  #known = (): Share[] =>
    [...this.#shares].flatMap(([n, { of, share }]) =>
      of === this.readings.deciding.length ? [share === undefined ? { n } : { n, share }] : [],
    );

  /** The stretch around the value `at` in which everything passes, or where `at` itself fails the one
   *  nearest to it, or why there is none. With `every`, all of them, the lowest first: `at` is then one
   *  of the values that are always tried, and each of those is known to pass or to fail. So where the
   *  search starts changes only how much is calculated. With `nearest`, nothing is asked beyond that one
   *  stretch, so its ends don't say whether the design passes again further on. */
  around(at: number, reach?: Reach): readonly Stretch[] | NoValue {
    return this.#settled<readonly Stretch[] | NoValue>(
      () => {
        const got = this.#around(at, reach);
        if ('why' in got) return got;
        if (reach !== 'every') return [got];
        return [...this.#further(got[0], -1).reverse(), got, ...this.#further(got[1], 1)];
      },
      (got) => ('why' in got ? [] : got.flat().map((e) => e.at)),
    );
  }

  /** The stretches beyond the end `e` of one, the nearest first. */
  #further(e: End, way: Way): Stretch[] {
    const out: Stretch[] = [];
    for (let end = e; ;) {
      const [n] = end.by ? this.#beyond(end.at, way) : [];
      if (n === undefined) return out;
      const b = this.#blocker(n);
      const start: Passes | undefined = b ? this.#next(n, b, way) : { at: n };
      if (!start) return out;
      end = this.#reach(start.at, way, 'every');
      out.push(way === 1 ? [start, end] : [end, start]);
    }
  }

  /** The value one step beyond the end `n` of a stretch, or none at the end of the range. */
  outside(n: number, way: Way): number | undefined {
    const [last] = this.#beyond(n, way).slice(-1);
    if (last === undefined) return undefined;
    const next = way === 1 ? Math.floor(n) + 1 : Math.ceil(n) - 1;
    return way * (last - next) > 0 ? next : last;
  }

  /** Of everything that fails at a value, what has the lowest margin. Only the points that decide are
   *  asked, or the ones of `points`. */
  worst(n: number, points = this.readings.deciding): Blocker | undefined {
    const size = (b: Blocker): number =>
      b.id === undefined ? -Infinity : (this.#margin(n, b) ?? -Infinity);
    return points
      .flatMap((p) => this.#blockersAt(n, p).slice(0, 1))
      .reduce<Blocker | undefined>((a, b) => (a && size(a) <= size(b) ? a : b), undefined);
  }

  #around(at: number, reach?: Reach): Stretch | NoValue {
    const b = this.#blocker(at);
    if (!b) return [this.#reach(at, -1, reach), this.#reach(at, 1, reach)];
    const up = this.#next(at, b, 1);
    const down = this.#next(
      at,
      b,
      -1,
      up && reach === 'nearest' ? this.#apart(up.at, at) : undefined,
    );
    const near =
      down && up ? (this.#apart(down.at, at) <= this.#apart(up.at, at) ? down : up) : (down ?? up);
    if (near) {
      // The side of `at` has its end: what fails one step before it. The design passes again in the
      // stretch on the other side of `at`.
      const again = reach === 'nearest' ? undefined : (near === down ? up : down)?.at;
      const end: End = { ...near, fails: at, ...(again === undefined ? {} : { again }) };
      return near === down
        ? [this.#reach(near.at, -1, reach), end]
        : [end, this.#reach(near.at, 1, reach)];
    }
    const why = this.#why();
    if ('point' in why) return this.#never(why);
    if ('why' in why) return why;
    const far = this.#reach(why.at, this.#away, reach);
    return this.prefer === 'min' ? [why, far] : [far, why];
  }

  /** How far apart two values are on the scale that the search uses. */
  #apart(a: number, b: number): number {
    const { value, ratios } = this.steps;
    return Math.abs(ratios ? Math.log(value(a) / value(b)) : value(a) - value(b));
  }

  /** The side away from the preferred end. */
  get #away(): Way {
    return this.prefer === 'min' ? 1 : -1;
  }

  /** Why no value passes: two limits that leave no value between them, or the one requirement that
   *  fails at every value tried. Go from the preferred end to where what fails there first passes,
   *  and ask what fails at that value. What also fails all the way back to the preferred end is a
   *  stricter limit on this side, so go on to where that passes. What passes closer to the preferred
   *  end is the other side of a conflict. */
  #why(): Passes | NoValue | Blocker {
    let near = this.#blocker(this.#stops[0])!;
    let needs = this.#stops[0];
    let from = 1;
    // `needs` moves away from the preferred end in every round, so the rounds end.
    for (;;) {
      const i = this.#stops.findIndex((n, k) => k >= from && this.#passes(n, near));
      if (i < 0) return near;
      needs = this.#edge(i === from ? needs : this.#stops[i - 1], this.#stops[i], near);
      const closer = this.#stops.slice(0, i).reverse();
      const { deciding, others } = this.readings;
      const fails = deciding.flatMap((p) => this.#blockersAt(needs, p));
      const strict = (b: Blocker): boolean => !closer.some((n) => this.#passes(n, b));
      let stricter = fails.find(strict);
      if (!stricter) {
        // The points that decide name no stricter limit, so ask the others too.
        fails.push(...others.flatMap((p) => this.#blockersAt(needs, p)));
        stricter = fails.find(strict);
      }
      // A stretch between two stops passes after all.
      if (!fails.length) return { at: needs, by: near };
      if (!stricter) return this.#conflict(near, needs, fails, closer);
      [near, from] = [stricter, i];
    }
  }

  /** `near` allows values from `needs` on, and each of `others` fails there and passes at one of the
   *  values `closer` to the preferred end: name the one of them that allows the fewest. */
  #conflict(near: Blocker, needs: number, others: Blocker[], closer: number[]): NoValue {
    let far = needs;
    let by = others[0];
    for (const b of others) {
      if (this.#passes(far, b)) continue;
      const allows = closer.find((n) => this.#before(n, far) && this.#passes(n, b));
      if (allows !== undefined) [far, by] = [this.#edge(far, allows, b), b];
    }
    // The two limits of a `==` can leave no value between them at one point. It then fails there at every value.
    const isAlone = ({ id, point }: Blocker, at: number): boolean =>
      !this.#passes(at, { id, point });
    if (isAlone(near, needs)) return this.#never(near);
    if (isAlone(by, far)) return this.#never(by);
    const short = this.#marginAt(far, near);
    return {
      why: 'conflict',
      near: this.#allowed(near, { near: needs }),
      far: this.#allowed(by, { far }),
      ...(short === undefined ? {} : { short }),
    };
  }

  #never(b: Blocker): NoValue {
    if (b.id === undefined) return { why: 'no-answer', by: this.limit(b) };
    const seen = this.#marginsOf(b);
    if (!seen.length) return { why: 'no-answer', by: this.limit({ point: b.point }) };
    const best = seen.reduce((a, c) => (c.marginPct > a.marginPct ? c : a));
    return { why: 'never', by: this.limit(b), best, span: spanOf(seen) };
  }

  // -- between two neighbours --

  /** A value between two of those that are tried, where a design could pass. No design is calculated there.
   *  Next to the value `found`, it is where everything that fails one step before it could just hold.
   *  Without one, it is the middle of what the requirements could leave between two neighbours. A straight
   *  line through its two margins says where a requirement could hold. */
  between(found?: Passes): Between | undefined {
    const { value } = this.steps;
    if (!found) {
      for (const [i, b] of this.#stops.slice(1).entries()) {
        const a = this.#stops[i];
        const room = this.#room(a, b);
        const at = room && twoDigits(this.#partWay(a, b, (room[0] + room[1]) / 2));
        const isInside = (x: number): boolean => {
          const ends = room!.map((part) => this.#partWay(a, b, part));
          return x >= Math.min(...ends) && x <= Math.max(...ends);
        };
        if (at !== undefined && isInside(at)) return { values: [value(a), value(b)], at };
      }
      return undefined;
    }
    const [fails] = this.#beyond(found.at, sideOf(this.prefer));
    const room = fails === undefined ? undefined : this.#room(fails, found.at);
    if (!room) return undefined;
    const [a, b] = [value(fails), value(found.at)];
    const at = twoDigits(this.#partWay(fails, found.at, room[0]), a < b ? 1 : -1);
    // Rounding can take it past the found value, and then it is not worth a simulation either.
    return Math.abs(b - at) >= WORTH_IT * b && a < b === at < b
      ? { values: [a, b], at }
      : undefined;
  }

  /** The value at a part of the way from one to another, in equal ratios. */
  #partWay(a: number, b: number, part: number): number {
    const { value } = this.steps;
    return value(a) * (value(b) / value(a)) ** part;
  }

  /** The part of the way from `a` to `b` in which every requirement could pass at every point. Undefined
   *  where they leave none, where a point has no answer or where a margin is missing. */
  #room(a: number, b: number): readonly [number, number] | undefined {
    const isKnown = (p: number): boolean => [a, b].every((n) => this.#seen.get(n)?.[p]);
    // What is known already can show that nothing is left, so it comes first.
    const { deciding, others } = this.readings;
    const points = [...deciding, ...others].sort((p, q) => Number(isKnown(q)) - Number(isKnown(p)));
    let [from, to] = [0, 1];
    for (const point of points) {
      const [x, y] = [a, b].map((n) => this.#read(n, point));
      if (!x.answered || !y.answered) return undefined;
      for (const id of new Set([...x.margins.keys(), ...y.margins.keys()])) {
        if (this.#unmoved.some((u) => same(u, { id, point }))) continue;
        for (const { op: limit } of limitMargins((x.margins.get(id) ?? y.margins.get(id))!)) {
          const [f, g] = [a, b].map((n) => this.#margin(n, { id, point, limit }) ?? NaN);
          if (f >= 0 && g >= 0) continue;
          const part = f / (f - g);
          if (!(f >= 0 || g >= 0) || !Number.isFinite(part)) return undefined;
          if (f < 0) from = Math.max(from, part);
          else to = Math.min(to, part);
        }
      }
      if (from > to) return undefined;
    }
    return [from, to];
  }

  /** A value with the two numbers that `b` compares there. */
  #readAt(n: number, b: Blocker): LengthRead {
    const read = this.#requirementAt(n, b);
    const by = this.limit(b, n, sideOf(this.prefer));
    return { length: this.steps.value(n), by, ...(read ? { read } : {}) };
  }

  /** A value with its largest miss, and with the table error where that is larger. */
  missAt({ at, by: [most] }: NearMiss): LengthRead {
    const tableError = this.#isNear(at, most) ? this.#errorAt(at, most) : undefined;
    return { ...this.#readAt(at, most), ...(tableError ? { tableError } : {}) };
  }

  /** The found value and the next stop closer to the preferred end, with the requirement that fails there. */
  compared(found: number, by: Blocker): readonly LengthRead[] {
    const next = this.#beyond(found, sideOf(this.prefer))[0];
    return [this.#readAt(found, by), this.#readAt(next, by)];
  }

  // -- the reasons --

  /** What lies on the other side of the value `found`, and what each requirement allows. */
  reasons(found: Passes): LengthReasons {
    const { at, by, fails, again } = this.#reach(found.at, this.#away);
    const { value } = this.steps;
    const far = by && {
      at: value(at),
      by: this.limit(by, at),
      ...(fails === undefined ? {} : { fails: value(fails) }),
      ...(again === undefined ? {} : { again: value(again) }),
    };
    // Where what limits the choice passes again further on, the search looked no further.
    const seen = again === undefined ? undefined : (fails ?? at);
    return { ...(far ? { far } : {}), allowed: this.#allowedAround(found, seen) };
  }

  /** What each requirement that fails somewhere allows around the value that was found, the strictest
   *  over the checked points. Away from the preferred end, the search looked as far as `seen`, or to
   *  the end of the range. */
  #allowedAround({ at: value, by }: Passes, seen: number | undefined): AllowedBy[] {
    const last = this.#stops[this.#stops.length - 1];
    // Both ends are asked at every point, so each requirement that fails at one of them is known.
    for (const n of [this.#stops[0], last])
      this.readings.probe.points.forEach((_, p) => this.#read(n, p));
    const before = this.#stops.filter((n) => this.#before(n, value)).reverse();
    const beyond = this.#stops.filter(
      (n) => this.#before(value, n) && !(seen !== undefined && this.#before(seen, n)),
    );
    const ids = new Set(
      [...this.#seen.values()].flatMap((at) =>
        at.flatMap((r) =>
          [...(r?.margins ?? [])].flatMap(([id, m]) => (m.marginPct < 0 ? [id] : [])),
        ),
      ),
    );
    const rows = [...ids].flatMap((id) => {
      const near = this.#strictest(id, value, before);
      const past = this.#strictest(id, value, beyond, last);
      const b = near ?? past;
      if (!b) return [];
      const row = this.#allowed(b, {
        near: near?.at,
        far: past?.at,
        seenTo: past && past.at === undefined ? beyond[beyond.length - 1] : undefined,
      });
      const apart = Math.min(
        ...[near?.at, past?.at].map((n) => (n === undefined ? Infinity : this.#apart(n, value))),
      );
      return [{ row, rank: near ? 0 : 1, apart, setsIt: Number(id === by?.id) }];
    });
    // The limits on the side of the preferred end first, and on each side the closest one first. Several
    // can end at one stored length, and then the one that sets the found value comes first.
    return rows
      .sort((a, b) => a.rank - b.rank || a.apart - b.apart || b.setsIt - a.setsIt)
      .map((r) => r.row);
  }

  /** Whether `a` is closer to the preferred end than `b`. */
  #before = (a: number, b: number): boolean => (this.prefer === 'min' ? a < b : a > b);

  /** The limit that `id` sets on the way from `value` over `stops`, at the point where it is the
   *  strictest: the last length it allows there. Without `at`, it passes at every one of `stops` and
   *  fails at `last`. Undefined where it fails at none. */
  #strictest(
    id: string,
    value: number,
    stops: readonly number[],
    last = stops[stops.length - 1],
  ): (Blocker & { at?: number }) | undefined {
    if (last === undefined) return undefined;
    const side = this.#before(last, value);
    const failing = this.readings.probe.points
      .map((_, point): Blocker => ({ id, point }))
      .filter(
        (b) =>
          !this.#unmoved.some((u) => same(u, b)) &&
          [...this.#seen].some(
            ([n, at]) =>
              n !== value && this.#before(n, value) === side && at[b.point] && !this.#passes(n, b),
          ),
      );
    let out: (Blocker & { at?: number }) | undefined;
    for (const b of failing) {
      // A point that passes where another one sets its limit sets no stricter one.
      if (out?.at !== undefined && this.#passes(out.at, b)) continue;
      const path = [value, ...stops, ...(out?.at === undefined ? [] : [out.at])].sort(
        (x, y) => Math.abs(x - value) - Math.abs(y - value),
      );
      const i = path.findIndex((n) => !this.#passes(n, b));
      if (i > 0) out = { ...b, at: this.#edge(path[i], path[i - 1], b) };
      else out ??= b;
    }
    return out;
  }

  // -- what is reported --

  #marginsOf(b: Blocker): (CheckMargin & { at: number })[] {
    return [...this.#seen].flatMap(([n, at]) => {
      const m = b.id === undefined ? undefined : at[b.point]?.margins.get(b.id);
      return m === undefined ? [] : [{ ...marginOf(m), at: this.steps.value(n) }];
    });
  }

  /** `b` for a reader. That a point has no answer comes with the reason at the first value that has
   *  none, from the value at `from` on to one side. A design can have no answer for one reason below
   *  a range and for another above it. */
  limit(b: Blocker, from = this.#stops[0], way: Way = this.#away): Limit {
    const known = [...this.#seen]
      .flatMap(([n, at]) => (at[b.point] ? [{ n, ...at[b.point]! }] : []))
      .sort((x, y) => way * (x.n - y.n));
    const beyond = known.filter((r) => way * (r.n - from) >= 0);
    // An end of an axis can be written with the choice, so its number can differ from value to value.
    const corner = [...beyond, ...known].find((r) => r.corner)?.corner;
    const reason = b.id === undefined && beyond.find((r) => r.reason)?.reason;
    return {
      ...(b.id === undefined ? {} : { id: b.id }),
      at: this.readings.probe.points[b.point],
      ...(corner ? { corner } : {}),
      ...(reason ? { reason } : {}),
    };
  }

  /** What `b` allows: `near` is its limit on the side of the preferred end, and `far` on the other. */
  #allowed(b: Blocker, limits: { near?: number; far?: number; seenTo?: number }): AllowedBy {
    const [from, to] =
      this.prefer === 'min' ? [limits.near, limits.far] : [limits.far, limits.near];
    const { seenTo } = limits;
    const { stops, value } = this.steps;
    const ends = [this.#marginAt(stops[0], b), this.#marginAt(stops[stops.length - 1], b)] as const;
    const seen = this.#marginsOf(b);
    const { near, far } = limits;
    return {
      ...(near === undefined ? this.limit(b, far) : this.limit(b, near, sideOf(this.prefer))),
      ...(from === undefined ? {} : { from: value(from) }),
      ...(to === undefined ? {} : { to: value(to) }),
      ...(seenTo === undefined ? {} : { seenTo: value(seenTo) }),
      ends,
      span: seen.length ? spanOf(seen) : [{ marginPct: 0 }, { marginPct: 0 }],
    };
  }

  /** What the search has asked so far. */
  asked(): Pick<LengthFound, 'tried' | 'count' | 'unmoved'> {
    const { value } = this.steps;
    return {
      tried: this.#stops.flatMap((n) => {
        const passes = this.#tried.get(n);
        return passes === undefined ? [] : [{ at: value(n), passes }];
      }),
      count: this.#seen.size,
      unmoved: this.#unmoved.map((b) => this.limit(b)),
    };
  }
}

function spanOf(seen: readonly CheckMargin[]): MarginSpan {
  const sorted = [...seen].sort((a, b) => a.marginPct - b.marginPct);
  return [sorted[0], sorted[sorted.length - 1]];
}
