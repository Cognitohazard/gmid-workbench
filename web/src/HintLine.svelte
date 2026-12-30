<script lang="ts">
  // A hint under a row of the Design tab, on a grey line: how far a small error moves the value of the row, and
  // what to do. The number opens the list of what moves the value.
  import { FEEDBACK_LINK, type RowHint } from './hints';
  import { htmlPlain } from './labels';
  import Listed from './Listed.svelte';

  let {
    hint,
    onFeedback,
    onInPlace,
  }: {
    hint: RowHint;
    /** Opens the field that states the loop around a node. */
    onFeedback?: (node: string) => void;
    /** Types the value of the row in place of this typed one. */
    onInPlace: (typed: string) => void;
  } = $props();
</script>

<div data-hint>
  {@html hint.beforeHtml}<Listed listOf={hint.list} labelOf={() => 'what moves it'}
    ><button
      type="button"
      class="moves"
      data-list-of="hint"
      aria-label="{hint.number}, {htmlPlain(hint.beforeHtml)}"
      aria-expanded="false">{hint.number}</button
    ></Listed
  >{@html hint.afterHtml}
  {#if hint.feedback !== undefined}<button
      type="button"
      class="link"
      data-add-feedback
      onclick={() => onFeedback?.(hint.feedback!)}>{FEEDBACK_LINK}</button
    >.{/if}
  {#each hint.inPlace?.parts ?? [] as { html, typed }, k (k)}{#if typed === undefined}{@html html}{:else}<button
        type="button"
        class="link"
        data-in-place-of={typed}
        onclick={() => onInPlace(typed)}>{@html html}</button
      >{/if}{/each}
</div>

<style>
  button {
    padding: 0;
    font: inherit;
    text-align: inherit;
    background: none;
    border: 0;
    border-radius: var(--r-field);
    cursor: pointer;
  }
  .moves {
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  .moves:global([aria-expanded='true']) {
    background: var(--accent-tint);
  }
  .link {
    color: var(--accent);
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
