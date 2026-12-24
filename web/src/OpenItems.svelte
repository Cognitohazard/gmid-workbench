<script lang="ts">
  // The part of the line under the title that names what is left to set or to correct. Each name leads
  // to its field.
  import { itemLine, type Item } from './filerows';

  let {
    items,
    kind,
    onGo,
  }: {
    items: readonly Item[];
    kind: 'left to set' | 'to correct';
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

<span
  data-to-correct={kind === 'to correct' ? '' : undefined}
  data-left-to-set={kind === 'left to set' ? '' : undefined}
  >{` · ${items.length} ${kind}: `}{#each line.groups as group, k (k)}{k
      ? ' · '
      : ''}{#if group.quantityHtml}{@html `${group.quantityHtml} of `}{/if}{#each group.items as item, i (item.to)}{i
        ? ', '
        : ''}{@render link(item)}{/each}{/each}{#if line.more}&nbsp;· <button
      type="button"
      class="iref"
      data-more
      onclick={() => (isOpen = true)}>{line.more} more</button
    >{/if}</span
>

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
