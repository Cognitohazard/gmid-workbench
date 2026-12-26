<script lang="ts">
  // The menu under `+ sheet`: a new sheet from a netlist, an empty one, the sheets that the designer
  // imported, and the examples. `all …` puts the whole library in the place of the few examples.
  import { disabledWhy } from './disabled';
  import Menu from './Menu.svelte';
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

  let menu = $state<Menu>();
  let isWhole = $state(false);

  const count = SHEET_MENU.reduce((n, g) => n + g.sheets.length, 0);
  const mine = $derived(myLibrary());
  const groups = $derived<readonly SheetGroup[]>([
    ...(mine ? [mine] : []),
    ...(isWhole ? SHEET_MENU : [FIRST_EXAMPLES]),
  ]);

  /** Opens the menu at its examples. */
  export const openExamples = (): void => menu?.open('[data-group="Examples"]');

  /** Puts the focus on the button of the menu. */
  export const focusButton = (): void => menu?.focusButton();

  function take(act: () => void): void {
    menu?.close();
    act();
  }
  function showAll(): void {
    isWhole = true;
    void menu?.focus(`[data-group="${SHEET_MENU[0].label}"]`);
  }
</script>

{#snippet entry(text: string, act: () => void, key?: string)}
  <button type="button" class="entry" role="menuitem" tabindex="-1" onclick={act} data-new={key}
    >{text}</button
  >
{/snippet}

<Menu bind:this={menu} label="+ sheet" name="New sheet" {title} onOpen={() => (isWhole = false)}>
  <div class="whole" data-add-sheet>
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
</Menu>

<style>
  .whole {
    min-width: 15rem;
  }
  .all {
    color: var(--accent);
  }
</style>
