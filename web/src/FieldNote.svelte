<script lang="ts">
  // What stands in grey under a field: the equation that gives a voltage that the tool finds, what sets another value
  // that it finds, or a few words about a typed number. A press on the equation opens the list of its parts.
  import type { Snippet } from 'svelte';
  import type { FieldView, Item } from './filefields';
  import { inWords } from './fileitems';
  import type { Note } from './filerows';
  import { htmlPlain } from './labels';
  import Listed from './Listed.svelte';
  import type { Giver } from './outsidevoltages';

  let {
    view,
    note,
    giver,
    aboutHtml,
    onGo,
    children,
  }: {
    view: FieldView;
    note?: Note;
    /** What gives the voltage of the field, where the tool finds it. An empty one says nothing yet. */
    giver?: Giver;
    /** Words about a typed number. */
    aboutHtml?: string;
    /** Brings a field into view and puts the cursor in it. */
    onGo: (id: Item['to']) => void;
    /** What stands here where nothing else does. */
    children?: Snippet;
  } = $props();

  const name = $derived(htmlPlain(view.labelHtml));
</script>

{#if giver?.equation}{@const { html, list } = giver.equation}<span class="note" data-note
    ><Listed listOf={list} labelOf={() => `how ${name} was calculated`}
      ><button
        type="button"
        class="equation"
        data-given-by
        data-list-of={name}
        aria-label="how {name} was calculated"
        aria-expanded="false">{@html html}</button
      ></Listed
    ></span
  >{:else if giver?.says}<span class="note" data-note>{giver.says}</span
  >{:else if note && !giver}<span class="note" data-note
    >{#if note.by}{@const { by } = note}<button
        type="button"
        class="link"
        onclick={() => onGo(by.to)}>{@html inWords(by)}</button
      >{/if}{note.by ? ' ' : ''}{note.says}</span
  >{:else if aboutHtml}<span class="note" data-note>{@html aboutHtml}</span
  >{:else if !note}{@render children?.()}{/if}

<style>
  .note {
    font: var(--t-note);
    color: var(--muted);
    white-space: normal;
  }
  button {
    padding: 0;
    font: inherit;
    color: inherit;
    text-align: left;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link {
    color: var(--accent);
  }
  .link:hover {
    text-decoration: underline;
  }
  .equation {
    border-bottom: 1px dotted var(--muted);
  }
  .equation:hover,
  .equation:global([aria-expanded='true']) {
    border-bottom-color: currentcolor;
  }
</style>
