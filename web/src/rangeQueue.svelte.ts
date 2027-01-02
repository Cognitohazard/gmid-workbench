// Ranges that the designer asks for with a click, because each one takes many evaluations of the
// design: the feasible range of a choice, and how far a value from outside the circuit can go. They run
// in the panel's second worker, one after the other, so a sweep does not wait for them.
//
// An edit makes a range wrong, so all of them go at once.
//
// Call once during component init (it registers $effect).

import type { LinedSheet } from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { ErrorQuestion } from './errorHost.svelte';
import type { JobOf, SheetEvaluator } from './sheetEvaluator.svelte';
import type { JobResults } from './sheetjobs';

type RangeJob = 'feasible' | 'worksover';

export interface RangeQueueOpts<K extends RangeJob> {
  readonly kind: K;
  /** The panel's second worker. */
  readonly background: SheetEvaluator;
  /** The answered run of the design. Undefined while there is none for the inputs as they are now, or
   *  none whose verdict is decided. */
  readonly question: () => ErrorQuestion | undefined;
  /** The sheet that the ranges are asked of, where it is not the one of the run. */
  readonly docOf?: (doc: LinedSheet) => LinedSheet;
  readonly failed: (kind: K, error: string) => void;
  readonly answered: (kind: K) => void;
}

export interface RangeQueue<R> {
  /** Whether there is a design to calculate for. */
  readonly ready: boolean;
  /** The range of the value with this name, where it was calculated for this design. */
  range(name: string): R | undefined;
  /** Whether a range is being calculated. */
  readonly finding: boolean;
  /** Whether the range of this value is asked for and not there yet. */
  isAsked(name: string): boolean;
  /** Calculate the ranges of these values, before any that still waits. */
  find(names: readonly string[]): void;
  /** Stop, and keep the ranges that are there. */
  stop(): void;
}

export function rangeQueue<K extends RangeJob>(o: RangeQueueOpts<K>): RangeQueue<JobResults[K]> {
  /** What was found and what still waits, for the design of one question. */
  interface Asked {
    readonly to: ErrorQuestion;
    readonly found: Readonly<Record<string, JobResults[K]>>;
    readonly waiting: readonly string[];
  }
  const question = $derived(o.question());
  let asked = $state.raw<Asked>();
  const now = $derived(asked && asked.to === question ? asked : undefined);
  const waiting = $derived(now?.waiting ?? []);

  /** One value after the other. Each answer runs this again. */
  $effect(() => {
    const to = question;
    const [param] = waiting;
    if (!to || param === undefined) return void o.background.cancel(o.kind);
    const { bench, primary, job } = to;
    // How far a value from outside can go is asked of the sizes that the run gave.
    const about = o.kind === 'worksover' ? { runs: to.runs } : {};
    o.background.request<K>(
      { ...job, doc: o.docOf?.(job.doc) ?? job.doc, kind: o.kind, param } as JobOf<K>,
      { bench, primary, ...about },
      (range) => {
        o.answered(o.kind);
        untrack(() => {
          const found = { ...now?.found, [param]: range };
          asked = { to, found, waiting: waiting.filter((n) => n !== param) };
        });
        o.background.release();
      },
      (e) => {
        untrack(() => (asked = asked && { ...asked, waiting: [] }));
        o.failed(o.kind, e);
      },
    );
  });

  return {
    get ready() {
      return question !== undefined;
    },
    range: (name) => now?.found[name],
    get finding() {
      return waiting.length > 0;
    },
    isAsked: (name) => waiting.includes(name),
    find: (names) => {
      if (!question) return;
      o.answered(o.kind);
      const later = waiting.filter((n) => !names.includes(n));
      asked = { to: question, found: now?.found ?? {}, waiting: [...names, ...later] };
    },
    stop: () => (asked = asked && { ...asked, waiting: [] }),
  };
}
