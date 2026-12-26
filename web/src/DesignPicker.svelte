<script lang="ts">
  // The list of the designs of a sheet, beside its title. A click opens a design. The line of the open one
  // turns the button into a field for its title.
  import { tick } from 'svelte';
  import {
    EXAMPLE,
    isOlder,
    openDesign,
    openPair,
    pairOf,
    shownTitle,
    type DesignList,
  } from './designs';
  import { differsHtml } from './differences';
  import { CONTROL_HELP } from './help';
  import { escapeHtml } from './labels';
  import QuantityPicker from './QuantityPicker.svelte';

  let {
    designs,
    onOpen,
    onNew,
    onRename,
  }: {
    designs: DesignList;
    onOpen: (id: string) => void;
    /** Adds a design without numbers. */
    onNew: () => void;
    onRename: (title: string) => void;
  } = $props();

  const NEW = '+';
  const title = $derived(shownTitle(openDesign(designs).design.title));
  let root = $state<HTMLElement>();
  let isNaming = $state(false);

  /** The lines of the open list. Each design is compared with the open one, so this runs when it opens. */
  function options() {
    const present = openPair(designs);
    return [
      ...designs.list.map((listed) => {
        const { id, design } = listed;
        const isOpen = id === designs.open;
        const own = id === EXAMPLE ? undefined : 'rename';
        const label = shownTitle(design.title);
        const differs = [
          differsHtml(pairOf(designs, listed), present),
          ...(isOlder(designs, listed) ? ['older version'] : []),
        ];
        return {
          value: id,
          label,
          nameHtml: escapeHtml(label),
          detailHtml: isOpen ? own : differs.filter(Boolean).join(' · '),
        };
      }),
      { value: NEW, label: '', nameHtml: '+ design', isApart: true },
    ];
  }
  function pick(id: string): void {
    if (id === NEW) onNew();
    else if (id !== designs.open) onOpen(id);
    else if (id !== EXAMPLE) isNaming = true;
  }

  const start = (field: HTMLInputElement): void => {
    field.focus();
    field.select();
  };
  /** Closes the field, and keeps what stands there where it is another title. */
  function keep(text: string): void {
    if (!isNaming) return;
    isNaming = false;
    const next = text.trim();
    if (next && next !== title) onRename(next);
  }
  async function onkeydown(e: KeyboardEvent & { currentTarget: HTMLInputElement }): Promise<void> {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    keep(e.key === 'Enter' ? e.currentTarget.value : '');
    await tick();
    root?.querySelector('button')?.focus();
  }
</script>

<span class="designs" bind:this={root} data-design-picker>
  <span class="label">design</span>
  {#if isNaming}
    <input
      class="name"
      type="text"
      aria-label="Title of the design"
      value={title}
      use:start
      onblur={(e) => keep(e.currentTarget.value)}
      {onkeydown}
    />
  {:else}
    <QuantityPicker
      value={designs.open}
      {options}
      shownHtml={escapeHtml(title)}
      title={CONTROL_HELP.designs}
      heading="Designs of this sheet"
      isInHead
      hasCustom={false}
      onPick={pick}
    />
  {/if}
</span>

<style>
  .designs {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    max-width: 100%;
    font: var(--t-row);
  }
  .label {
    color: var(--muted);
  }
  .name {
    field-sizing: content;
    min-width: 6rem;
    max-width: 100%;
    height: var(--h-field);
    padding: 0 0.4rem;
    font: inherit;
  }
</style>
