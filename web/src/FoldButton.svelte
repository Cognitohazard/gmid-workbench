<script lang="ts">
  // The button that opens and closes a row of switches that folds.
  import type { Snippet } from 'svelte';
  import type { Fold } from './foldrow.svelte';

  /** `children` names one value of the row, for example `length`. */
  let { fold, children }: { fold: Fold; children: Snippet } = $props();
</script>

{#if fold.folds}
  <button type="button" data-fold aria-expanded={fold.open} onclick={fold.flip}
    >{#if fold.open}close{:else}+ {@render children()}{/if}</button
  >
{/if}

<style>
  button {
    height: 1.3rem;
    padding: 0 0.3rem;
    font: inherit;
    font-family: var(--sans);
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  button:hover {
    text-decoration: underline;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
