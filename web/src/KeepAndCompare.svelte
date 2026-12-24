<script lang="ts">
  // The two buttons that store the present design and that compare it with another one. The comparison
  // stands under the bar over the rows, and stays there while the designer changes a row beside it.
  import { tick, type ComponentProps } from 'svelte';
  import type { sheetFile } from '@gmid/mostab-core';
  import Compare from './Compare.svelte';
  import { keptAs, withKept, type KeptDesign } from './dashboard';

  let {
    onKept,
    onNetlist,
    onUse,
    ...comparison
  }: Omit<ComponentProps<typeof Compare>, 'onDelete' | 'onUse' | 'onNetlist'> & {
    onKept: (kept: readonly KeptDesign[]) => void;
    onUse: (file: sheetFile.FileSheet) => void;
    /** Opens the comparison with a netlist, and gives the cursor back to `opener` when it closes. */
    onNetlist?: (opener: HTMLElement | undefined) => void;
  } = $props();

  const { counted, kept } = $derived(comparison);
  const isKept = $derived(keptAs(kept, counted.file) !== undefined);
  let isOpen = $state(false);
  let opener = $state<HTMLElement>();

  async function close(): Promise<void> {
    isOpen = false;
    await tick();
    opener?.focus();
  }
  /** Gives the cursor to the button where the one that had it has gone from the panel. */
  async function withCursor(): Promise<void> {
    await tick();
    if (document.activeElement === document.body) opener?.focus();
  }
  function onKeydown(e: KeyboardEvent): void {
    // Escape in an open list of the panel closes the list only.
    if (!isOpen || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    void close();
  }
</script>

<button
  type="button"
  class="btn"
  aria-disabled={isKept}
  title={isKept
    ? 'This design is kept. Change the sheet to keep another one.'
    : 'Store this design, to compare a later one with it'}
  onclick={() =>
    onKept(withKept(kept, $state.snapshot(counted.file) as sheetFile.FileSheet, Date.now()))}
  onkeydown={onKeydown}
  data-keep>{isKept ? 'Kept' : 'Keep'}</button
>
<button
  type="button"
  class="btn"
  aria-expanded={isOpen}
  title="Show this design beside another one"
  bind:this={opener}
  onclick={() => (isOpen = !isOpen)}
  onkeydown={onKeydown}
  data-compare>Compare</button
>
{#if isOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="under" onkeydown={onKeydown}>
    <Compare
      {...comparison}
      onUse={(file) => {
        onUse(file);
        void withCursor();
      }}
      onDelete={(design) => {
        onKept(kept.filter((k) => k.at !== design.at));
        void withCursor();
      }}
      onNetlist={onNetlist &&
        (() => {
          isOpen = false;
          onNetlist(opener);
        })}
    />
  </div>
{/if}

<style>
  .btn[aria-expanded='true'] {
    color: var(--accent);
    background: var(--accent-tint);
    border-color: var(--accent);
  }
  .under {
    position: absolute;
    top: calc(100% + var(--s-1));
    right: 0;
    /* Over the rows, and under a list that opens in one of them. */
    z-index: 10;
    width: min(33.75rem, 100%);
  }
</style>
