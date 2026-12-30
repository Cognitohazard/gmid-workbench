<script lang="ts">
  // A finding as values: what has the value, the value and its limit, the difference, and where the value was read.
  // The word `advisory` stands in place of the difference of an advisory requirement.
  import { lineText, type Brief } from '@gmid/mostab-core';
  import CheckName from './CheckName.svelte';
  import type { CheckMarks } from './errorHost.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import type { ResultWords } from './resultWords.svelte';

  let {
    brief,
    check,
    marks,
    isAdvisory,
    words,
    links,
  }: {
    brief: Brief;
    /** The tree key of the check that is missed. */
    check: string;
    marks: CheckMarks;
    isAdvisory: boolean;
    words: ResultWords;
    links: ItemLinks;
  } = $props();

  const name = $derived(lineText(brief.name));
  /** Where the table error is larger, the margin has the digits that keep it the smaller one. */
  const difference = $derived(
    isAdvisory ? undefined : brief.difference && (marks.within?.margin ?? brief.difference),
  );
</script>

<CheckName id={check} text={name} {words} {links} />
<span class="numbers"
  >{brief.value}<ErrorMark
    mark={marks.lhs}
    about={name}
  />{#if brief.limit !== undefined}{` / ${brief.limit}`}<ErrorMark
      mark={marks.rhs}
      about="the limit of {name}"
    />{/if}{#if difference}{` ${difference}`}{/if}</span
>{#if brief.at}&#32;at
  <ItemLine line={brief.at} {links} />{/if}{#if isAdvisory}, advisory{/if}

<style>
  /* A value stays beside its limit. */
  .numbers {
    white-space: nowrap;
  }
</style>
