// What a sheet panel calculates in the background after the result is on the screen, and drops as soon as anything
// the result depends on changes: the table errors of the result, and then the nearest values that bring an input inside
// the limit that it misses.
//
// They run in the panel's second worker. An estimate takes seconds on a large sheet, and in the first
// worker (sheetEvaluator.svelte.ts) it would hold up the next result, or stop that worker and its
// tables on every edit. The second one keeps only the tables of the job it runs, and none once it has
// nothing to run.
//
// Call once during component init (it registers $effect).

/* eslint svelte/prefer-svelte-reactivity: 'off' -- every Set and Map here but `open` is replaced
   whole, never changed, so what reads one follows the state that holds it. */

import {
  conditionKeyId,
  hasDesign,
  missedInputs,
  noErrors,
  sameCondition,
  tableErrorMarked,
  tableErrorMarks,
  treeCheckResults,
  type CharacterizedDevice,
  type CheckResult,
  type ConditionKey,
  type ConditionRun,
  type MovedNode,
  type NearestValues,
  type PointTableErrors,
  type ReadBetween,
  type TableError,
  type TableErrorOf,
  type WithinError,
  withinTexts,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { errorText, estimateLine, reasonHtml, type Written } from './errortext';
import type { Bench } from './families';
import type { JobOf, SheetEvaluator } from './sheetEvaluator.svelte';

/** An answered run whose errors are wanted, with what it was asked on. Its verdicts are the ones before the
 *  errors are known. A new object is a new
 *  question, and the errors of the one before are dropped. */
export interface ErrorQuestion {
  readonly bench: Bench;
  readonly primary: CharacterizedDevice;
  readonly job: JobOf<'run'>;
  readonly runs: readonly ConditionRun[];
}

export interface ErrorHostOpts {
  /** The panel's second worker, which the panel closes. */
  evaluator: SheetEvaluator;
  /** Undefined while there is no result, or none for the inputs as they are now. */
  question: () => ErrorQuestion | undefined;
  /** The runs on the screen, which can be of older inputs. */
  shown: () => readonly ConditionRun[] | undefined;
  /** The condition whose numbers are on the screen: its errors come first. */
  first: () => ConditionKey | undefined;
  /** While true nothing starts, for example while the numbers wait for a length. */
  paused: () => boolean;
  /** A point of a run as the panel names it. */
  pointName: (key: ConditionKey, rangeEnd: string | undefined) => string;
  /** Leaves out each point that meets all its requirements. For a design whose numbers have no mark, which
   *  only says if it misses a requirement by less than the error. */
  missesOnly?: boolean;
}

/** What the marks of a check read of it. */
type ShownCheck = Pick<
  CheckResult,
  | 'id'
  | 'lhsValue'
  | 'rhsValue'
  | 'above'
  | 'tolPct'
  | 'rawMargin'
  | 'status'
  | 'region'
  | 'transistor'
>;

/** A point of a run: a condition, and the end of the operating range where it is one. */
export interface ErrorPoint {
  readonly key: ConditionKey;
  readonly rangeEnd?: string;
  /** The place of the operating point in its list, where it is not the one that the sheet shows. */
  readonly listed?: number;
}

/** What a number is, for its mark: its name as safe HTML, and how it is written. */
export interface Marked extends Written {
  readonly what: string;
}

/** A mark beside a number, and the reason it opens. */
export interface ErrorMark {
  /** `± 0.1 dB` */
  readonly text: string;
  /** Whether the table can't decide the check that the number belongs to. */
  readonly near: boolean;
  readonly open: boolean;
  readonly toggle: () => void;
  /** The reason, line by line, as safe HTML. */
  readonly lines: () => readonly string[];
  /** What the estimate is, under the reason. */
  readonly estimate: string;
}

export interface CheckMarks {
  readonly lhs?: ErrorMark;
  readonly rhs?: ErrorMark;
  /** Set where the margin is smaller than its table error: both as the row writes them. */
  readonly within?: ReturnType<typeof withinTexts>;
}

/** `none`: there is no sized design, so no number has an error to calculate. */
export type ErrorState = 'none' | 'calculating' | 'ready' | 'failed';

/** Some points of one condition, which one job calculates. */
interface Part extends ErrorPoint {
  readonly id: string;
  readonly points: 'centre' | 'ends';
}

interface Answer {
  readonly to: ErrorQuestion;
  readonly done: ReadonlySet<string>;
  readonly points: ReadonlyMap<string, PointTableErrors>;
  /** The device that causes most of an error, by the number and its point; null where none does. */
  readonly devices: ReadonlyMap<string, ReadBetween | null>;
  /** Absent before it is looked for. */
  readonly nearest?: readonly NearestValues[];
  readonly failed?: string;
}

/** The error that an open reason explains. */
interface Asked extends ErrorPoint {
  readonly of: TableErrorOf;
  readonly errors: PointTableErrors;
}

const pointId = ({ key, rangeEnd }: ErrorPoint): string =>
  `${conditionKeyId(key)}|${rangeEnd ?? ''}`;
const askedId = (a: Asked): string =>
  `${pointId(a)}|${a.listed ?? ''}|${'value' in a.of ? a.of.value : `${a.of.side} ${a.of.check}`}`;

export interface ErrorHost {
  readonly state: ErrorState;
  /** The errors of one point, where they are known. */
  at(point: ErrorPoint): PointTableErrors | undefined;
  /** The required voltages that have moved at a point (movedNodes). */
  movedAt(point: ErrorPoint): readonly MovedNode[];
  /** What the verdict of a point of `runs` takes: its errors, or none where the calculation of them failed.
   *  Undefined while they are not known yet. A result that is older than the inputs keeps the ones it had, so
   *  its verdict doesn't change before the next one comes. */
  forVerdict(runs: readonly ConditionRun[], point: ErrorPoint): PointTableErrors | undefined;
  /** How many conditions have all their errors, and how many there are. */
  readonly progress: { readonly ready: number; readonly of: number };
  readonly failed: string | undefined;
  /** The typed values that bring each missed input inside its limit. Undefined while they are not known yet, and
   *  empty where no input misses its limit or no single value does it. */
  readonly nearest: readonly NearestValues[] | undefined;
  /** What each point says its errors leave out. */
  readonly points: readonly (ErrorPoint & { readonly errors: PointTableErrors })[];
  /** The mark of one value of a point, by its name in PointTableErrors. `place` tells the places
   *  apart that show the same number, because each opens its own reason. */
  value(
    place: string,
    point: ErrorPoint | undefined,
    name: string,
    value: number | undefined,
    as: Marked,
  ): ErrorMark | undefined;
  /** The marks of a check that is shown at `point`. `worst` is the check at the corner where its
   *  margin is smallest, where the row shows that margin. */
  check(
    place: string,
    point: ErrorPoint | undefined,
    check: ShownCheck,
    as: Marked,
    worst?: ErrorPoint & { readonly check: CheckResult },
  ): CheckMarks;
}

export function errorHost(o: ErrorHostOpts): ErrorHost {
  const { evaluator: estimator } = o;

  let answer = $state.raw<Answer | null>(null);
  const question = $derived(o.question());
  /** The errors that belong to the numbers on the screen. */
  const now = $derived(question && answer?.to === question ? answer : undefined);
  /** The same for the row of a verdict. A result that is older than the inputs keeps its row until the next one comes. */
  const ofRow = $derived(now ?? (!question && answer?.to.runs === o.shown() ? answer : undefined));
  const open = new SvelteMap<string, Asked>();

  const baseOf = ({ job }: ErrorQuestion): ConditionKey => job.base ?? job.keys[0];
  /** The jobs of the question in the order they run: the condition on the screen first, and in each
   *  condition the centre before the ends of the operating range. */
  const parts = $derived.by((): readonly Part[] => {
    const q = question;
    if (!q) return [];
    const sized = q.runs.find((r) => sameCondition(r.key, baseOf(q)))?.result?.items;
    if (!sized) return [];
    const isWhole = hasDesign(sized);
    const first = o.first();
    const isFirst = (r: ConditionRun): boolean => !!first && sameCondition(r.key, first);
    const runs = q.runs.filter((r) => r.result);
    return [...runs.filter(isFirst), ...runs.filter((r) => !isFirst(r))].flatMap((r) => {
      const isMissed = ({ rangeEnd }: ConditionRun['points'][number]): boolean => {
        const at = rangeEnd ? r.result?.rangeEnds?.find((e) => e.name === rangeEnd) : r.result;
        return !!at && [...treeCheckResults(at).values()].some(({ status }) => status === 'fail');
      };
      // Without a whole design, only a point whose verdict waits for its errors has some.
      const isAsked = (p: ConditionRun['points'][number]): boolean =>
        p.verdict?.notCompared === true || (isWhole && (!o.missesOnly || isMissed(p)));
      const [centre, ...ends] = r.points;
      return [
        ...(isAsked(centre) ? (['centre'] as const) : []),
        ...(ends.some(isAsked) ? (['ends'] as const) : []),
      ].map((points): Part => ({ key: r.key, points, id: `${conditionKeyId(r.key)} ${points}` }));
    });
  });
  const state = $derived.by((): ErrorState => {
    if (!parts.length) return 'none';
    if (now?.failed !== undefined) return 'failed';
    return now && parts.every((p) => now.done.has(p.id)) ? 'ready' : 'calculating';
  });
  const progress = $derived.by(() => {
    const left = new Set(
      parts.filter((p) => !now?.done.has(p.id)).map((p) => conditionKeyId(p.key)),
    );
    const of = new Set(parts.map((p) => conditionKeyId(p.key))).size;
    return { ready: of - left.size, of };
  });
  const points = $derived(
    parts.flatMap(({ key }, i) => {
      if (parts.findIndex((p) => sameCondition(p.key, key)) !== i) return [];
      const run = now?.to.runs.find((r) => sameCondition(r.key, key));
      return (run?.points ?? []).flatMap(({ rangeEnd }) => {
        const at = { key, rangeEnd };
        const errors = now?.points.get(pointId(at));
        return errors ? [{ ...at, errors }] : [];
      });
    }),
  );

  /** Whether an input misses its limit at a point. */
  const missesLimit = $derived.by(() => {
    const of = question ?? ofRow?.to;
    return !!of && !o.missesOnly && missedInputs(of.runs).length > 0;
  });

  // A new question: the errors, the open reasons and the job of the one before end here. While there is no
  // question, the last answer stays for the verdict of its result.
  $effect(() => {
    const to = question;
    untrack(() => {
      estimator.cancel('errors');
      estimator.cancel('errordevice');
      estimator.cancel('nearest');
      open.clear();
      if (to) answer = { to, done: new Set(), points: new Map(), devices: new Map() };
    });
  });

  /** The jobs one after the other. Each answer changes `answer`, which runs this again. */
  $effect(() => {
    const a = now;
    if (!a || a.failed !== undefined || o.paused()) return;
    const { bench, primary, job, runs } = a.to;
    const ctx = { bench, primary, runs };
    const about = { doc: job.doc, base: baseOf(a.to), settings: job.settings };
    const add = (more: (to: Answer) => Partial<Answer>): void => {
      if (answer?.to === a.to) answer = { ...answer, ...more(answer) };
    };
    const fail = (failed: string): void => add(() => ({ failed }));

    const asked = [...open.values()].find((x) => !a.devices.has(askedId(x)));
    if (asked) {
      const { key, of, errors } = asked;
      // Only the error asked about goes with the job, not every error of the point.
      const slim: PointTableErrors = {
        ...errors,
        values: 'value' in of ? { [of.value]: errors.values[of.value] } : {},
        checks: 'check' in of ? { [of.check]: errors.checks[of.check] } : {},
        gaps: [],
      };
      const know = (found: ReadBetween | undefined): void =>
        add(({ devices }) => ({
          devices: new Map([...devices, [askedId(asked), found ?? null]]),
        }));
      // A job that fails leaves the reason without a device, and every error stays.
      estimator.request(
        { kind: 'errordevice', at: key, errors: slim, of, ...about },
        ctx,
        know,
        () => know(undefined),
      );
    }
    const part = parts.find((p) => !a.done.has(p.id));
    if (part)
      estimator.request(
        { kind: 'errors', at: part.key, points: part.points, ...about },
        ctx,
        (found) =>
          add(({ done, points }) => ({
            done: new Set([...done, part.id]),
            points: new Map([
              ...points,
              ...found.map((e): [string, PointTableErrors] => [
                pointId({ key: part.key, rangeEnd: e.rangeEnd }),
                e,
              ]),
            ]),
          })),
        fail,
      );
    const isNearestOpen = missesLimit && a.nearest === undefined;
    if (!part && isNearestOpen)
      estimator.request(
        { ...job, kind: 'nearest' },
        ctx,
        (nearest) => add(() => ({ nearest })),
        () => add(() => ({ nearest: [] })),
      );
    if (!asked && !part && !isNearestOpen) estimator.release();
  });

  const errorsAt = (point: ErrorPoint | undefined): PointTableErrors | undefined => {
    const errors = point && now?.points.get(pointId(point));
    if (point?.listed === undefined) return errors;
    return errors?.others?.find((e) => e.listed === point.listed);
  };

  function mark(
    place: string,
    m: Marked & { value: number; asked: Asked; error: TableError },
    within?: WithinError & { readonly error: TableError; readonly where?: string },
  ): ErrorMark {
    return {
      text: `±\u00a0${errorText(m.value, m.error, m)}`,
      near: within !== undefined,
      get open() {
        return open.has(place);
      },
      toggle: () => void (open.has(place) ? open.delete(place) : open.set(place, m.asked)),
      lines: () =>
        reasonHtml({
          ...m,
          within,
          reads: m.asked.errors.reads,
          device: now?.devices.get(askedId(m.asked)) ?? undefined,
        }),
      estimate: estimateLine(within?.error ?? m.error),
    };
  }

  return {
    get state() {
      return state;
    },
    get progress() {
      return progress;
    },
    get failed() {
      return now?.failed;
    },
    get nearest() {
      return missesLimit ? ofRow?.nearest : [];
    },
    get points() {
      return points;
    },
    at: errorsAt,
    movedAt: (point) => ofRow?.points.get(pointId(point))?.moved ?? [],
    forVerdict: (runs, point) =>
      answer?.to.runs !== runs
        ? undefined
        : (answer.points.get(pointId(point)) ??
          (answer.failed === undefined ? undefined : noErrors('no-answer'))),
    value(place, point, name, value, as) {
      const errors = errorsAt(point);
      const error = errors && Object.hasOwn(errors.values, name) ? errors.values[name] : undefined;
      if (!point || !errors || !error || value === undefined) return undefined;
      if (!tableErrorMarked(value, error, as.unit)) return undefined;
      return mark(place, { ...as, value, error, asked: { ...point, of: { value: name }, errors } });
    },
    check(place, point, check, as, worst) {
      const errors = errorsAt(point);
      const own = errors?.checks[check.id];
      if (!point || !errors || !own) return {};
      // The row shows the margin of the worst corner, so that margin and its error decide.
      const worstErrors = worst && errorsAt(worst);
      const tight = worst
        ? { at: worst, errors: worstErrors, check: worst.check }
        : { at: point, errors, check };
      const margin = tight.errors?.checks[check.id]?.margin ?? { error: 0 };
      const marks = tableErrorMarks(
        { ...check, rawMargin: tight.check.rawMargin },
        { ...own, margin },
        as.unit,
      );
      const elsewhere = worst && pointId(worst) !== pointId(point);
      const within = marks.within
        ? {
            margin: tight.check.rawMargin,
            limit: tight.check.rhsValue,
            error: margin,
            unit: as.unit,
            ...(tight.check.above === undefined
              ? {}
              : { above: tight.check.above, tolPct: tight.check.tolPct }),
            ...(check.region ? { region: check.region } : {}),
            ...(check.transistor === undefined ? {} : { transistor: check.transistor }),
            ...(elsewhere ? { where: o.pointName(worst.key, worst.rangeEnd) } : {}),
          }
        : undefined;
      const side = (which: 'lhs' | 'rhs'): ErrorMark =>
        mark(
          `${place} ${which}`,
          {
            ...as,
            what: which === 'lhs' ? as.what : 'the limit',
            value: which === 'lhs' ? check.lhsValue : check.rhsValue,
            error: own[which],
            asked: within
              ? { ...tight.at, of: { check: check.id, side: 'margin' }, errors: tight.errors! }
              : { ...point, of: { check: check.id, side: which }, errors },
          },
          within,
        );
      return {
        ...(marks.lhs ? { lhs: side('lhs') } : {}),
        ...(marks.rhs ? { rhs: side('rhs') } : {}),
        ...(within ? { within: withinTexts(within) } : {}),
      };
    },
  };
}
