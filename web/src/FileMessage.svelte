<script lang="ts">
  // What is wrong at a field or a row of a sheet file, with the corrections as buttons. The tool never
  // makes a correction by itself.
  import type { sheetFile } from '@gmid/mostab-core';
  import type { Message } from './filerows';

  let {
    message,
    onMake,
  }: {
    message: Message;
    onMake: (change: sheetFile.Change) => void;
  } = $props();
</script>

<p class="wrong" role="alert" data-file-message>
  <span>{@html message.html}</span>
  {#each message.fixes as { html, change }, i (i)}
    <button type="button" class="btn" onclick={() => onMake(change())}>{@html html}</button>
  {/each}
</p>

<style>
  .wrong {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin: var(--s-1) 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    color: var(--fail);
  }
</style>
