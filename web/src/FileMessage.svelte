<script lang="ts">
  // What is wrong at a field or a row of a sheet file, with the corrections as buttons. The tool never
  // makes a correction by itself. A note says what the designer should know about a value that can stay.
  import type { sheetFile } from '@gmid/mostab-core';
  import type { Message } from './filefields';

  let {
    message,
    id,
    isNote = false,
    onMake,
  }: {
    message: Message;
    /** What the field names, so that a screen reader reads the message there. */
    id?: string;
    isNote?: boolean;
    onMake: (change: sheetFile.Change) => void;
  } = $props();
</script>

<p
  class={isNote ? 'note' : 'wrong'}
  role={isNote ? 'status' : 'alert'}
  data-file-message={isNote ? undefined : ''}
  data-file-note={isNote ? '' : undefined}
>
  <span {id}>{@html message.html}</span>
  {#each message.fixes as { html, change }, i (i)}
    <button type="button" class="btn" onclick={() => onMake(change())}>{@html html}</button>
  {/each}
</p>

<style>
  p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin: var(--s-1) 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .wrong {
    color: var(--fail);
  }
  .note {
    color: var(--near);
  }
</style>
