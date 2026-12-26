<script lang="ts">
  // A missed check as values: its name, its value and its limit, then its margin. An advisory one
  // has the word in place of the margin.
  import {
    checkLabelOf,
    checkMarginText,
    checkSideText,
    PATH_SEP,
    VERDICT_WORDS,
    type MissedCheck,
  } from '@gmid/mostab-core';
  import CheckName from './CheckName.svelte';
  import type { CheckMarks } from './errorHost.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import type { ItemLinks } from './ItemLine.svelte';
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
  const label = $derived(checkLabelOf(shownSheet, id));
  const isWithoutLoad = $derived(miss.fails?.needsLoadAt !== undefined);
</script>

<CheckName {id} text={isWithoutLoad ? miss.ref.path.join(PATH_SEP) : label} {words} {links} />
{#if isWithoutLoad}carries no current{:else if miss.fails}{words.limitedText(
    id,
    miss.fails.lhs,
    miss.at,
  )}<ErrorMark
    mark={marks.lhs}
    about={label}
  />{` / ${checkSideText(shownSheet, id, miss.fails.rhs)}`}<ErrorMark
    mark={marks.rhs}
    about="the limit of {label}"
  />{#if miss.critical}{` ${marks.within?.margin ?? checkMarginText(miss.fails)}`}{/if}{:else}{VERDICT_WORDS[
    'not-calculated'
  ]}{/if}{#if at}{` at ${at}`}{/if}{#if !miss.critical}, advisory{/if}
