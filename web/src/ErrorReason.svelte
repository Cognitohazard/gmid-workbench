<script lang="ts">
  // The reason of an open table-error mark: how large the error is, where most of it comes from, what
  // to add to the table, and what the estimate is. Its look is .terrwhy (app.css).
  import type { ErrorMark } from './errorHost.svelte';
  import { ESTIMATE_LINE } from './errortext';
  let { mark }: { mark: ErrorMark | undefined } = $props();
</script>

{#if mark?.open}
  <div class="terrwhy" data-table-error-reason>
    <!-- Every part of a line is escaped or fixed markup (errortext.ts). -->
    {#each mark.lines() as l, k (k)}<p>{@html l}</p>{/each}
    <p class="q">{ESTIMATE_LINE}</p>
  </div>
{/if}
