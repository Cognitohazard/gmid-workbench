<script lang="ts">
  // One row of two designs beside each other: its name, the value of each design and how far they are apart.
  import type { ResultCell, ResultRow } from './designresults';
  import { MARKS } from './filerows';

  let {
    row,
    waits,
  }: {
    row: ResultRow;
    /** Whether each of the two designs is being calculated. A difference then waits for both. */
    waits: readonly [boolean, boolean];
  } = $props();
</script>

{#snippet value(cell: ResultCell, isWaiting: boolean)}
  <span
    class="cell"
    role="cell"
    title={!isWaiting && 'at' in cell && cell.at ? `worst at ${cell.at}` : undefined}
  >
    {#if 'missing' in cell}
      <!-- While the design is calculated, its verdict says so. -->
      {#if !isWaiting || cell.missing === 'not asked'}<span class="none">{cell.missing}</span>{/if}
    {:else}
      <span class="said" class:old={isWaiting}>
        {#if cell.status && !isWaiting}
          {@const [look, glyph, words] = MARKS[cell.status]}
          <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
        {/if}
        <span class="number">{@html cell.html}</span>
      </span>
    {/if}
    {#if cell.limitHtml}<span class="limit">{@html cell.limitHtml}</span>{/if}
  </span>
{/snippet}

<div class="row" role="row" data-result>
  <span class="name" role="rowheader"
    >{@html row.nameHtml}
    {#if row.limitHtml}<span class="limit">{@html row.limitHtml}</span>{/if}</span
  >
  {@render value(row.one, waits[0])}
  {#if 'reasonHtml' in row.other}<span class="reason" role="cell">{@html row.other.reasonHtml}</span
    >
  {:else}
    {@render value(row.other, waits[1])}
    <span class="difference" role="cell">{waits[0] || waits[1] ? '' : row.difference}</span>
  {/if}
</div>

<style>
  .none,
  .limit,
  .difference,
  .reason,
  .old {
    color: var(--muted);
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
  .name {
    overflow-wrap: anywhere;
  }
  .cell,
  .reason {
    text-align: right;
  }
  .reason {
    grid-column: span 2;
  }
  .number,
  .difference {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .difference {
    text-align: right;
  }
  .cell .limit {
    display: block;
    font: var(--t-note);
  }
  .said {
    display: inline-flex;
    gap: var(--s-1);
    align-items: baseline;
  }
  .g.ok {
    color: var(--ok);
  }
  .g.near {
    color: var(--near);
  }
  .g.fail {
    color: var(--fail);
  }

  /* On a phone the limit stands under the name. */
  @container (width < 26rem) {
    .name .limit {
      display: block;
      font: var(--t-note);
    }
  }
</style>
