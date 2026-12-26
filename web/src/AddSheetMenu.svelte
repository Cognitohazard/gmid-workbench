<script lang="ts">
  // The menu under `+ sheet`: a new sheet from a netlist, an empty one, the sheets that the designer
  // imported, and the examples. `all …` puts the whole library in the place of the few examples.
  import { tick } from 'svelte';
  import { disabledWhy } from './disabled';
  import { FIRST_EXAMPLES, SHEET_MENU, type SheetGroup } from './library';
  import type { LoadedSheet } from './opensheet';
  import { myLibrary } from './sheetlib.svelte';

  let {
    title,
    onNetlist,
    onEmpty,
    onSheet,
    onStored,
  }: {
    title: string;
    onNetlist: () => void;
    onEmpty: () => void;
    onSheet: (sheet: LoadedSheet) => void;
    /** Opens the list of the stored data, which says why a sheet can't be read. */
    onStored: () => void;
  } = $props();

  const id = $props.id();
  let isOpen = $state(false);
  let isWhole = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  const count = SHEET_MENU.reduce((n, g) => n + g.sheets.length, 0);
  const mine = $derived(myLibrary());
  const groups = $derived<readonly SheetGroup[]>([
    ...(mine ? [mine] : []),
    ...(isWhole ? SHEET_MENU : [FIRST_EXAMPLES]),
  ]);

  const entries = (within = ''): HTMLElement[] => [
    ...(menu?.querySelectorAll<HTMLElement>(`${within} [role="menuitem"]`) ?? []),
  ];
  async function focus(within = ''): Promise<void> {
    await tick();
    entries(within)[0]?.focus();
  }
  function open(within = ''): void {
    isOpen = true;
    isWhole = false;
    void focus(within);
  }
  /** Opens the menu at its examples. */
  export const openExamples = (): void => open('[data-group="Examples"]');

  /** Puts the focus on the button of the menu. */
  export const focusButton = (): void => trigger?.focus();

  function close(): void {
    isOpen = false;
    focusButton();
  }
  function take(act: () => void): void {
    close();
    act();
  }
  function showAll(): void {
    isWhole = true;
    void focus(`[data-group="${SHEET_MENU[0].label}"]`);
  }

  function onKey(e: KeyboardEvent): void {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to: Partial<Record<string, number>> = {
      ArrowDown: at + 1,
      ArrowUp: at < 0 ? -1 : at - 1,
      Home: 0,
      End: -1,
    };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    all.at(next % all.length)?.focus();
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (isOpen && !root?.contains(e.target as Node)) isOpen = false;
  }}
/>

{#snippet entry(text: string, act: () => void, key?: string)}
  <button type="button" class="entry" role="menuitem" tabindex="-1" onclick={act} data-new={key}
    >{text}</button
  >
{/snippet}

<!-- The menu closes when the focus leaves it, as with the Tab key. -->
<div
  class="add"
  bind:this={root}
  onkeydown={onKey}
  role="presentation"
  onfocusout={(e) => {
    if (e.relatedTarget && !root?.contains(e.relatedTarget as Node)) isOpen = false;
  }}
>
  <button
    type="button"
    class="btn"
    {title}
    aria-haspopup="menu"
    aria-expanded={isOpen}
    aria-controls={isOpen ? id : undefined}
    bind:this={trigger}
    onclick={() => (isOpen ? close() : open())}>+ sheet</button
  >
  {#if isOpen}
    <div class="menu" {id} role="menu" aria-label="New sheet" bind:this={menu} data-add-sheet>
      <div class="group">
        {@render entry('From a netlist…', () => take(onNetlist), 'netlist')}
        {@render entry('Empty', () => take(onEmpty), 'empty')}
      </div>
      {#each groups as { label, sheets } (label)}
        <div class="group" role="group" aria-label={label} data-group={label}>
          <div class="heading" aria-hidden="true">{label}</div>
          {#each sheets as { title, open }, i (i)}
            {#if open}
              {@render entry(title, () => take(() => onSheet(open())))}
            {:else}
              <button
                type="button"
                class="entry"
                role="menuitem"
                tabindex="-1"
                use:disabledWhy={"This sheet can't be read."}
                data-unread>{title}</button
              >
              {@render entry('Stored data', () => take(onStored), 'stored')}
            {/if}
          {/each}
          {#if !isWhole && label === FIRST_EXAMPLES.label}
            <button
              type="button"
              class="entry all"
              role="menuitem"
              tabindex="-1"
              onclick={showAll}
              data-new="all">all {count}</button
            >
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .add {
    position: relative;
  }
  .menu {
    position: absolute;
    top: calc(100% + var(--s-0));
    right: 0;
    z-index: 20;
    box-sizing: border-box;
    width: max-content;
    min-width: 15rem;
    max-width: calc(100vw - 1.5rem);
    max-height: min(32rem, calc(100dvh - 9rem));
    overflow-y: auto;
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    background: var(--bg);
    box-shadow: 0 4px 14px var(--shadow);
    font: var(--t-row);
  }
  .group {
    padding: var(--s-1) 0;
  }
  .group + .group {
    border-top: 1px solid var(--rule);
  }
  .heading {
    padding: var(--s-0) var(--s-3);
    color: var(--muted);
  }
  .entry {
    display: block;
    width: 100%;
    padding: var(--s-1) var(--s-3);
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .entry:hover {
    background: var(--tint);
  }
  .entry:focus-visible {
    outline: none;
    background: var(--accent-tint);
  }
  .all {
    color: var(--accent);
  }
</style>
