<script lang="ts">
  // A missed check as values: its name, its value and its limit, then its margin. An advisory one
  // has the word in place of the margin. A typed value that another operating point misses has no margin,
  // because it can be off to both sides.
  import {
    besideText,
    checkLabelOf,
    checkMarginText,
    checkSideText,
    isTypedMiss,
    lineText,
    PATH_SEP,
    typedName,
    typedTexts,
    nearPointText,
    VERDICT_WORDS,
    type Line,
    type MissedCheck,
  } from '@gmid/mostab-core';
  import CheckName from './CheckName.svelte';
  import type { CheckMarks } from './errorHost.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import { keyOf, type ResultWords } from './resultWords.svelte';

  let {
    miss,
    marks,
    at,
    words,
    links,
  }: {
    miss: MissedCheck;
    marks: CheckMarks;
    /** Where it was read, where that is said. */
    at?: string;
    words: ResultWords;
    links: ItemLinks;
  } = $props();

  const { shownSheet } = $derived(words);
  const id = $derived(keyOf(miss.ref));
  /** The two sides of a typed value that another operating point misses. */
  const typed = $derived(miss.fails && isTypedMiss(miss.ref) && typedTexts(miss.fails));
  const label = $derived(typed ? lineText(typedName(miss.ref)) : checkLabelOf(shownSheet, id));
  const isWithoutLoad = $derived(miss.fails?.needsLoadAt !== undefined);
  /** The operating point that has the miss, where that is not the one that the sheet shows. */
  const otherPoint = $derived<Line>(
    miss.otherPoint ? [{ kind: 'text', text: ' ' }, ...nearPointText(miss.otherPoint)] : [],
  );
  /** The value in place of a required one with which the miss was calculated. */
  const beside = $derived(miss.fails?.at && besideText(miss.fails.at));
</script>

<CheckName {id} text={isWithoutLoad ? miss.ref.path.join(PATH_SEP) : label} {words} {links} />
{#if isWithoutLoad}carries no current{:else if miss.fails}{typed
    ? typed.value
    : words.limitedText(id, miss.fails.lhs, miss.at)}<ErrorMark
    mark={marks.lhs}
    about={label}
  />{` / ${typed ? `typed ${typed.typed}` : checkSideText(shownSheet, id, miss.fails.rhs)}`}<ErrorMark
    mark={marks.rhs}
    about="the limit of {label}"
  />{#if miss.critical && !typed}{` ${marks.within?.margin ?? checkMarginText(miss.fails)}`}{/if}{:else}{VERDICT_WORDS[
    'not-calculated'
  ]}{/if}<ItemLine
  line={otherPoint}
  {links}
/>{#if at}{`${otherPoint.length ? ',' : ''} at ${at}`}{/if}{#if beside}{at ? ', ' : ' at '}<ItemLine
    line={beside}
    {links}
  />{/if}{#if !miss.critical}, advisory{/if}
