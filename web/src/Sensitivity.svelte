<script lang="ts" module>
  /** The check that the line under the title names first. */
  export interface FirstCheck {
    readonly id: string;
    /** The end of the operating range where it is worst, or none at the design point. */
    readonly rangeEnd: string | undefined;
    /** Its key in the changes (SheetSensitivityCheck.id). */
    readonly key: string;
  }
</script>

<script lang="ts">
  // The Sensitivity tab of a sheet panel: how the design moves with each choice, and how far each choice
  // can go. The results by choice and by device property open in lists below.
  import {
    checkLabelOf,
    choiceKnobs,
    findableLengths,
    finds,
    limitPlace,
    lineText,
    treeCheckResults,
    type FindWords,
    type LinedSheet,
  } from '@gmid/mostab-core';
  import type { ComponentProps } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import type { ChoiceHost } from './choiceHost.svelte';
  import ChoiceTable from './ChoiceTable.svelte';
  import DecisionsView from './DecisionsView.svelte';
  import { CONTROL_HELP, NOT_YET } from './help';
  import PropertiesView from './PropertiesView.svelte';

  type TableProps = ComponentProps<typeof ChoiceTable>;

  let {
    calculation,
    doc,
    host,
    firstCheck,
    words,
    checkText,
    ...table
  }: {
    calculation: Calculation;
    /** The sheet as the designer wrote it. */
    doc: LinedSheet;
    host: ChoiceHost;
    firstCheck: FirstCheck | undefined;
    /** What the place of a requirement names its items from. */
    words: FindWords;
    checkText: (id: string) => string;
  } & Pick<TableProps, 'limitOf' | 'endOf' | 'whyText' | 'onSet' | 'noteOf' | 'onMake'> = $props();

  const { baseKey, keys, result, shownParam, shownSheet, undecided } = $derived(calculation);

  /** The columns of the changes: the first check, read at the end of the operating range where it
   *  is worst, then every other requirement of the sheet at the design point. In a sheet that validation
   *  refuses, two checks can have one id, and they share a column. */
  const changeColumns = $derived.by(() => {
    const own = doc.checks
      .filter((c) => c.kind === 'spec' || c.kind === 'advisory')
      .map((c) => c.id)
      .filter((id) => id !== firstCheck?.id);
    const { id, key, rangeEnd } = firstCheck ?? {};
    // Where the design is sized (choiceHost).
    const sizedAt = baseKey ?? keys[0];
    const place = (rangeEnd?: string): string[] =>
      sizedAt ? [lineText(limitPlace({ at: { key: sizedAt, rangeEnd } }, words))] : [];
    return [...new Set([...(key === undefined ? [] : [key]), ...own])].map((k, i) => {
      const first = i === 0 && id !== undefined;
      const name = checkLabelOf(shownSheet, first ? id : k);
      return { id: k, name, title: [name, ...place(first ? rangeEnd : undefined)].join(' · ') };
    });
  });
  /** The rows of the choices. In a sheet that validation refuses, two can have one name, and they share
   *  a row. */
  const shownChoices = $derived([
    ...new Map(choiceKnobs(doc).map((p) => [p.name, p] as const)).values(),
  ]);
  const lengths = $derived(findableLengths(doc));
  const isLength = (name: string): boolean => lengths.has(name);
</script>

{#if undecided}
  <p class="feas" data-no-changes>{CONTROL_HELP.analysisUndetermined}</p>
{/if}
<ChoiceTable
  {...table}
  {doc}
  choices={shownChoices}
  {isLength}
  {host}
  checks={changeColumns}
  valueOf={(p) => (finds(p) ? (shownParam(p.name)?.value ?? NaN) : p.value)}
  notReady={undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET}
  {undecided}
/>
{#if host.rows}
  {@const count = host.rows.find((r) => r.results.length)?.results.length}
  {#if count}
    <details class="sfold" data-all-results>
      <summary title={CONTROL_HELP.decisionsView}>All {count} results</summary>
      <DecisionsView rows={host.rows} {doc} {isLength} outdated={host.outdated} />
    </details>
  {/if}
  <details
    class="sfold"
    data-device-properties
    ontoggle={(e) => host.showProperties(e.currentTarget.open)}
  >
    <summary title={CONTROL_HELP.propertiesView}>Device properties</summary>
    {#if host.properties}
      <PropertiesView
        view={host.properties}
        {checkText}
        isCheck={(n) => !!result && treeCheckResults(result).has(n)}
      />
    {/if}
  </details>
{/if}

<style>
  .sfold {
    margin-top: var(--s-3);
  }
  .sfold > summary {
    cursor: pointer;
    font-size: var(--row);
    color: var(--muted);
  }
</style>
