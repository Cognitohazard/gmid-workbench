<script lang="ts">
  // How far a result moves with a choice, in a table of the Sensitivity tab. A press on it opens the list of
  // what moves the result (Sensitivity.svelte holds the list).
  import type { ReasonAsked } from '@gmid/mostab-core';
  import { reasonKey } from './reasonlist';
  import { moveInTable } from './rowkeys';

  let {
    text,
    asked,
    label,
    line,
    column,
    isMarked = false,
    isNext = false,
  }: {
    text: string;
    asked: ReasonAsked;
    /** The number in words, for a screen reader. */
    label: string;
    /** Its line and its column in the table, for the arrow keys. */
    line: string;
    column: string;
    /** Whether a line under it shows at rest that it opens a list. */
    isMarked?: boolean;
    /** Whether the Tab key goes to another number of its row. */
    isNext?: boolean;
  } = $props();
</script>

<button
  type="button"
  class:marked={isMarked}
  data-number
  data-list-of={reasonKey(asked)}
  data-line={line}
  data-column={column}
  aria-label={label}
  aria-expanded="false"
  tabindex={isNext ? -1 : undefined}
  onkeydown={moveInTable}>{text}</button
>

<style>
  button {
    padding: 0;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    border-radius: var(--r-field);
    cursor: pointer;
  }
  button:is(.marked, :hover, :focus-visible),
  button:global([aria-expanded='true']) {
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  button:global([aria-expanded='true']) {
    background: var(--accent-tint);
  }
</style>
