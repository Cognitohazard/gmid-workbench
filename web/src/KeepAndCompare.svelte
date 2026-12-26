<script lang="ts">
  // The two buttons that store the present design and that compare it with another one. The comparison
  // stands under the bar over the rows, and stays there while the designer changes a row beside it. Its
  // list also opens the comparison with a netlist.
  import { tick, type ComponentProps } from 'svelte';
  import type { sheetFile } from '@gmid/mostab-core';
  import Compare from './Compare.svelte';
  import NetlistDialog from './NetlistDialog.svelte';
  import type { NetlistCompare } from './netlistcompare.svelte';
  import { keptAs, withKept, type KeptDesign } from './dashboard';

  let {
    onKept,
    netlist,
    isCircuit,
    onUse,
    ...comparison
  }: Omit<ComponentProps<typeof Compare>, 'onDelete' | 'onUse' | 'onNetlist'> & {
    onKept: (kept: readonly KeptDesign[]) => void;
    onUse: (pair: sheetFile.Pair) => void;
    netlist: NetlistCompare;
    /** Whether the sheet has a circuit to compare with a netlist. */
    isCircuit: boolean;
  } = $props();

  const { counted, kept } = $derived(comparison);
  const isKept = $derived(keptAs(kept, counted.pair) !== undefined);
  let isOpen = $state(false);
  let opener = $state<HTMLElement>();

  $effect(() => {
    if (netlist.stale) netlist.close();
  });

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
    onKept(withKept(kept, $state.snapshot(counted.pair) as sheetFile.Pair, Date.now()))}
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
      onUse={(pair) => {
        onUse(pair);
        void withCursor();
      }}
      onDelete={(design) => {
        onKept(kept.filter((k) => k.at !== design.at));
        void withCursor();
      }}
      onNetlist={isCircuit
        ? () => {
            isOpen = false;
            netlist.show(opener);
          }
        : undefined}
    />
  </div>
{/if}
{#if netlist.isShown}
  <NetlistDialog compare={netlist} onclose={() => netlist.hide()} />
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
