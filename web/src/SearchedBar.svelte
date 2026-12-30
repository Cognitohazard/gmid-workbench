<script lang="ts">
  // The range that a search went through, under the line of its finding. Grey was calculated and does not fit, and
  // hatched was not calculated. A dashed line past an end stands on the side where the solution would lie.
  import { type SearchBar } from '@gmid/mostab-core';
  import BarTrack from './BarTrack.svelte';
  import type { BarSpan } from './choicerange';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';

  let {
    searched,
    spoken,
    links,
  }: {
    searched: SearchBar;
    /** What the search found, for a reader who does not see the bar. */
    spoken: string;
    links: ItemLinks;
  } = $props();

  const spans = $derived.by((): BarSpan[] => {
    const [lo, hi] = searched.range;
    const at = (v: number): number => (100 * (v - lo)) / (hi - lo);
    const open = searched.open.map(([from, to]) => ({
      kind: 'open' as const,
      from: at(from),
      to: at(to),
    }));
    return [{ kind: 'removed', from: 0, to: 100 }, ...open];
  });
</script>

{#snippet end(k: 0 | 1, side: 'below' | 'above')}
  <span class="end" data-end={side}
    >{searched.beyond === side ? `${side} ` : ''}{searched.ends[k]}</span
  >
{/snippet}

<div class="searched" data-searched-bar>
  <span class="name"><ItemLine line={searched.name} {links} /></span>
  {@render end(0, 'below')}
  {#if searched.beyond === 'below'}<span class="beyond" data-beyond="below"></span>{/if}
  <div class="track"><BarTrack {spoken} {spans} brackets={[]} /></div>
  {#if searched.beyond === 'above'}<span class="beyond" data-beyond="above"></span>{/if}
  {@render end(1, 'above')}
</div>

<style>
  .searched {
    --removed: var(--muted);
    display: flex;
    align-items: center;
    margin-top: var(--s-1);
    font: var(--t-value);
    white-space: nowrap;
  }
  .name {
    margin-right: var(--s-3);
  }
  .end {
    color: var(--muted);
  }
  .end[data-end='below'] {
    margin-right: var(--s-2);
  }
  .end[data-end='above'] {
    margin-left: var(--s-2);
  }
  .track {
    flex: 0 1 18rem;
    min-width: 4rem;
  }
  .beyond {
    flex: none;
    width: 1.5rem;
    border-top: 0.1875rem dashed var(--ink);
  }
</style>
