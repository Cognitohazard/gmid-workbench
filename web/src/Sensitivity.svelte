<script lang="ts">
  // The Sensitivity tab of a sheet panel: how the design moves with each choice, and how far each choice
  // can go. The results by choice and by device property open in lists below. A press on a change opens
  // the list of what moves the result.
  import {
    checkLabelOf,
    choiceKnobs,
    CONDITION_SEP,
    conditionWords,
    findableLengths,
    finds,
    lineText,
    paramLabelOf,
    treeCheckResults,
    type ConditionKey,
    type LinedSheet,
    type PointAt,
  } from '@gmid/mostab-core';
  import type { ComponentProps } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import { checkIn, columnsOf } from './changes';
  import type { ChoiceHost } from './choiceHost.svelte';
  import ChoiceTable from './ChoiceTable.svelte';
  import DecisionsView from './DecisionsView.svelte';
  import { CONTROL_HELP, NOT_YET } from './help';
  import { escapeHtml, htmlPlain, rowLabels } from './labels';
  import Listed from './Listed.svelte';
  import PropertiesView from './PropertiesView.svelte';
  import { askedBy, reasonList } from './reasonlist';
  import { inLine, type ResultWords } from './resultWords.svelte';
  import type { SumList } from './sumlist';
  import { checkMark } from './verdict';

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
    /** The check that the line under the title names first, by its key. */
    firstCheck: string | undefined;
    words: ResultWords;
    checkText: (id: string) => string;
  } & Pick<TableProps, 'limitOf' | 'endOf' | 'whyText' | 'onSet' | 'noteOf' | 'onMake'> = $props();

  const { baseKey, keys, result, several } = $derived(calculation);
  const { shownParam, shownSheet, undecided } = $derived(calculation);
  /** Where the design is sized (choiceHost). */
  const sizedAt = $derived(baseKey ?? keys[0]);

  const conditionOf = (key: ConditionKey): string =>
    lineText(conditionWords(words.findWords.device, key));
  /** A condition over a column: "ss −40 °C". */
  const cornerOf = (key: ConditionKey): string => conditionOf(key).replaceAll(CONDITION_SEP, ' ');
  /** Where a number is read, with the condition where the sheet is checked at several: "ss −40 °C, V_cm = 1.35 V".
   *  Undefined at the design point of the only condition. */
  const placeOf = ({ key, rangeEnd }: PointAt): string | undefined =>
    [
      ...(several ? [cornerOf(key)] : []),
      ...(rangeEnd === undefined ? [] : [words.endName(rangeEnd)]),
    ].join(', ') || undefined;
  /** The columns of the changes, each at the point where the requirement is worst. */
  const changeColumns = $derived(
    columnsOf(doc, firstCheck).map((id) => {
      const worst = host.worstOf(id);
      const at = worst ?? (sizedAt && { key: sizedAt });
      const name = checkLabelOf(shownSheet, id);
      const place = at && placeOf(at);
      return {
        ...{ id, name, place },
        title: at ? `${name} · ${place ?? 'the design point'}` : name,
        ...(several && at ? { corner: cornerOf(at.key) } : {}),
        ...(worst?.status === 'fail'
          ? { miss: checkMark('fail', words.withinAt(worst, id) !== undefined) }
          : {}),
      };
    }),
  );
  /** The rows of the choices. In a sheet that validation refuses, two can have one name, and they share
   *  a row. */
  const shownChoices = $derived([
    ...new Map(choiceKnobs(doc).map((p) => [p.name, p] as const)).values(),
  ]);
  const lengths = $derived(findableLengths(doc));
  const isLength = (name: string): boolean => lengths.has(name);

  const resultNames = $derived(
    rowLabels(host.rows?.find((r) => r.results.length)?.results.map((r) => r.name) ?? []),
  );
  /** What the change is of, and the change in percent. Undefined while the changes are of an earlier design. */
  function changeOf(key: string) {
    const { param, side, of } = askedBy(key);
    const row = host.outdated ? undefined : host.rows?.find((r) => r.param === param);
    if ('check' in of) {
      const column = changeColumns.find((c) => c.id === of.check);
      const name = escapeHtml(column?.name ?? of.check);
      const change = checkIn(row, of.check)?.[side];
      return { row, change, resultHtml: name, inTextHtml: `the ${name}`, place: column?.place };
    }
    const name = resultNames.get(of.result)?.html ?? escapeHtml(of.result);
    const change = row?.results.find((r) => r.name === of.result)?.[side];
    return { row, change, resultHtml: name, inTextHtml: name, place: placeOf({ key: sizedAt }) };
  }
  function listOf(key: string): SumList | undefined {
    const { row, change, ...head } = changeOf(key);
    const { side } = askedBy(key);
    const to = row?.[side]?.to;
    if (!row || change?.changePct === undefined || typeof to !== 'number') return undefined;
    const { param, value } = row;
    return reasonList(host.reason, {
      ...head,
      ...{ choice: paramLabelOf(doc, param), side, percent: change.changePct },
      ...(isLength(param) ? { lengths: [value, to] as const } : {}),
    });
  }
  const listLabel = (key: string): string =>
    `why ${htmlPlain(changeOf(key).resultHtml)} moves with ${paramLabelOf(doc, askedBy(key).param)}`;
</script>

{#if undecided}
  <p class="feas" data-no-changes>{CONTROL_HELP.analysisUndetermined}</p>
{/if}
<Listed
  {listOf}
  labelOf={listLabel}
  onOpen={(key) => host.explain(key === undefined ? undefined : askedBy(key))}
>
  <ChoiceTable
    {...table}
    {doc}
    choices={shownChoices}
    {isLength}
    {host}
    checks={changeColumns}
    {several}
    valueOf={(p) => (finds(p) ? (shownParam(p.name)?.value ?? NaN) : p.value)}
    notReady={undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET}
    {undecided}
  />
  {#if host.rows}
    {@const count = host.rows.find((r) => r.results.length)?.results.length}
    {#if count}
      <details class="sfold" data-all-results>
        <summary title={CONTROL_HELP.decisionsView}>All {count} results</summary>
        <DecisionsView
          rows={host.rows}
          {doc}
          {isLength}
          at={several ? inLine(conditionOf(sizedAt)) : undefined}
          outdated={host.outdated}
        />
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
</Listed>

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
