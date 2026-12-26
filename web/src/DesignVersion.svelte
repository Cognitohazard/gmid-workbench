<script lang="ts">
  // The mark of the open design where the sheet has changed for another design since. A click on it shows what
  // differs between the two versions of the sheet. The designer then takes the newer one or keeps the own one.
  import { tick, type ComponentProps } from 'svelte';
  import type { sheetFile } from '@gmid/mostab-core';
  import { newestVersion, openDesign, openMark, shownTitle, type DesignList } from './designs';
  import { movedTo } from './newerversion';
  import VersionPanel from './VersionPanel.svelte';

  type Present = Pick<
    ComponentProps<typeof VersionPanel>,
    'counted' | 'rows' | 'runs' | 'isCalculating' | 'bench' | 'onGo'
  >;
  let {
    designs,
    onUpdate,
    onKeep,
    ...present
  }: Present & {
    designs: DesignList;
    /** Puts the open design on the newer version. */
    onUpdate: (pair: sheetFile.Pair) => void;
    /** Declines the newer version for the open design. */
    onKeep: () => void;
  } = $props();

  const mark = $derived(openMark(designs));
  const title = $derived(shownTitle(openDesign(designs).design.title));
  const moved = $derived(movedTo(present.counted.pair, newestVersion(designs).sheet));

  /** The most designs that the head of the newer version names. */
  const MOST_NAMES = 2;
  const usedBy = $derived.by((): string => {
    const { version } = newestVersion(designs);
    const names = designs.list
      .filter((d) => d.version === version)
      .map(({ design }) => shownTitle(design.title));
    const more = names.length - MOST_NAMES;
    return `${names.slice(0, MOST_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  });

  let isOpen = $state(false);
  let opener = $state<HTMLElement>();
  async function close(): Promise<void> {
    isOpen = false;
    await tick();
    opener?.focus();
  }
  function onkeydown(e: KeyboardEvent): void {
    if (!isOpen || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    void close();
  }
</script>

{#if mark}
  <button
    type="button"
    class="mark"
    class:own={mark === 'own version'}
    aria-expanded={isOpen}
    title="Show what differs between the two versions of the sheet"
    bind:this={opener}
    onclick={() => (isOpen = !isOpen)}
    {onkeydown}
    data-version-mark>{mark}</button
  >
  {#if isOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="under" {onkeydown}>
      <VersionPanel
        {...present}
        onGo={(field) => {
          // The panel can lie over the row of the field.
          isOpen = false;
          present.onGo(field);
        }}
        name={title}
        heads={['this design', 'newer version']}
        notes={['', usedBy]}
        {moved}
        version="the newer version"
        taker={mark === 'newer version' ? 'Update' : 'The newer version'}
        subject={title}
      >
        {#if mark === 'newer version'}
          <button type="button" class="btn" onclick={() => onUpdate(moved.pair)}>Update</button>
          <button
            type="button"
            class="btn"
            onclick={() => {
              onKeep();
              void close();
            }}>Keep own version</button
          >
        {:else}
          <button type="button" class="btn" onclick={() => onUpdate(moved.pair)}
            >Use the newer version</button
          >
        {/if}
      </VersionPanel>
    </div>
  {/if}
{/if}

<style>
  .mark {
    height: var(--h-chip);
    padding: 0 var(--s-2);
    font: var(--t-row);
    color: var(--accent);
    background: var(--accent-tint);
    border: 0;
    border-radius: var(--r-chip);
    cursor: pointer;
  }
  .mark.own {
    color: var(--muted);
    background: none;
    border: 1px solid var(--rule);
  }
  .mark:hover {
    text-decoration: underline;
  }
  .under {
    position: absolute;
    top: calc(100% + var(--s-1));
    left: 0;
    z-index: 10;
    width: min(40rem, 100%);
  }
</style>
