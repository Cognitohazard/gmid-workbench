// Which of the designs that fit a sheet is the design. One circuit has to meet every requirement at every place where
// it is checked, so each design is judged over all of these places. One design that works is enough for the sheet, and
// the sheet fails only if each of them fails. Pure; zero DOM.

import { breaksIn, type Fit, type Fits } from './chosen';
import { endVerdict, listedReports, runVerdict } from './items';
import { decidesNothing, type Cause, type Compared, type DesignVerdict, type Item } from './states';
import type { NotAllDesignsData } from './severalanswers';
import type { LinedSheet } from './lines';
import {
  devicesIn,
  rangeEndNames,
  tellsApart,
  type CheckedPlace,
  type OtherValue,
  type SheetResult,
} from './types';
import { rankOf, verdictOver } from './verdict';

/** What a run says of a design at one point: its design point, an end of its operating range or another condition. */
export interface JudgedPoint {
  /** Absent at the point where the design is sized. */
  readonly place?: CheckedPlace;
  readonly items?: readonly Item[];
  /** Absent where the engine did not calculate the point. */
  readonly verdict?: Compared & { readonly verdict: DesignVerdict };
}

/** How a design is judged. `R` is a run of it at one condition, and the run at the place 0 sizes it. */
export interface Judge<R> {
  /** The number of places where a design is checked. */
  readonly places: number;
  /** The run of a design at a place, by its numbers. `runAt` gives those at the places before it. */
  readonly at: (fit: Fit, place: number, runAt: (place: number) => R) => R;
  /** The same run with each miss compared with the error of the tables. Without it, the numbers decide. */
  readonly compared?: (fit: Fit, place: number, runAt: (place: number) => R) => R;
  /** The points of a run. At the place 0, the first one is where the design is sized. */
  readonly pointsIn: (run: R) => readonly JudgedPoint[];
  /** A run whose misses decide nothing, because of `cause` (withMissesOpen). */
  readonly opened: (run: R, cause: Cause) => R;
}

/** The design of a sheet, among those that fit it. */
export interface Best<R> {
  readonly fit: Fit;
  /** Its run at a place. Its misses are compared with the error of the tables where this decided between the designs. */
  readonly runAt: (place: number) => R;
  /** A result of it with a note on each other design (Fit.withOthers). */
  readonly withOthers: (res: SheetResult) => SheetResult;
}

/** The ranks of two verdicts of a design (rankOf): over every place, and where it is sized. The second one decides
 *  between two designs that are equal in the first one. */
interface Standing {
  readonly over: number;
  readonly sized: number;
}

/** One design at its places. Each run is made once, where it is first asked for. */
class Judged<R> {
  private readonly numbers = new Map<number, R>();
  private readonly errors = new Map<number, R>();
  constructor(
    readonly fit: Fit,
    private readonly judge: Judge<R>,
  ) {}

  readonly at = (place: number): R => {
    const { numbers, judge, fit } = this;
    if (!numbers.has(place)) numbers.set(place, judge.at(fit, place, this.at));
    return numbers.get(place)!;
  };

  readonly comparedAt = (place: number): R => {
    const { errors, judge, fit } = this;
    if (!judge.compared) return this.at(place);
    if (!errors.has(place)) errors.set(place, judge.compared(fit, place, this.at));
    return errors.get(place)!;
  };

  /** The run at a place as far as the judgement needed it: compared with the error of the tables, or by its numbers. */
  readonly knownAt = (place: number): R => this.errors.get(place) ?? this.at(place);

  /** Whether it is compliant at every place. Only the error of the tables can tell this where another operating point
   *  just misses. It ends at the first place where the design is not compliant. */
  isCompliant(): boolean {
    for (let place = 0; place < this.judge.places; place++) {
      const points = this.judge.pointsIn(this.at(place));
      if (!points.every(isCompliantAt)) return false;
      if (!points.some(({ verdict }) => verdict?.notCompared)) continue;
      if (!this.judge.pointsIn(this.comparedAt(place)).every(isCompliantAt)) return false;
    }
    return true;
  }

  /** How it stands over every place, if that is better than `best`. It ends where it is not, and at the first failure,
   *  because no other place can make up for that. */
  standingBefore(best: Standing | undefined): Standing | undefined {
    const points: { readonly at: number; readonly verdict?: JudgedPoint['verdict'] }[] = [];
    let standing: Standing | undefined;
    for (let place = 0; place < this.judge.places; place++) {
      for (const { verdict } of this.judge.pointsIn(this.comparedAt(place)))
        points.push({ at: place, ...(verdict ? { verdict } : {}) });
      const over = rankOf(verdictOver(points, points[0])?.verdict ?? 'undetermined');
      standing = { over, sized: standing?.sized ?? over };
      if (best && (over - best.over || standing.sized - best.sized) >= 0) return undefined;
      if (over >= rankOf('non-compliant')) return standing;
    }
    return standing;
  }

  /** The first thing that does not hold away from the point where the design is sized, as far as it was calculated. A
   *  value without a number counts only where `shown`, the design that is taken, has one. */
  missBeside(shown: Judged<R>): OtherValue['breaks'] {
    for (const [place, run] of this.numbers) {
      const known = shown.numbers.has(place) ? this.judge.pointsIn(shown.at(place)) : [];
      for (const [i, point] of this.judge.pointsIn(run).entries()) {
        if (!point.place || isCompliantAt(point)) continue;
        const breaks = breaksIn(point.items ?? [], known[i]?.items ?? []);
        if (breaks) return { ...breaks, place: point.place };
      }
    }
    return undefined;
  }
}

const isCompliantAt = ({ verdict }: JudgedPoint): boolean => verdict?.verdict === 'compliant';

/**
 * The design among those that fit a sheet. It is the first one that is compliant at every place. The goal of the sheet
 * gives their order (valuesOf), so it decides among the compliant ones. If there is none, the best one is taken, with
 * each miss compared with the error of the tables:
 *  1. by its verdict over every place,
 *  2. by its verdict where the designs are sized,
 *  3. by the order of the list, which has the one that misses the least first.
 *
 * A sheet fails only if each design that fits it fails. So where some were not calculated, a failure leaves the sheet
 * undetermined.
 */
export function bestFit<R>({ all: fits, isPart }: Fits, judge: Judge<R>): Best<R> {
  const all = fits.map((fit) => new Judged(fit, judge));
  const taken = (own: Judged<R>, cause?: Cause): Best<R> => ({
    fit: own.fit,
    runAt: cause ? (place) => judge.opened(own.knownAt(place), cause) : own.knownAt,
    withOthers: (res) =>
      own.fit.withOthers(res, {
        missOf: (of) => all.find(({ fit }) => fit.own === of)?.missBeside(own),
        // The verdict says itself that there are more.
        isCounted: !!cause,
      }),
  });
  let [one] = all;
  if (all.length === 1 && !isPart) return taken(one);
  const compliant = all.find((other) => other.isCompliant());
  if (compliant) return taken(compliant);

  let best: Standing | undefined;
  for (const other of all) {
    if (best && best.over <= rankOf('borderline') && best.sized <= rankOf('compliant')) break;
    const standing = other.standingBefore(best);
    if (standing) [one, best] = [other, standing];
  }
  if (!isPart || best!.over < rankOf('non-compliant')) return taken(one);
  const choose = doubleIn(one.fit);
  const data = { tried: all.length, ...(choose ? { choose } : {}) };
  return taken(one, { kind: 'not-all-designs', data });
}

/** The first transistor of a design that has others with the same typed quantities, and what tells them apart. */
function doubleIn({ own, withOthers }: Fit): NotAllDesignsData['choose'] {
  const [first] = devicesIn(withOthers(own, {}), ({ sizing }, device) =>
    sizing?.others ? [{ device, by: tellsApart(sizing.others.stated) }] : [],
  );
  return first;
}

/** The points of a run of a sheet: its own point, and the ends of its operating range. `at` is the condition of the run,
 *  where the design is not sized there. */
export function pointsOf(
  sheet: LinedSheet,
  { items, designPoint, rangeEnds }: SheetResult,
  at?: CheckedPlace,
): JudgedPoint[] {
  const point = (
    place: CheckedPlace | undefined,
    of: Pick<JudgedPoint, 'items' | 'verdict'>,
  ): JudgedPoint => ({
    ...(place ? { place } : {}),
    ...(of.items ? { items: of.items } : {}),
    ...(of.verdict ? { verdict: of.verdict } : {}),
  });
  const names = rangeEnds?.length ? rangeEndNames(sheet, rangeEnds) : undefined;
  const ends = (rangeEnds ?? []).map((end) => {
    const name = [at?.name, names!.get(end.name) ?? end.name].filter((x) => x).join(', ');
    return point({ ...at, rangeEnd: end.name, name }, end);
  });
  return [
    point(at, { ...(items ? { items } : {}), ...(designPoint ? { verdict: designPoint } : {}) }),
    ...ends,
  ];
}

/** A result whose misses decide nothing because of `cause`, and the verdicts that this leaves. `held` says that the
 *  design was sized elsewhere. */
export function withMissesOpen(res: SheetResult, cause: Cause, held = false): SheetResult {
  const opened = (items: readonly Item[]): Item[] =>
    items.map((i) =>
      i.status === 'failed' && !decidesNothing(i) ? { ...i, openBy: i.openBy ?? cause } : i,
    );
  const rangeEnds = res.rangeEnds?.map((e) => {
    if (!e.items || !e.verdict) return e;
    const items = opened(e.items);
    return { ...e, items, ...listedReports(items, e, { held: true }), verdict: endVerdict(items) };
  });
  const items = opened(res.items ?? []);
  const simplified = res.simplified?.items;
  return {
    ...res,
    items,
    ...listedReports(items, res, { held, simplified }),
    ...(rangeEnds ? { rangeEnds } : {}),
    ...runVerdict(items, { ends: rangeEnds, simplified, held }),
  };
}
