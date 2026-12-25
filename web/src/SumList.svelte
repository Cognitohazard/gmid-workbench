<script lang="ts" module>
  /** Closes the list that is open, because only one is at a time. */
  let closeOpen: (() => void) | undefined;
</script>

<script lang="ts">
  // A small list that opens under a word: what it is about with its number, one row for each part, and
  // what a number marked ≈ rests on. It stands in the top layer, so no panel cuts it off. Escape and a
  // press outside it close it.
  import { placeUnder } from './popover';
  import type { SumList } from './sumlist';

  let {
    list,
    anchor,
    label,
    onClose,
    onEnter,
    onLeave,
  }: {
    list: SumList;
    /** The word that it opens under. */
    anchor: HTMLElement;
    label: string;
    onClose: () => void;
    /** The pointer comes onto the list, or leaves it. */
    onEnter?: () => void;
    onLeave?: () => void;
  } = $props();

  let box = $state<HTMLElement>();

  /** Puts the text of the list under the word, so the two start at one place. */
  function place(): void {
    if (!box) return;
    const at = anchor.getBoundingClientRect();
    const isSeen = anchor.isConnected && at.bottom > 0 && at.top < window.innerHeight;
    if (isSeen) placeUnder(box, anchor, at.left - parseFloat(getComputedStyle(box).paddingLeft));
    else onClose();
  }

  $effect(() => {
    const close = (): void => onClose();
    closeOpen?.();
    closeOpen = close;
    box?.showPopover();
    return () => {
      if (closeOpen === close) closeOpen = undefined;
    };
  });
  // A new number can change the width of the list.
  $effect(() => {
    void list;
    place();
  });

  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onClose();
  }
  function onDown({ target }: PointerEvent): void {
    if (!box?.contains(target as Node) && !anchor.contains(target as Node)) onClose();
  }
</script>

<svelte:window
  onkeydowncapture={onKey}
  onpointerdowncapture={onDown}
  onscrollcapture={place}
  onresize={place}
/>

<!-- What the list stands in can open on a click, and a click on the list is not for it. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div
  class="box"
  popover="manual"
  role="group"
  aria-label={label}
  bind:this={box}
  onclick={(e) => e.stopPropagation()}
  onpointerenter={onEnter}
  onpointerleave={onLeave}
>
  <table>
    <thead>
      <tr>
        <th scope="col" colspan={list.columns.length - 1}
          >{@html list.nameHtml} <span class="words">{@html list.wordsHtml}</span></th
        >
        <td class="number">{@html list.totalHtml}</td>
      </tr>
    </thead>
    <tbody>
      {#each list.rows as cells, i (i)}
        <tr>
          {#each list.columns as column, k (k)}
            {#if column === 'name'}<th scope="row">{@html cells[k]}</th>
            {:else}<td class={column}>{@html cells[k]}</td>{/if}
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
  {#each list.notes as note (note)}<p>{@html note}</p>{/each}
</div>

<style>
  /* `inset: auto` takes the place of the margins that center a popover in the window. */
  .box {
    position: fixed;
    inset: auto;
    box-sizing: border-box;
    max-width: calc(100vw - var(--s-2));
    margin: 0;
    padding: var(--s-1) var(--s-3) var(--s-2);
    font: var(--t-row);
    white-space: normal;
    cursor: auto;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 16px var(--shadow);
  }
  table {
    border-collapse: collapse;
  }
  tr + tr,
  p {
    border-top: 1px solid var(--rule);
  }
  thead tr {
    border-bottom: 1px solid var(--ink);
  }
  th,
  td {
    padding: var(--s-1) var(--s-4) var(--s-1) 0;
    text-align: left;
    vertical-align: baseline;
  }
  th {
    font-weight: 600;
  }
  .words {
    font-weight: 400;
    color: var(--muted);
  }
  thead .words {
    margin-left: var(--s-1);
  }
  /* The room that the head leaves goes to the last columns, so the first ones stay together. */
  tbody th,
  td.words {
    width: 1px;
    white-space: nowrap;
  }
  .number {
    padding-right: 0;
    font: var(--t-value);
    text-align: right;
    white-space: nowrap;
  }
  p {
    margin: 0;
    padding-top: var(--s-1);
    color: var(--near);
  }
</style>
