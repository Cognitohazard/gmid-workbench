// The input range of the result on a sheet panel, calculated in the background after the result is on
// the screen, in the worker of the table errors (errorHost.svelte.ts). While it is calculated for a
// changed sheet, the last one stays, marked as out of date.
//
// Call once during component init (it registers $effect).

import {
  conditionKeyId,
  sameCondition,
  type ConditionKey,
  type InputRange,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { ErrorHostOpts, ErrorQuestion } from './errorHost.svelte';
import { rangeRow, worstLine, worstRange, type RangeAt, type RangeRow } from './inputrangerow';

export interface InputRangeHostOpts extends Pick<
  ErrorHostOpts,
  'evaluator' | 'question' | 'first' | 'paused'
> {
  /** Whether the sheet has an input common-mode voltage. Nothing runs where it has none. */
  has: () => boolean;
  /** Which sheet the panel holds: an edit keeps it, and the choice of another sheet changes it. */
  sheet: () => unknown;
  /** The conditions with a result on the screen. */
  keys: () => readonly ConditionKey[];
  /** A condition as the panel names it, with the params that the operating range sets there. */
  where: (key: ConditionKey, set: InputRange['set']) => string;
}

export interface InputRangeHost {
  /** The row at the condition on the screen. Undefined until it is known for this sheet. */
  readonly row: RangeRow | undefined;
  /** The mark of the row, over every condition. Undefined while one of them is not known. */
  readonly mark: 'pass' | 'fail' | undefined;
  /** The second line of the row, over several conditions. */
  readonly worst: readonly { readonly text: string; readonly fails: boolean }[];
  /** Whether the row is of the sheet before its last change. */
  readonly outdated: boolean;
  /** How many conditions are known, and how many there are. */
  readonly progress: { readonly ready: number; readonly of: number };
  /** Why the calculation stopped, where it did. */
  readonly failed: string | undefined;
}

interface Answer {
  readonly to: ErrorQuestion;
  readonly sheet: unknown;
  readonly ranges: readonly InputRange[];
}

export function inputRangeHost(o: InputRangeHostOpts): InputRangeHost {
  /** The last answer at each condition. */
  let answers = $state.raw<Readonly<Record<string, Answer>>>({});
  let failure = $state.raw<{ to: ErrorQuestion; text: string }>();
  const question = $derived(o.has() ? o.question() : undefined);
  const failed = $derived(question && failure?.to === question ? failure.text : undefined);

  const at = (key: ConditionKey): Answer | undefined => {
    const a = answers[conditionKeyId(key)];
    return a?.sheet === o.sheet() ? a : undefined;
  };
  const isNow = (key: ConditionKey): boolean => !!question && at(key)?.to === question;
  const left = $derived(o.keys().filter((k) => !isNow(k)));
  const outdated = $derived.by(() => {
    const first = o.first();
    return !!first && !isNow(first);
  });
  /** Every range known, once each condition has one of the same sheet and inputs. */
  const all = $derived.by((): readonly RangeAt[] => {
    if (left.length && !outdated) return [];
    return o.keys().flatMap((key) => (at(key)?.ranges ?? []).map((range) => ({ key, range })));
  });
  const row = $derived.by(() => {
    const key = o.first();
    const shown = key && worstRange((at(key)?.ranges ?? []).map((range) => ({ key, range })));
    return shown && rangeRow(shown.range);
  });
  const mark = $derived.by(() => {
    const states = all.map(({ range }) => range.status);
    if (outdated || !states.length) return undefined;
    if (states.includes('fail')) return 'fail';
    return states.every((s) => s === 'pass') ? 'pass' : undefined;
  });
  const worst = $derived(worstLine(all, ({ key, range }) => o.where(key, range.set)));

  // A new question: the job of the one before ends here.
  $effect(() => {
    void question;
    untrack(() => o.evaluator.cancel('inputrange'));
  });

  /** One condition after the other, the one on the screen first. Each answer runs this again. */
  $effect(() => {
    const to = question;
    if (!to || failed !== undefined || o.paused()) return;
    const first = o.first();
    const key = left.find((k) => first && sameCondition(k, first)) ?? left[0];
    if (!key) return void o.evaluator.release();
    const { bench, primary, refs, job, runs } = to;
    const base = job.base ?? job.keys[0];
    const sheet = o.sheet();
    o.evaluator.request(
      { kind: 'inputrange', doc: job.doc, at: key, base, settings: job.settings },
      { bench, primary, refs, runs },
      (ranges) => (answers = { ...answers, [conditionKeyId(key)]: { to, sheet, ranges } }),
      (text) => (failure = { to, text }),
    );
  });

  return {
    get row() {
      return row;
    },
    get mark() {
      return mark;
    },
    get worst() {
      return worst;
    },
    get outdated() {
      return outdated;
    },
    get progress() {
      const of = o.keys().length;
      return { ready: of - left.length, of };
    },
    get failed() {
      return failed;
    },
  };
}
