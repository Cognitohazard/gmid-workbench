<script lang="ts">
  // What the conversion of a sheet from an earlier format changed: a sentence, the list behind
  // `What changed`, and a button that puts the note away. It is the line above the tabs and the note in
  // Details.
  import type { sheetFile } from '@gmid/mostab-core';
  import { conversionGroups, type ChangeRow } from './conversion';
  import type { FileRows } from './filerows';
  import type { SheetReport } from './opensheet';

  let {
    text,
    file,
    rows,
    report,
    onGo,
    done,
    onDone,
  }: {
    text: string;
    file: sheetFile.FileSheet;
    rows: FileRows;
    report: SheetReport;
    /** Brings the field or the row of an entry into view. */
    onGo: (to: string) => void;
    /** What the button at the end does, and its name. */
    done: 'Close' | 'Remove';
    onDone: () => void;
  } = $props();

  let isOpen = $state(false);
  /** What the list adds to the text. */
  const groups = $derived(
    conversionGroups(file, rows, report).filter(({ sentence }) => !text.includes(sentence)),
  );
</script>

{#snippet name({ to, nameHtml }: ChangeRow)}{#if to}<button
      type="button"
      class="iref"
      onclick={() => onGo(to)}>{@html nameHtml}</button
    >{:else}{@html nameHtml}{/if}{/snippet}
{#snippet list(of: readonly ChangeRow[])}
  <ul>
    {#each of as row, i (i)}
      <li>
        {@render name(row)}{#if row.was}<span class="was">{row.was}</span>{/if}{#if row.values}<span
            class="was">earlier {row.values[0]}</span
          ><span class="converted">converted {row.values[1]}</span>{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="conversion" data-conversion={done === 'Close' ? 'line' : 'note'}>
  <p>
    {text}
    {#if groups.length}<button
        type="button"
        class="iref"
        aria-expanded={isOpen}
        data-what-changed
        onclick={() => (isOpen = !isOpen)}>What changed</button
      >{/if}<button type="button" class="quiet" data-conversion-done onclick={onDone}>{done}</button
    >
  </p>
  {#if isOpen}
    <div class="groups" data-changes>
      {#each groups as { sentence, rows: of, isClosed } (sentence)}
        {#if isClosed}
          <details>
            <summary>{sentence}</summary>
            {@render list(of)}
          </details>
        {:else}
          <p>{sentence}</p>
          {#if of.length}{@render list(of)}{/if}
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .conversion {
    margin: var(--s-1) 0;
  }
  p {
    margin: 0;
  }
  .iref {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .iref:hover {
    text-decoration: underline;
    text-underline-offset: 0.3em;
  }
  .quiet {
    margin-left: var(--s-2);
    padding: 0;
    font: inherit;
    color: var(--muted);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .quiet:hover {
    color: var(--ink);
  }
  .groups {
    margin: var(--s-1) 0 0 var(--s-2);
  }
  .groups > * + * {
    margin-top: var(--s-1);
  }
  summary {
    cursor: pointer;
  }
  ul {
    margin: 0;
    padding: 0 0 0 var(--s-2);
    list-style: none;
  }
  .was {
    margin-left: var(--s-2);
    color: var(--muted);
  }
  .converted {
    margin-left: var(--s-2);
  }
</style>
