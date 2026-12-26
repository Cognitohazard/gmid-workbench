<script lang="ts">
  // The menu under `Load tables`: a folder or files. A browser that can't keep a folder has only files, and its
  // own button for folders would ask if the designer wants to upload them.
  import Menu from './Menu.svelte';
  import { canRemember, chooseFiles, chooseFolder, chosenFiles, type FoundFile } from './places';

  let {
    onFiles,
    isMain = false,
    ...rest
  }: {
    onFiles: (files: Promise<FoundFile[]>) => void;
    /** The button is the one action of the page. */
    isMain?: boolean;
    [data: `data-${string}`]: unknown;
  } = $props();

  let menu = $state<Menu>();
  let input = $state<HTMLInputElement>();
  const hasFolders = canRemember();
  /** A string keeps its space at the edge of an element. */
  const TABLES = ' tables';

  export const open = (): void => menu?.open();
  /** Asks for a folder. */
  export const folder = (): void => onFiles(chooseFolder());
  /** Asks for files. */
  export const files = (): void => (hasFolders ? onFiles(chooseFiles()) : input?.click());

  function take(act: () => void): void {
    menu?.close();
    act();
  }
</script>

{#snippet entry(text: string, act: () => void)}
  <button
    type="button"
    class="entry"
    role="menuitem"
    tabindex="-1"
    onclick={() => take(act)}
    data-load-from={text.toLowerCase()}>{text}</button
  >
{/snippet}

<Menu
  bind:this={menu}
  name="Load tables"
  class={isMain ? 'btn primary' : 'btn'}
  aria-label="Load tables"
  title="load device tables: .gmid files of this app or mostab .csv files, one for each corner. Files also takes a design-sheet .json"
  {...rest}
>
  {#snippet button()}<span>Load<span class:wide={!isMain}>{TABLES}</span></span>▾{/snippet}
  <div class="group">
    {#if hasFolders}{@render entry('Folder', folder)}{/if}
    {@render entry('Files', files)}
    <div class="heading">
      {hasFolders ? 'or drop them on the page' : 'or drop a folder on the page'}
    </div>
  </div>
</Menu>
<!-- No `accept`: a browser that goes by the file types of the system, such as WebKit on Linux, then hides every
     .gmid file. A file that the app does not open gets a line that says why. -->
<input
  bind:this={input}
  type="file"
  multiple
  aria-label="device tables or a design-sheet .json"
  tabindex="-1"
  onchange={(e) => onFiles(Promise.resolve(chosenFiles(e.currentTarget.files ?? [])))}
/>

<style>
  input {
    display: none;
  }
  /* The header of a phone has no room for the whole name. */
  @media (max-width: 600px) {
    .wide {
      display: none;
    }
  }
</style>
