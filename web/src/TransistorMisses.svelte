<script lang="ts" module>
  import type { Snippet } from 'svelte';

  /** The findings that the verdict rests on and that are about one transistor. `values` shows the one with the number
   *  `k`. */
  export interface TransistorFindings {
    readonly rows: readonly { readonly device: string; readonly k: number }[];
    readonly values: Snippet<[k: number, isOwn: boolean]>;
  }
</script>

<script lang="ts">
  // What stands under the row of a transistor or a block: what keeps a transistor from an operating point, and one
  // that is out of its region, without a load, or narrower than its table allows. One that passes says nothing,
  // except that a switch is off.
  import { PATH_SEP } from '@gmid/mostab-core';
  import { MARKS } from './filerows';
  import type { FileValues } from './filevalues';

  let {
    part,
    values,
    findings,
  }: {
    /** The transistor or the block of the row. */
    part: string;
    values: Pick<FileValues, 'offIn' | 'missesOf'>;
    /** Each has its mark at the row of its transistor, or of the block around it, which then names the transistor. */
    findings?: TransistorFindings;
  } = $props();

  const own = $derived(
    findings?.rows.filter(({ device }) => device === part || device.startsWith(part + PATH_SEP)) ??
      [],
  );
</script>

{#each own as { device, k } (k)}
  <p class="miss" data-finding-row={device}>
    {@render findings?.values(k, device === part)}
  </p>
{/each}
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
