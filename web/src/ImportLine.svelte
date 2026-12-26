<script lang="ts">
  // The line about the files that are read now (tableimport.svelte.ts): which one, how far the reading
  // is and how long it takes. After the last file, the line stays only where a file gave no table or
  // where the designer stopped the reading.
  import { plural } from './importscreen';
  import type { TableImport } from './tableimport.svelte';

  let { reading }: { reading: TableImport } = $props();

  let isOpen = $state(false);
  /** Stands between two parts of the line. A string keeps its spaces at the edge of an element. */
  const SEP = ' · ';

  /** A reading that ends at once needs no line, which would only flash. */
  const PATIENCE_MS = 400;
  let isLong = $state(false);
  $effect(() => {
    if (!reading.isReading) {
      isLong = false;
      return;
    }
    const timer = setTimeout(() => (isLong = true), PATIENCE_MS);
    return () => clearTimeout(timer);
  });

  const left = $derived.by(() => {
    if (reading.left === undefined) return '';
    const minutes = Math.round(reading.left / 60e3);
    return minutes < 1 ? 'less than 1 min left' : `about ${minutes} min left`;
  });
  const loaded = $derived.by(() => {
    const { total, isStopped } = reading;
    const isAll = reading.loaded === total;
    const files = plural(total, 'file is', 'files are');
    return `${isStopped ? 'Stopped. ' : ''}${isAll ? '' : `${reading.loaded} of `}${files} loaded.`;
  });
  /** The one file of the reading, which says itself what is wrong with it. */
  const isAlone = $derived(reading.total === 1);
</script>

{#snippet list()}
  {#if reading.unread.length}
    <ul class="fail">
      {#each reading.unread as f, i (i)}<li><span class="v">{f.name}</span> · {f.why}</li>{/each}
    </ul>
  {/if}
  {#if reading.changed.length}
    <ul class="near">
      {#each reading.changed as f, i (i)}<li>
          <span class="v">{f.name}</span> · {f.now}, from a comment below its data · the import
          screen showed
          {f.shown}
        </li>{/each}
    </ul>
  {/if}
  {#if reading.unread.some((f) => f.isTooLarge)}
    <p>Open the app from its website, or use Chrome, Edge or Firefox.</p>
  {/if}
{/snippet}
{#snippet opener(text: string, tone: string)}
  <button
    class="opener {tone}"
    aria-expanded={isOpen}
    aria-controls={isOpen ? 'import-files' : undefined}
    onclick={() => (isOpen = !isOpen)}>{text}</button
  >
{/snippet}
{#if reading.isReading ? isLong : reading.total}
  <div class="qa importline" data-import-line={reading.isReading ? 'reading' : 'ended'}>
    <div class="row">
      {#if reading.isReading}
        <span class="said" role="status"
          >Reading {reading.at} of {plural(reading.total, 'file', 'files')}<span class="name"
            >{SEP}<span class="v">{reading.name}</span></span
          >{#if left}<span data-import-left>{SEP}{left}</span>{/if}</span
        >
        <button class="btn" onclick={() => reading.stop()}>Stop</button>
      {:else}
        <div class="said" class:alone={isAlone} role="status">
          {#if isAlone && !reading.isStopped}
            {@render list()}
          {:else}
            {loaded}
            {#if reading.unread.length}
              {@render opener(`${reading.unread.length} could not be read.`, 'fail')}
            {/if}
            {#if reading.changed.length}
              {@render opener(
                `${plural(reading.changed.length, 'differs', 'differ')} from the import screen.`,
                'near',
              )}
            {/if}
          {/if}
        </div>
        <button class="btn" aria-label="Close" onclick={() => reading.close()}>×</button>
      {/if}
    </div>
    {#if !reading.isReading && isOpen && !isAlone}
      <div id="import-files">{@render list()}</div>
    {/if}
    {#if reading.isReading}
      <div
        class="progress"
        role="progressbar"
        aria-label="Reading files"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={Math.round(100 * reading.share)}
      >
        <div style:width="{100 * reading.share}%"></div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .importline {
    display: block;
    position: relative;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .said {
    flex: 1;
    min-width: 0;
  }
  span.said {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  p {
    margin: 0;
  }
  ul {
    margin: 4px 0;
    padding-left: 18px;
  }
  .alone ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .fail {
    color: var(--fail);
  }
  .near {
    color: var(--near);
  }
  .opener {
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .progress {
    position: absolute;
    inset: auto 0 0 0;
    height: 3px;
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  .progress div {
    height: 100%;
    background: var(--accent);
  }
  @media (max-width: 600px) {
    .name {
      display: none;
    }
  }
</style>
