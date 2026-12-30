<script lang="ts">
  // The number of warnings at the end of the line under the tabs. It opens their list, in which each name leads to
  // the row of what it names.
  import type { WarningMark } from '@gmid/mostab-core';
  import { warningList, warningsText } from './finding';
  import type { ItemLinks } from './ItemLine.svelte';
  import Listed from './Listed.svelte';

  let {
    marks,
    links,
    names,
  }: {
    marks: readonly WarningMark[];
    links: ItemLinks;
    /** The names of the sheet, which a warning about units has. */
    names: readonly string[];
  } = $props();

  const text = $derived(warningsText(marks.length));
</script>

{#if marks.length}<span class="count"
    ><Listed listOf={() => warningList(marks, links, names)} labelOf={() => text}
      ><button
        type="button"
        class="nameref lab"
        data-list-of="warnings"
        data-warnings
        aria-expanded="false"><span class="g near" aria-hidden="true">!</span> {text}</button
      ></Listed
    ></span
  >{/if}

<style>
  .count {
    display: inline-block;
  }
  .count::before {
    content: '·';
    margin: 0 0.5ch;
    color: var(--muted);
  }
  button {
    color: var(--near);
  }
  .g {
    width: auto;
  }
</style>
