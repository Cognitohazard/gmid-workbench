// What the Sensitivity tab gives of the design on a sheet panel: how far each requirement and each
// result moves for 1 % of each choice, the feasible range of each choice, and how each result leans
// on each device property.
//
// The changes for 1 % are calculated when the tab opens or when a transistor is clicked in the view
// Voltages, and the device properties when their table opens. A feasible range takes many evaluations, so
// the designer asks for it, for every choice or for one. The ranges run in the panel's second worker, one
// choice after the other, so a sweep does not wait for them.
//
// An edit makes everything here out of date. The changes for 1 % stay on the screen, marked, until the
// new ones are there. The ranges go at once.
//
// Call once during component init (it registers $effect).

import type {
  FeasibleRange,
  PropertySensitivities,
  SearchedRange,
  SheetSensitivity,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { ErrorQuestion } from './errorHost.svelte';
import type { SheetEvaluator } from './sheetEvaluator.svelte';
import type { JobKind } from './sheetjobs';

type ChoiceJob = Extract<JobKind, 'sens' | 'searched' | 'feasible' | 'props'>;

export interface ChoiceHostOpts {
  readonly evaluator: SheetEvaluator;
  /** The panel's second worker. */
  readonly background: SheetEvaluator;
  /** The answered run of the design. Undefined while there is none for the inputs as they are now, or
   *  none whose verdict is decided. */
  readonly question: () => ErrorQuestion | undefined;
  /** The check to read first, by its key in a sensitivity (SheetSensitivityCheck.id). */
  readonly check: () => string | undefined;
  /** Which sheet the panel holds: an edit keeps it, and the choice of another sheet changes it. */
  readonly sheet: () => unknown;
  /** Whether the tab is open. */
  readonly open: () => boolean;
  /** Whether something else on the screen needs `rows`. */
  readonly needsRows?: () => boolean;
  /** Whether something else on the screen needs `searched`. */
  readonly needsSearched?: () => boolean;
  readonly failed: (kind: ChoiceJob, error: string) => void;
  readonly answered: (kind: ChoiceJob) => void;
}

export interface ChoiceHost {
  /** Whether there is a design to calculate for. */
  readonly ready: boolean;
  /** How each choice moves the checks and the results. Undefined until it is known for this sheet. */
  readonly rows: readonly SheetSensitivity[] | undefined;
  /** Whether `rows` are of the sheet before its last change. */
  readonly outdated: boolean;
  /** Where the range of each choice is looked for (searchedRanges). Undefined until it is known. */
  readonly searched: ReadonlyMap<string, SearchedRange | undefined> | undefined;
  /** The feasible range of a choice, where it was calculated for this design. */
  range(name: string): FeasibleRange | undefined;
  /** Whether a feasible range is being calculated. */
  readonly finding: boolean;
  /** Calculate the ranges of these choices, before any that still waits. */
  find(names: readonly string[]): void;
  stop(): void;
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
  const question = $derived(o.question());
  let changes = $state.raw<About<readonly SheetSensitivity[]>>();
  let places = $state.raw<About<ReadonlyMap<string, SearchedRange | undefined>>>();
  let view = $state.raw<About<PropertySensitivities>>();
  let ranges = $state.raw<About<Readonly<Record<string, FeasibleRange>>>>();
  let asked = $state.raw<About<readonly string[]>>();
  let propertiesOpen = $state(false);

  /** An answer about the design as it is now. */
  const now = <T>(a: About<T> | undefined): T | undefined =>
    a && a.to === question ? a.value : undefined;
  const ofSheet = <T>(a: About<T> | undefined): T | undefined =>
    a && a.sheet === o.sheet() ? a.value : undefined;
  /** What makes an answer to `to`, for the sheet that the panel holds when it is asked. */
  const answerTo = (to: ErrorQuestion) => {
    const sheet = o.sheet();
    return <T>(value: T): About<T> => ({ to, sheet, value });
  };
  const waiting = $derived(now(asked) ?? []);

  const withdraw = (kind: 'sens' | 'searched' | 'props'): void => {
    o.evaluator.cancel(kind);
    o.answered(kind);
  };
  $effect(() => {
    const to = o.open() || o.needsRows?.() ? question : undefined;
    const check = o.check();
    if (!to) return withdraw('sens');
    const { bench, primary, refs, job } = to;
    const about = answerTo(to);
    o.evaluator.request<'sens'>(
      {
        kind: 'sens',
        doc: job.doc,
        // Where the design is sized.
        at: job.base ?? job.keys[0],
        ...(check === undefined ? {} : { check }),
        settings: job.settings,
      },
      { bench, primary, refs },
      (rows) => {
        o.answered('sens');
        changes = about(rows ?? []);
      },
      (e) => o.failed('sens', e),
    );
  });
  $effect(() => {
    const to = o.open() || o.needsSearched?.() ? question : undefined;
    if (!to) return withdraw('searched');
    const { bench, primary, refs, job } = to;
    const about = answerTo(to);
    o.evaluator.request<'searched'>(
      { ...job, kind: 'searched' },
      { bench, primary, refs },
      (map) => {
        o.answered('searched');
        places = about(map);
      },
      (e) => o.failed('searched', e),
    );
  });
  $effect(() => {
    const to = o.open() && propertiesOpen ? question : undefined;
    if (!to) return withdraw('props');
    const { bench, primary, refs, job } = to;
    const about = answerTo(to);
    o.evaluator.request<'props'>(
      { kind: 'props', doc: job.doc, at: job.base ?? job.keys[0], settings: job.settings },
      { bench, primary, refs },
      (value) => {
        o.answered('props');
        view = value ? about(value) : undefined;
      },
      (e) => o.failed('props', e),
    );
  });
  /** One choice after the other. Each answer runs this again. */
  $effect(() => {
    const to = question;
    const [param] = waiting;
    if (!to || param === undefined) return void o.background.cancel('feasible');
    const { bench, primary, refs, job } = to;
    const about = answerTo(to);
    o.background.request<'feasible'>(
      { ...job, kind: 'feasible', param },
      { bench, primary, refs },
      (range) => {
        o.answered('feasible');
        untrack(() => {
          ranges = about({ ...now(ranges), [param]: range });
          asked = about(waiting.filter((n) => n !== param));
        });
        o.background.release();
      },
      (e) => {
        asked = undefined;
        o.failed('feasible', e);
      },
    );
  });

  return {
    get ready() {
      return question !== undefined;
    },
    get rows() {
      return ofSheet(changes);
    },
    get outdated() {
      return now(changes) === undefined;
    },
    get searched() {
      return ofSheet(places);
    },
    range: (name) => now(ranges)?.[name],
    get finding() {
      return waiting.length > 0;
    },
    find: (names) => {
      if (!question) return;
      o.answered('feasible');
      asked = answerTo(question)([...names, ...waiting.filter((n) => !names.includes(n))]);
    },
    stop: () => (asked = undefined),
    get properties() {
      return now(view);
    },
    showProperties: (open) => (propertiesOpen = open),
  };
}
