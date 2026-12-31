<script lang="ts">
  // A finding as values: what has the value, the value and its limit, the difference, and where the value was read.
  // The word `advisory` stands in place of the difference of an advisory requirement.
  import { lineText, placesLine, type Brief } from '@gmid/mostab-core';
  import CheckName from './CheckName.svelte';
  import type { CheckMarks } from './errorHost.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import { CONTROL_HELP } from './help';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import type { ResultWords } from './resultWords.svelte';

  let {
    brief,
    check,
    marks = {},
    isAdvisory = false,
    isProved = false,
    words,
    links,
  }: {
    brief: Brief;
    /** The tree key of the check that is missed. Absent for any other finding. */
    check?: string;
    marks?: CheckMarks;
    isAdvisory?: boolean;
    /** Whether the finding shows that there is no design with these numbers. */
    isProved?: boolean;
    words: ResultWords;
    links: ItemLinks;
  } = $props();

  const name = $derived(lineText(brief.name));
  /** Where the table error is larger, the margin has the digits that keep it the smaller one. */
  const difference = $derived(
    isAdvisory ? undefined : brief.difference && (marks.within?.margin ?? brief.difference),
  );
</script>

{#if check === undefined}<ItemLine line={brief.name} {links} />{:else}<CheckName
    id={check}
    text={name}
    {words}
    {links}
  />{/if}
<span class="numbers"
  >{brief.value}<ErrorMark
    mark={marks.lhs}
    about={name}
  />{#if brief.limit !== undefined}{` / ${brief.limit}`}<ErrorMark
      mark={marks.rhs}
      about="the limit of {name}"
    />{/if}{#if difference}<span class:neg={isProved}>{` ${difference}`}</span
    >{/if}{#if brief.error}<span class="within" title={CONTROL_HELP.withinTableError}
      >{` ±\u00a0${brief.error}`}</span
    >{/if}</span
>{#if brief.limitIs}, {brief.limitIs}{/if}{#if brief.at}&#32;at
  <span class="place"><ItemLine line={placesLine(brief.at)} {links} /></span
  >{/if}{#if brief.with},&#32;with <span class="place"
    ><ItemLine line={brief.with.name} {links} /> {brief.with.value}</span
  >{/if}{#if isAdvisory}, advisory{/if}

<style>
  /* A value stays beside its limit, and a voltage beside its node. */
  .numbers,
  .place {
    white-space: nowrap;
  }
  .neg {
    color: var(--fail);
  }
</style>
