<script lang="ts">
  // The Design tab with fixed numbers, for the states of its rows that need a calculated design.
  import type { sheetFile } from '@gmid/mostab-core';
  import FileDesign from '../../src/FileDesign.svelte';
  import { fileHost } from '../../src/fileHost.svelte';
  import { finished, resultFor, valueFor } from './ldo';

  let file = $state.raw<sheetFile.FileSheet>(finished());
  const host = fileHost({ file: () => file, store: (next) => (file = next) });

  function onGo(id: string): void {
    document.querySelector<HTMLElement>(`[data-field="${id}"]`)?.focus();
  }
</script>

<main><FileDesign {host} rows={host.rows!} {valueFor} {resultFor} {onGo} /></main>

<style>
  main {
    container-type: inline-size;
    padding: var(--s-3);
    font: var(--t-row);
  }
</style>
