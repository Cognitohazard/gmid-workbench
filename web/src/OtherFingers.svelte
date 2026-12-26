<!-- Says that the sheet is sized on tables of transistors with other fingers than the netlist has. -->
<script lang="ts">
  import { andList, fingersOf, sheetFile, type DeviceLookup } from '@gmid/mostab-core';

  let {
    file,
    stated = {},
    deviceOf,
  }: {
    file: sheetFile.FileSheet;
    /** The size of each transistor in the netlist that the sheet is from. */
    stated?: sheetFile.FromNetlist['stated'];
    /** The device that a transistor names. */
    deviceOf: DeviceLookup;
  } = $props();

  /** The models whose loaded tables have other fingers than the netlist. */
  const others = $derived(
    sheetFile.otherFingers(file, stated, (t) => {
      const on = 'device' in t && typeof t.device === 'string' ? deviceOf(t.device) : undefined;
      const loaded = on ? fingersOf(on) : [];
      return loaded.length ? loaded : undefined;
    }),
  );
</script>

{#if others.length}
  <details data-other-fingers>
    <summary
      ><span class="g near" aria-hidden="true">!</span> Fingers differ from the netlist: {andList(
        others.map((o) => o.model),
      )}</summary
    >
    {#each others as o (o.model)}
      <p>{others.length > 1 ? `${o.model}: ` : ''}{sheetFile.otherFingersText(o)}</p>
    {/each}
  </details>
{/if}

<style>
  details {
    margin: var(--s-1) 0;
    overflow-wrap: anywhere;
  }
  /* A second line starts where the text starts, as the reason under it does. */
  summary {
    padding-left: 1.2em;
    text-indent: -1.2em;
    cursor: pointer;
  }
  .g {
    text-indent: 0;
  }
  p {
    margin: 0 0 0 1.2em;
    color: var(--muted);
  }
</style>
