<script lang="ts">
  // Two designs in the two columns of one table: what the panel says above their results, the verdict of each,
  // and each requirement at its worst point. A column that is calculated again keeps its earlier numbers in grey.
  import { VERDICT_WORDS } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import DesignRow from './DesignRow.svelte';
  import { reasonText, resultRows, widthRows, type Design } from './designresults';
  import { LOOK } from './verdict';

  let {
    designs,
    heads,
    waits,
    isOneSheet = true,
    hasWidths = false,
    children,
  }: {
    designs: readonly [Design, Design];
    heads: readonly [string, string];
    /** Whether each of the two is being calculated. */
    waits: readonly [boolean, boolean];
    isOneSheet?: boolean;
    /** Whether the table has the width of each transistor, below the results. */
    hasWidths?: boolean;
    /** The rows above the verdict. */
    children?: Snippet;
  } = $props();

  let isOpen = $state(false);
</script>

<div class="table" role="table" aria-label="{heads[0]} and {heads[1]}">
  <div class="row heads" role="row">
    <span role="columnheader"></span>
    <span role="columnheader">{heads[0]}</span>
    <span role="columnheader">{heads[1]}</span>
    <span role="columnheader">difference</span>
  </div>
  {@render children?.()}
  <div class="row" role="row" data-verdicts>
    <span role="rowheader">Verdict</span>
    {#each designs as { verdict }, i (i)}
      <span class="cell" role="cell">
        {#if waits[i] || verdict === 'calculating'}<span class="none" role="status"
            >calculating</span
          >
        {:else if verdict === 'not-calculated'}<span class="none">{VERDICT_WORDS[verdict]}</span>
        {:else}<strong class={LOOK[verdict].cls} data-word>{VERDICT_WORDS[verdict]}</strong>{/if}
      </span>
    {/each}
    <span role="cell"></span>
  </div>
  {#each designs as design, i (i)}
    {@const reason = waits[i] ? undefined : reasonText(design, heads[i])}
    {#if reason}<p class="why" data-why>{reason}</p>{/if}
  {/each}
  <div class="title" role="row">
    <span role="columnheader">results, each at its worst point</span>
  </div>
  {#each resultRows(...designs, isOneSheet) as row, i (i)}<DesignRow {row} {waits} />{/each}
  {#if hasWidths}
    <details class="widths" bind:open={isOpen} data-widths>
      <summary>widths</summary>
      {#if isOpen}{#each widthRows(...designs) as row (row.nameHtml)}<DesignRow
            {row}
            {waits}
          />{/each}{/if}
    </details>
  {/if}
</div>

<style>
  .table {
    /* The columns of every row in the table: the name, the two designs and the difference. */
    --two-columns: minmax(0, 1fr) 7.25rem 7.25rem 4.5rem;
    --two-gap: var(--s-2);
  }
  .none,
  .title,
  .why,
  .heads {
    color: var(--muted);
  }
  .why {
    margin: 0 0 var(--s-1);
    font: var(--t-note);
    overflow-wrap: anywhere;
  }
  .row {
    display: grid;
    grid-template-columns: var(--two-columns);
    column-gap: var(--two-gap);
    align-items: center;
    min-height: 1.75rem;
    padding: var(--s-0) 0;
    border-top: 1px solid var(--rule);
  }
  .heads {
    align-items: end;
    margin-top: var(--s-1);
    font: var(--t-note);
    text-align: right;
    border-top: 0;
    border-bottom: 1px solid var(--rule);
  }
  .heads span {
    overflow-wrap: anywhere;
  }
  .title {
    padding-top: var(--s-2);
    font: var(--t-note);
    border-top: 1px solid var(--rule);
  }
  .title + :global(.row) {
    border-top: 0;
  }
  .cell {
    text-align: right;
  }
  .v-ok {
    color: var(--ok);
  }
  .v-fail,
  .v-proved {
    color: var(--fail);
  }
  .v-open {
    color: var(--und);
  }
  strong {
    padding: 0;
    font-weight: 650;
    background: none;
    border: 0;
  }
  strong::first-letter {
    text-transform: capitalize;
  }
  .widths {
    padding: var(--s-1) 0;
    border-top: 1px solid var(--rule);
  }
  .widths > summary {
    color: var(--muted);
    cursor: pointer;
  }

  /* On a phone the columns are closer. */
  @container (width < 26rem) {
    .table {
      --two-columns: minmax(0, 1fr) 6.125rem 6.125rem 4rem;
      --two-gap: var(--s-1);
    }
  }
</style>
