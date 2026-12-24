<script lang="ts" module>
  import type { DifferenceRow } from './differences';

  /** Rows that stand under one heading. */
  export interface DifferenceGroup {
    readonly title: string;
    readonly rows: readonly DifferenceRow[];
  }
</script>

<script lang="ts">
  // What differs between two sheets, in groups. The table around it gives the columns in
  // `--two-columns` and the space between them in `--two-gap`, so its own rows line up with these. An
  // expression that is too wide for its column gives both forms the full width, one below the other,
  // each with the head of its column.
  import Equation from './Equation.svelte';
  import { inWords } from './filerows';
  import type { Form } from './differences';

  let {
    groups,
    heads,
  }: {
    groups: readonly DifferenceGroup[];
    /** The heads of the two columns. */
    heads: readonly [string, string];
  } = $props();
</script>

{#snippet form(given: Form | undefined, head: string)}
  <span class="form" role="cell">
    <span class="head">{head}</span>
    {#if !given}<span class="none">–</span>
    {:else if 'expr' in given}<Equation expr={given.expr} />
    {:else}<span class="text">{@html given.html}</span>{/if}
  </span>
{/snippet}

{#snippet list(rows: readonly DifferenceRow[])}
  {#each rows as row, i (i)}
    {#if row.inside}
      <div class="row whole" role="row" data-difference={row.kind}>
        <span class="name" role="rowheader">{@html row.nameHtml}</span>
      </div>
      <div class="inside" role="rowgroup">{@render list(row.inside)}</div>
    {:else}
      <div class="row" role="row" data-difference={row.kind}>
        <span class="name" role="rowheader">{@html inWords({ ...row, to: '' })}</span>
        {@render form(row.one, heads[0])}
        {@render form(row.other, heads[1])}
        <span class="difference" role="cell">{row.difference ?? ''}</span>
      </div>
    {/if}
  {/each}
{/snippet}

{#each groups.filter((group) => group.rows.length) as { title, rows } (title)}
  <div class="group" role="rowgroup" data-differences={title}>
    <div class="title" role="row"><span role="columnheader">{title}</span></div>
    {@render list(rows)}
  </div>
{/each}

<style>
  .title {
    padding-top: var(--s-2);
    font: var(--t-note);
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
  .title + .row {
    border-top: 0;
  }
  .whole {
    grid-template-columns: 1fr;
  }
  .inside {
    padding-left: var(--s-3);
    border-left: 1px solid var(--rule);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .form {
    display: flex;
    justify-content: flex-end;
    min-width: 0;
    text-align: right;
  }
  .text {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    overflow-wrap: anywhere;
  }
  .none,
  .difference {
    color: var(--muted);
  }
  .difference {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    text-align: right;
    white-space: nowrap;
  }
  .head {
    display: none;
    font: var(--t-note);
    color: var(--muted);
  }

  .row:has(:global(.long)) {
    grid-template-columns: minmax(0, 1fr);
    padding-bottom: var(--s-1);
  }
  .row:has(:global(.long)) .form {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    column-gap: var(--s-2);
    align-items: center;
    justify-content: start;
    text-align: left;
  }
  .row:has(:global(.long)) .head {
    display: block;
  }
  .row:has(:global(.long)) .difference {
    display: none;
  }
  @container (width < 26rem) {
    .row:has(:global(.long)) .form {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
