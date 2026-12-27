<script lang="ts">
  // The part of the line under the title that names what stops the numbers: what is left to set or to
  // correct, a choice that is open, a value that no search found, a part that is not supported, or a range
  // that lacks an end. Each name leads to its field or its row.
  import { type Item } from './filefields';
  import { itemLine } from './fileitems';
  import { countText } from './filerows';

  let {
    items,
    kind,
    count = items.length,
    onGo,
  }: {
    items: readonly Item[];
    kind:
      | 'left to set'
      | 'to correct'
      | 'choice open'
      | 'not found'
      | 'not supported'
      | 'without an end';
    /** How many there are, where that is another number than that of the names. */
    count?: number;
    /** Brings the field or the row of an item into view. */
    onGo: (to: string) => void;
  } = $props();

  let isOpen = $state(false);
  const line = $derived(itemLine(items, isOpen));
  const lead = $derived.by((): string => {
    if (kind === 'not found') return 'no value found for';
    if (kind === 'not supported') return `${kind}:`;
    if (kind === 'without an end') return `${count} ${count > 1 ? 'ranges' : 'range'} ${kind}:`;
    return `${countText({ items, kind, count })}:`;
  });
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
  data-choice-open={kind === 'choice open' ? '' : undefined}
  data-not-found={kind === 'not found' ? '' : undefined}
  data-not-supported={kind === 'not supported' ? '' : undefined}
  data-without-end={kind === 'without an end' ? '' : undefined}
  >{` · ${lead} `}{#each line.groups as group, k (k)}{k
      ? ' · '
      : ''}{#if group.quantityHtml}{@html `${group.quantityHtml} of `}{/if}{#each group.items as item, i (i)}{i
        ? ', '
        : ''}{@render link(item)}{/each}{/each}{#if line.more}&nbsp;· <button
      type="button"
      class="iref"
      data-more
      onclick={() => (isOpen = true)}>{line.more} more</button
    >{/if}</span
>

<style>
  [data-without-end] {
    color: var(--accent);
  }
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
