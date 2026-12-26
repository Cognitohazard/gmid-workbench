<script lang="ts">
  // The Design tab with fixed numbers, for the states of its rows that need a calculated design.
  import type { sheetFile } from '@gmid/mostab-core';
  import FileDesign from '../../src/FileDesign.svelte';
  import { fileHost } from '../../src/fileHost.svelte';
  import type { RequirementResult, RequirementRow, ShownValue } from '../../src/filerows';
  import { NO_VALUES } from '../../src/filevalues';
  import { htmlPlain } from '../../src/labels';
  import { finished, NUMBERS, RESULTS } from './ldo';

  let pair = $state.raw<sheetFile.Pair>(finished());
  const host = fileHost({
    pair: () => pair,
    id: () => '',
    changed: () => 0,
    store: (next) => (pair = next),
  });

  // A number that a line has to give waits for that line, as in a calculated design.
  const valueFor = (name: string): ShownValue | undefined =>
    host.rows!.reader.waitsFor(name).length ? undefined : NUMBERS[name];
  const numberFor = (name: string): string | undefined => {
    const value = valueFor(name);
    return value && 'html' in value ? htmlPlain(value.html) : undefined;
  };
  const resultFor = (row: RequirementRow): RequirementResult | undefined =>
    row.waitsFor.length ? undefined : RESULTS[row.of];

  function onGo(id: string): void {
    document.querySelector<HTMLElement>(`[data-field="${id}"]`)?.focus();
  }
</script>

<main>
  <FileDesign
    {host}
    rows={host.rows!}
    devices={[]}
    values={{ ...NO_VALUES, valueFor, numberFor, resultFor }}
    {onGo}
  />
</main>

<style>
  main {
    container-type: inline-size;
    padding: var(--s-3);
    font: var(--t-row);
  }
</style>
