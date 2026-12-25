// The lengths that the sheet of a panel gives to the search (SheetVar.prefer): when a search runs,
// what the panel shows meanwhile, and what the search found.
//
// A search starts by itself when an edit has made the stored lengths out of date, because one change
// should take one click. A newer edit replaces it. Until it ends, the panel shows the design at the
// length before the edit. The reasons of what it found follow in the background, after everything
// else on the panel.
//
// The searches run in the panel's evaluation worker (sheetjobs.ts). Call once during component init
// (it registers $effect).

import {
  findOrderOf,
  finds,
  foundFor,
  foundIsCurrent,
  withFindResult,
  withParams,
  type CharacterizedDevice,
  type ConditionKey,
  type FindProgress,
  type FindResult,
  type LengthFound,
  type LinedSheet,
  type Settings,
  type SheetDoc,
  type SheetRefIndex,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { Bench } from './families';
import type { SheetEvaluator } from './sheetEvaluator.svelte';

/** A sheet as it is written: a stored one, or the lines of a sheet file. */
type Sheet = SheetDoc | LinedSheet;

/** What a search reads: the sheet as it is checked, the conditions, and the tables. */
export interface FindQuestion {
  readonly doc: Sheet;
  readonly keys: readonly ConditionKey[];
  readonly base: ConditionKey | undefined;
  readonly settings: Settings;
  readonly bench: Bench;
  readonly primary: CharacterizedDevice;
  readonly refs: SheetRefIndex;
}

export interface LengthSearchOpts {
  readonly evaluator: SheetEvaluator;
  /** The sheet as the designer wrote it. */
  readonly sheet: () => Sheet;
  /** Undefined while nothing can be evaluated. */
  readonly question: () => FindQuestion | undefined;
  /** While true no search starts, for example while a slider is dragged. */
  readonly paused: () => boolean;
  /** Whether the reasons of what it found have a place on the screen. */
  readonly explains: () => boolean;
  /** Keep the lengths that were found with the sheet. */
  readonly store: (result: FindResult) => void;
  readonly failed: (kind: 'find' | 'findwhy', error: string) => void;
  readonly answered: (kind: 'find' | 'findwhy') => void;
}

/** `none`: the sheet gives no length to the search, or nothing can be evaluated. `finding`: the
 *  stored lengths are out of date and a search runs, or waits for the end of a drag. `stopped`: they
 *  are out of date and the designer stopped the search. `found`: they belong to their inputs, or the
 *  search ended with none. */
export type FindState = 'none' | 'finding' | 'stopped' | 'found';

export interface LengthSearchHost {
  readonly state: FindState;
  /** The sheet as the panel evaluates and shows it: with the found lengths, or with the lengths
   *  before the edit while they are not known. */
  readonly doc: Sheet;
  /** The lengths given to the search, in their order. */
  readonly order: readonly string[];
  readonly progress: FindProgress | undefined;
  /** What the last search found for a length, while it belongs to the inputs. */
  of(name: string): LengthFound | undefined;
  /** The length before the edit that started the last search, or before the running one. */
  before(name: string): number | undefined;
  /** Whether the reasons are complete, and not only the length. */
  readonly explained: boolean;
  stop(): void;
  again(): void;
  /** Ask for the reasons of a length that was stored with the sheet. */
  explain(): void;
}

interface Last {
  readonly result: FindResult;
  /** The lengths before it. */
  readonly was: Readonly<Record<string, number>>;
  readonly explained: boolean;
}

export function lengthSearch(o: LengthSearchOpts): LengthSearchHost {
  const order = $derived(findOrderOf(o.sheet()));
  const question = $derived(order.length ? o.question() : undefined);
  /** The inputs as they are now, as one string: a length found for another string is out of date. */
  const inputs = $derived(
    question &&
      foundFor(
        question.doc,
        question.primary,
        question.keys,
        question.bench.deviceOf,
        question.refs,
        question.base,
        { settings: question.settings },
      ),
  );
  let last = $state.raw<Last | undefined>();
  /** The inputs whose search the designer stopped. */
  let stoppedAt = $state<string | undefined>();
  /** The inputs whose reasons the designer asked for. */
  let explainAt = $state<string | undefined>();
  let progress = $state.raw<FindProgress | undefined>();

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
  /** Each length as it was last known: found, or typed where none was. */
  const lengthsOf = (doc: Sheet): Record<string, number> =>
    Object.fromEntries(doc.params.filter(finds).map((p) => [p.name, p.found?.value ?? p.value]));
  const doc = $derived.by((): Sheet => {
    const sheet = o.sheet();
    if (!order.length) return sheet;
    if (done) return withFindResult(sheet, done.result);
    return stored ? sheet : withParams(sheet, lengthsOf(sheet));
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
      progress = undefined;
      untrack(() => o.evaluator.cancel('find'));
      return;
    }
    o.evaluator.request<'find'>(
      { kind: 'find', ...jobOf(q) },
      {
        bench: q.bench,
        primary: q.primary,
        refs: q.refs,
        onProgress: (p) => (progress = p),
      },
      (result) => {
        progress = undefined;
        o.answered('find');
        untrack(() => {
          // An answer for the inputs before a newer edit is not kept.
          if (result.for !== inputs) return;
          last = { result, was: lengthsOf(o.sheet()), explained: false };
          o.store(result);
        });
      },
      (e) => {
        progress = undefined;
        stoppedAt = untrack(() => inputs);
        o.failed('find', e);
      },
    );
  });
  const wanted = $derived(
    state === 'found' &&
      o.explains() &&
      (done ? !done.explained : explainAt !== undefined && explainAt === inputs),
  );
  $effect(() => {
    const q = question;
    if (!q || !wanted) {
      untrack(() => o.evaluator.cancel('findwhy'));
      return;
    }
    o.evaluator.request<'findwhy'>(
      { kind: 'findwhy', ...jobOf(q) },
      { bench: q.bench, primary: q.primary, refs: q.refs },
      (result) => {
        o.answered('findwhy');
        untrack(() => {
          if (result.for === inputs) last = { result, was: done?.was ?? {}, explained: true };
        });
      },
      (e) => {
        // The lengths stand without their reasons.
        untrack(() => {
          if (done) last = { ...done, explained: true };
          explainAt = undefined;
        });
        o.failed('findwhy', e);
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
    get order() {
      return order;
    },
    get progress() {
      return progress;
    },
    of: (name) => done?.result.lengths.find((l) => l.name === name),
    before: (name) => (done ? done.was[name] : lengthsOf(o.sheet())[name]),
    get explained() {
      return !!done?.explained;
    },
    stop: () => (stoppedAt = inputs),
    again: () => (stoppedAt = undefined),
    explain: () => (explainAt = inputs),
  };
}
