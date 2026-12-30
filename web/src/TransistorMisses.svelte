<script lang="ts">
  // What stands under the row of a transistor or a block: what keeps a transistor from an operating point, and one
  // that is out of its region, without a load, or narrower than its table allows. One that passes says nothing,
  // except that a switch is off.
  import { MARKS } from './filerows';
  import type { FileValues } from './filevalues';

  let {
    part,
    values,
  }: {
    /** The transistor or the block of the row. */
    part: string;
    values: Pick<FileValues, 'offIn' | 'missesOf'>;
  } = $props();
</script>

{#each values.offIn(part) as says (says)}
  <p class="off" data-switch-off>{says}</p>
{/each}
{#each values.missesOf(part) as miss (miss.what)}
  {@const [look, glyph, words] = MARKS[miss.status]}
  <p class="miss" data-miss={miss.what}>
    {#if miss.says}
      <span class="neg">{miss.says}</span>{@html miss.whereHtml ? ` At ${miss.whereHtml}.` : ''}
    {:else}
      <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
      {miss.what}
      {#if miss.valueHtml}{@html miss.valueHtml}{/if}
      <span class:neg={look === 'fail'} class:near={look === 'near'}>{@html miss.marginHtml}</span
      >{@html miss.whereHtml ? ` at ${miss.whereHtml}` : ''}{#if miss.error}, within its table error
        of {miss.error}{/if}
    {/if}
  </p>
{/each}

<style>
  p {
    flex-basis: 100%;
    grid-column: 1 / -1;
    margin: 0 0 var(--s-1);
  }
  :global(.trow) p {
    grid-column: 2 / -1;
  }
  .off {
    color: var(--muted);
  }
  .neg {
    color: var(--fail);
  }
  .near {
    color: var(--near);
  }
</style>
