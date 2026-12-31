<script lang="ts">
  // Names of fields or rows, each a link to its own. Names of one quantity stand together, and a long list opens.
  import { type Item } from './filefields';
  import { itemLine } from './fileitems';

  let {
    items,
    onGo,
  }: {
    items: readonly Item[];
    /** Brings the field or the row of an item into view. */
    onGo: (to: string) => void;
  } = $props();

  let isOpen = $state(false);
  const line = $derived(itemLine(items, isOpen));
</script>

{#snippet link({ to, nameHtml }: Item)}<button
    type="button"
    class="iref"
    data-to={to}
    onclick={() => onGo(to)}>{@html nameHtml}</button
  >{/snippet}

{#each line.groups as group, k (k)}{k
    ? ' · '
    : ''}{#if group.quantityHtml}{@html `${group.quantityHtml} of `}{/if}{#each group.items as item, i (i)}{i
      ? ', '
      : ''}{@render link(item)}{/each}{/each}{#if line.more}&nbsp;· <button
    type="button"
    class="iref"
    data-more
    onclick={() => (isOpen = true)}>{line.more} more</button
  >{/if}

<style>
  .iref {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .iref:hover {
    text-decoration: underline;
    /* Below the descenders, so an underscore in a name stays visible. */
    text-underline-offset: 0.3em;
  }
</style>
