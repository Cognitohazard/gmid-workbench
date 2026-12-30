<script lang="ts">
  // The words "also fits" beside another transistor that has the same typed values. A press on them opens a small list
  // that compares the transistors, and that says why the other one is used.
  import type { AlsoFits } from './alsofits';
  import { placeUnder } from './popover';

  let { fits }: { fits: AlsoFits } = $props();

  const id = $props.id();
  let trigger = $state<HTMLButtonElement>();
  let list = $state<HTMLDivElement>();
  let open = $state(false);

  function onToggle(e: ToggleEvent): void {
    open = e.newState === 'open';
    if (open && list && trigger) placeUnder(list, trigger);
  }
  // A box of the top layer does not move with what it explains, so it closes.
  $effect(() => {
    if (!open) return;
    const hide = (e: Event): void => {
      if (!list?.contains(e.target as Node)) list?.hidePopover();
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  });
</script>

<button
  type="button"
  class="also"
  bind:this={trigger}
  popovertarget={id}
  aria-expanded={open}
  title="Compare the transistors.">also fits</button
>
<div class="list" {id} popover="auto" bind:this={list} ontoggle={onToggle} data-also-fits>
  <!-- Names and numbers of the tool, with the names typeset. -->
  <p>{@html fits.why}</p>
  <table>
    <thead>
      <tr
        >{#each fits.columns as name, i (i)}<th scope="col">{@html name}</th>{/each}</tr
      >
    </thead>
    <tbody>
      {#each fits.rows as row, i (i)}
        <tr class:used={i === 0}
          >{#each row as text, k (k)}<td>{text}</td>{/each}</tr
        >
      {/each}
    </tbody>
  </table>
  {#if fits.between}<p class="between">{@html fits.between}</p>{/if}
</div>

<style>
  .also {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--muted);
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
    white-space: nowrap;
    cursor: pointer;
  }
  .also:hover {
    color: var(--ink);
  }
  /* `inset: auto` takes the place of the margins that center a popover in the window. */
  .list {
    position: fixed;
    inset: auto;
    margin: 0;
    max-width: min(26rem, calc(100vw - 8px));
    padding: var(--s-2) var(--s-3);
    overflow: auto;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 5px;
    box-shadow: 0 4px 14px var(--shadow);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  p {
    margin: 0;
  }
  .between {
    color: var(--muted);
  }
  table {
    width: 100%;
    margin: var(--s-2) 0;
    border-collapse: collapse;
  }
  th,
  td {
    padding: var(--s-1) 0 var(--s-1) var(--s-3);
    border-bottom: 1px solid var(--rule);
    text-align: right;
    white-space: nowrap;
  }
  th:first-child,
  td:first-child {
    padding-left: 0;
  }
  th {
    font: var(--t-note);
    color: var(--muted);
  }
  td {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
  }
</style>
