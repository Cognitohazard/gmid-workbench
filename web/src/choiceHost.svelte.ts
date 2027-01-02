// What the Sensitivity tab gives of the design on a sheet panel: how far each requirement and each
// result moves with each choice and why, the feasible range of each choice, and how each result leans
// on each device property.
//
// The changes are calculated when the tab opens or when a transistor is clicked in the view
// Voltages, the reason of a change when its list opens, and the device properties when their table opens.
// The designer asks for the feasible ranges (rangeQueue), for every choice or for one. The Sweep tab shows
// the range of the swept choice without that.
//
// An edit makes everything here out of date. The changes stay on the screen, marked, until the
// new ones are there. The ranges go at once.
//
// Call once during component init (it registers $effect).

import {
  worstPointByCheck,
  type CheckWorstPoint,
  type FeasibleRange,
  type LinedSheet,
  type PropertySensitivities,
  type ReasonAsked,
  type SearchedRange,
  type SheetReason,
  type SheetSensitivity,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { CalculationHost } from './calculationHost.svelte';
import { columnsOf } from './changes';
import type { ErrorQuestion } from './errorHost.svelte';
import { rangeQueue, type RangeQueue } from './rangeQueue.svelte';

export interface ChoiceHostOpts {
  readonly calculation: CalculationHost;
  /** The sheet with the ends that a sweep has, on each value that has no range of its own. */
  readonly withSweepEnds: (doc: LinedSheet) => LinedSheet;
  /** The check that has the first column, by its key in a sensitivity (SheetSensitivityCheck.id). */
  readonly check: () => string | undefined;
  /** Whether the tab is open. */
  readonly open: () => boolean;
  /** Whether something else on the screen needs `rows`. */
  readonly needsRows?: () => boolean;
  /** Whether something else on the screen needs `searched`. */
  readonly needsSearched?: () => boolean;
  /** The choice whose range the screen shows without a click, if there is one. */
  readonly needsRange?: () => string | undefined;
}

/** The feasible ranges with what else is known of the choices. */
export interface ChoiceHost extends RangeQueue<FeasibleRange> {
  /** How each choice moves the checks and the results. Undefined until it is known for this sheet. */
  readonly rows: readonly SheetSensitivity[] | undefined;
  /** Where a requirement of a column is worst in the finished design, by its key. `rows` has its changes there.
   *  Undefined where it has a margin nowhere. */
  readonly worstOf: (id: string) => CheckWorstPoint | undefined;
  /** Whether `rows` are of the sheet before its last change. */
  readonly outdated: boolean;
  /** Ask why one of these changes is what it is, or withdraw the question. */
  explain(asked: ReasonAsked | undefined): void;
  /** The answer: undefined until it is there, and null where there is none. */
  readonly reason: SheetReason | null | undefined;
  /** Where the range of each choice is looked for (searchedRanges). Undefined until it is known. */
  readonly searched: ReadonlyMap<string, SearchedRange | undefined> | undefined;
  /** Whether the design on the screen is borderline. */
  readonly isNear: boolean;
  /** How the results lean on the device properties, while its table is open. */
  readonly properties: PropertySensitivities | undefined;
  /** Say whether the table of the device properties is open. */
  showProperties(open: boolean): void;
}

/** An answer, with the design that it is about. */
interface About<T> {
  readonly to: ErrorQuestion;
  readonly sheet: unknown;
  readonly value: T;
}

export function choiceHost(o: ChoiceHostOpts): ChoiceHost {
  const { evaluator, background, failed, answered } = o.calculation;
  const question = $derived(o.calculation.decidedRun);
  type Points = readonly CheckWorstPoint[];
  let changes = $state.raw<About<{ rows: readonly SheetSensitivity[]; points: Points }>>();
  let places = $state.raw<About<ReadonlyMap<string, SearchedRange | undefined>>>();
  let view = $state.raw<About<PropertySensitivities>>();
  let asked = $state.raw<ReasonAsked>();
  let reason = $state.raw<About<{ to: ReasonAsked; is: SheetReason | null }>>();
  let propertiesOpen = $state(false);
  const ranges = rangeQueue({
    kind: 'feasible',
    background,
    question: () => question,
    docOf: o.withSweepEnds,
    failed,
    answered,
  });

  $effect(() => {
    const name = question && o.needsRange?.();
    if (name !== undefined) untrack(() => ranges.range(name) ?? ranges.find([name]));
  });

  /** An answer about the design as it is now. */
  const now = <T>(a: About<T> | undefined): T | undefined =>
    a && a.to === question ? a.value : undefined;
  const ofSheet = <T>(a: About<T> | undefined): T | undefined =>
    a && a.sheet === o.calculation.sheetSlot ? a.value : undefined;
  /** What makes an answer to `to`, for the sheet that the panel holds when it is asked. */
  const answerTo = (to: ErrorQuestion) => {
    const sheet = o.calculation.sheetSlot;
    return <T>(value: T): About<T> => ({ to, sheet, value });
  };

  /** The worst points of the finished design. They stay the same object until one of them changes, because the table
   *  errors arrive one after the other, and the changes are not calculated again for each. */
  let last: { readonly key: string; readonly points: Points } | undefined;
  const points = $derived.by((): Points => {
    if (!question) return [];
    const worst = worstPointByCheck(o.calculation.runs);
    const found = columnsOf(question.job.doc, o.check()).flatMap((id) => worst.get(id) ?? []);
    const key = JSON.stringify(
      found.map(({ id, key, rangeEnd, status }) => [id, key, rangeEnd, status]),
    );
    if (last?.key !== key) last = { key, points: found };
    return last.points;
  });
  /** What the worker needs of a point. */
  const placeOf = ({ id, key, rangeEnd }: CheckWorstPoint) => ({
    ...{ id, key },
    ...(rangeEnd === undefined ? {} : { rangeEnd }),
  });

  const withdraw = (kind: 'sens' | 'reason' | 'searched' | 'props'): void => {
    evaluator.cancel(kind);
    answered(kind);
  };
  $effect(() => {
    const to = o.open() || o.needsRows?.() ? question : undefined;
    const at = points;
    if (!to) return withdraw('sens');
    const { bench, primary, job, runs } = to;
    const about = answerTo(to);
    evaluator.request<'sens'>(
      {
        kind: 'sens',
        doc: job.doc,
        // Where the design is sized.
        at: job.base ?? job.keys[0],
        points: at.map(placeOf),
        settings: job.settings,
      },
      { bench, primary, runs },
      (rows) => {
        answered('sens');
        changes = about({ rows: rows ?? [], points: at });
      },
      (e) => failed('sens', e),
    );
  });
  $effect(() => {
    const to = o.open() ? question : undefined;
    const number = asked;
    const at = points;
    if (!to || !number) return withdraw('reason');
    const { bench, primary, job, runs } = to;
    const about = answerTo(to);
    const answer = (is: SheetReason | null): void => {
      reason = about({ to: number, is });
    };
    evaluator.request<'reason'>(
      {
        ...{ kind: 'reason', doc: job.doc, at: job.base ?? job.keys[0] },
        ...{ asked: number, settings: job.settings },
        points: at.filter(({ id }) => 'check' in number.of && id === number.of.check).map(placeOf),
      },
      { bench, primary, runs },
      (is) => {
        answered('reason');
        answer(is);
      },
      (e) => {
        failed('reason', e);
        answer(null);
      },
    );
  });
  $effect(() => {
    const to = o.open() || o.needsSearched?.() ? question : undefined;
    if (!to) return withdraw('searched');
    const { bench, primary, job } = to;
    const about = answerTo(to);
    evaluator.request<'searched'>(
      { ...job, doc: o.withSweepEnds(job.doc), kind: 'searched' },
      { bench, primary },
      (map) => {
        answered('searched');
        places = about(map);
      },
      (e) => failed('searched', e),
    );
  });
  $effect(() => {
    const to = o.open() && propertiesOpen ? question : undefined;
    if (!to) return withdraw('props');
    const { bench, primary, job, runs } = to;
    const about = answerTo(to);
    evaluator.request<'props'>(
      { kind: 'props', doc: job.doc, at: job.base ?? job.keys[0], settings: job.settings },
      { bench, primary, runs },
      (value) => {
        answered('props');
        view = value ? about(value) : undefined;
      },
      (e) => failed('props', e),
    );
  });
  return {
    get ready() {
      return ranges.ready;
    },
    get rows() {
      return ofSheet(changes)?.rows;
    },
    worstOf: (id) => (ofSheet(changes)?.points ?? points).find((at) => at.id === id),
    get outdated() {
      return now(changes) === undefined;
    },
    explain: (number) => (asked = number),
    get reason() {
      const known = now(reason);
      return known && known.to === asked ? known.is : undefined;
    },
    get searched() {
      return ofSheet(places);
    },
    range: ranges.range,
    get isNear() {
      return o.calculation.sheetVerdict === 'borderline';
    },
    get finding() {
      return ranges.finding;
    },
    isAsked: ranges.isAsked,
    find: ranges.find,
    stop: ranges.stop,
    get properties() {
      return now(view);
    },
    showProperties: (open) => (propertiesOpen = open),
  };
}
