<script lang="ts" module>
  /** An entry of the list. */
  export interface Offer {
    readonly key: string;
    /** What a click takes. Safe markup, as every text here whose name ends in `Html`. */
    readonly nameHtml: string;
    readonly meaningHtml?: string;
    /** What stands at the right of its line, such as its unit or its value. */
    readonly detail?: string;
    /** Whether that place is hatched, because the design has no value there yet. */
    readonly isOpen?: boolean;
    /** Whether a line separates it from the entry before it. */
    readonly isApart?: boolean;
  }
</script>

<script lang="ts">
  // The list under a field, for what can be typed there. The focus stays in the field, whose keys move
  // through the list, so an entry takes only the pointer.
  let {
    id,
    label,
    offers,
    chosen,
    headingHtml,
    start = 0,
    onPick,
  }: {
    /** The id of the list. The entry `i` has `id-i`, for the field to name the chosen one. */
    id: string;
    label: string;
    offers: readonly Offer[];
    chosen: number;
    /** The sentence that the entries finish. Each of them then reads as a link. */
    headingHtml?: string;
    /** Where the list starts, in px from the left edge of the field. */
    start?: number;
    onPick: (key: string) => void;
  } = $props();

  /** The room between the list and the edge of the window, in px. */
  const EDGE = 16;

  let list = $state<HTMLUListElement>();

  // Keeps the list inside the window.
  $effect(() => {
    void offers;
    const field = list?.parentElement?.getBoundingClientRect();
    if (!list || !field) return;
    const room = document.documentElement.clientWidth - list.offsetWidth - EDGE;
    list.style.left = `${Math.max(EDGE, Math.min(field.left + start, room)) - field.left}px`;
  });

  // Keeps the chosen entry in view, and scrolls only the list.
  $effect(() => {
    const entry = list?.querySelector<HTMLElement>(`[id="${id}-${chosen}"]`);
    if (!list || !entry) return;
    const { offsetTop: top, offsetHeight: height } = entry;
    list.scrollTop = Math.min(top, Math.max(list.scrollTop, top + height - list.clientHeight));
  });
</script>

<ul
  class="offers"
  class:links={headingHtml}
  {id}
  role="listbox"
  aria-label={label}
  bind:this={list}
>
  {#if headingHtml}<li class="heading" role="presentation">{@html headingHtml}</li>{/if}
  {#each offers as { key, nameHtml, meaningHtml, detail, isOpen, isApart }, i (key)}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <li
      id="{id}-{i}"
      role="option"
      class:apart={isApart}
      aria-selected={i === chosen}
      data-offer={key}
      onpointerdown={(e) => e.preventDefault()}
      onclick={() => onPick(key)}
    >
      <span class="name">{@html nameHtml}</span>
      <span class="meaning">{@html meaningHtml ?? ''}</span>
      <span class="detail"
        >{#if isOpen}<span class="hatch"></span>{:else}{detail ?? ''}{/if}</span
      >
    </li>
  {/each}
</ul>

<style>
  .offers {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: 20;
    display: grid;
    grid-template-columns: max-content auto max-content;
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100vw - 2rem);
    max-height: 16rem;
    margin: 0;
    padding: var(--s-1) 0;
    overflow-y: auto;
    list-style: none;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 14px var(--shadow);
  }
  li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    column-gap: var(--s-3);
    align-items: baseline;
    padding: var(--s-1) var(--s-3);
    cursor: pointer;
  }
  li:hover {
    background: var(--tint);
  }
  li[aria-selected='true'] {
    background: var(--accent-tint);
  }
  .heading,
  .heading:hover {
    display: block;
    font: var(--t-row);
    background: none;
    cursor: default;
  }
  .apart {
    margin-top: var(--s-1);
    border-top: 1px solid var(--rule);
  }
  .links .name {
    color: var(--accent);
  }
  .meaning {
    font: var(--t-row);
    font-size: inherit;
    color: var(--muted);
  }
  .detail {
    text-align: right;
  }
</style>
