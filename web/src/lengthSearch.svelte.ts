// The length that the sheet of a panel leaves open to the search (SheetVar.prefer): when a search runs,
// what the panel shows meanwhile, and what the search found.
//
// A search starts by itself when an edit has made the stored length out of date, because one change
// should take one click. A newer edit replaces it. Until it ends, the panel shows the design at the
// length before the edit.
//
// The searches run in the panel's evaluation worker (sheetjobs.ts). Call once during component init
// (it registers $effect).

import {
  foundFor,
  foundIsCurrent,
  openLength,
  withFindResult,
  withParams,
  type CharacterizedDevice,
  type ConditionKey,
  type FindResult,
  type LengthFound,
  type LinedSheet,
  type Settings,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { Bench } from './families';
import type { SheetEvaluator } from './sheetEvaluator.svelte';

/** What a search reads: the sheet as it is checked, the conditions, and the tables. */
export interface FindQuestion {
  readonly doc: LinedSheet;
  readonly keys: readonly ConditionKey[];
  readonly base: ConditionKey | undefined;
  readonly settings: Settings;
  readonly bench: Bench;
  readonly primary: CharacterizedDevice;
}

export interface LengthSearchOpts {
  readonly evaluator: SheetEvaluator;
  /** The sheet as the designer wrote it, with the length that was stored. */
  readonly sheet: () => LinedSheet;
  /** Undefined while nothing can be evaluated. */
  readonly question: () => FindQuestion | undefined;
  /** While true no search starts, for example while a slider is dragged. */
  readonly paused: () => boolean;
  /** Keep what was found with the sheet. */
  readonly store: (result: FindResult) => void;
  readonly failed: (kind: 'find', error: string) => void;
  readonly answered: (kind: 'find') => void;
}

/** `none`: the sheet leaves no length open, or nothing can be evaluated. `finding`: the stored length is
 *  out of date and a search runs, or waits for the end of a drag. `stopped`: it is out of date and the
 *  designer stopped the search. `found`: it belongs to its inputs, or the search ended with none. */
export type FindState = 'none' | 'finding' | 'stopped' | 'found';

export interface LengthSearchHost {
  readonly state: FindState;
  /** The sheet as the panel evaluates and shows it: with the found length, or with the one before the edit
   *  while it is not known. */
  readonly doc: LinedSheet;
  /** The param of the open length. */
  readonly open: string | undefined;
  /** How many lengths the running search has evaluated. */
  readonly tried: number;
  /** What the last search found, while it belongs to the inputs. */
  readonly found: LengthFound | undefined;
  /** The length before the edit that started the last search, or before the running one. */
  readonly before: number | undefined;
  stop(): void;
  again(): void;
}

interface Last {
  readonly result: FindResult;
  /** The length before it. */
  readonly was: number | undefined;
}

export function lengthSearch(o: LengthSearchOpts): LengthSearchHost {
  const open = $derived(openLength(o.sheet()));
  const question = $derived(open && o.question());
  /** The inputs as they are now, as one string: a length found for another string is out of date. */
  const inputs = $derived(
    question &&
      foundFor(
        question.doc,
        question.primary,
        question.keys,
        question.bench.deviceOf,
        question.base,
        { settings: question.settings },
      ),
  );
  let last = $state.raw<Last | undefined>();
  /** The inputs whose search the designer stopped. */
  let stoppedAt = $state<string | undefined>();
  let tried = $state(0);

  const done = $derived(last && last.result.for === inputs ? last : undefined);
  const stored = $derived(inputs !== undefined && foundIsCurrent(o.sheet(), inputs));
  const state = $derived<FindState>(
    inputs === undefined
      ? 'none'
      : done || stored
        ? 'found'
        : stoppedAt === inputs
          ? 'stopped'
          : 'finding',
  );
  /** The length as it was last known: found, or typed where none was. */
  const known = $derived(open && (open.found?.value ?? open.value));
  const doc = $derived.by((): LinedSheet => {
    const sheet = o.sheet();
    if (!open || known === undefined) return sheet;
    if (done) return withFindResult(sheet, done.result);
    return stored ? sheet : withParams(sheet, { [open.name]: known });
  });

  const jobOf = (q: FindQuestion) => ({
    doc: q.doc,
    keys: [...q.keys],
    ...(q.base ? { base: q.base } : {}),
    settings: q.settings,
  });
  $effect(() => {
    const q = question;
    if (!q || state !== 'finding' || o.paused()) {
      tried = 0;
      untrack(() => o.evaluator.cancel('find'));
      return;
    }
    o.evaluator.request<'find'>(
      { kind: 'find', ...jobOf(q) },
      {
        bench: q.bench,
        primary: q.primary,
        onProgress: (count) => (tried = count),
      },
      (result) => {
        tried = 0;
        o.answered('find');
        untrack(() => {
          // An answer for the inputs before a newer edit is not kept.
          if (result.for !== inputs) return;
          last = { result, was: known };
          o.store(result);
        });
      },
      (e) => {
        tried = 0;
        stoppedAt = untrack(() => inputs);
        o.failed('find', e);
      },
    );
  });
  return {
    get state() {
      return state;
    },
    get doc() {
      return doc;
    },
    get open() {
      return open?.name;
    },
    get tried() {
      return tried;
    },
    get found() {
      return done?.result.length;
    },
    get before() {
      return done ? done.was : known;
    },
    stop: () => (stoppedAt = inputs),
    again: () => (stoppedAt = undefined),
  };
}
