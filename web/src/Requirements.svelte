<script lang="ts">
  // The requirements of a sheet file. Each one has a row with its limit, its result and its margin, and
  // the empty line at the end takes a new one. The sign of a requirement opens the list of the signs, which
  // leads to its text too.
  import { sheetFile, VERDICT_WORDS, WITHHELD_NAME, type CheckOp } from '@gmid/mostab-core';
  import { tick, type Snippet } from 'svelte';
  import FileValue from './FileValue.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import { idOf, type FieldView } from './filefields';
  import {
    INSTEAD,
    MARKS,
    SIGNS,
    SIGN_WORDS,
    firstNames,
    lineValue,
    type CountedFile,
    type FileRows,
    type RequirementPoint,
    type RequirementResult,
    type RequirementRow,
    type ShownValue,
  } from './filerows';
  import { notesText } from './rownotes';
  import type { ResultFor } from './filevalues';
  import { escapeHtml, htmlPlain } from './labels';
  import QuantityPicker from './QuantityPicker.svelte';
  import SheetLine from './SheetLine.svelte';
  import { sheetNames, type NumberFor } from './sheetnames';

  let {
    counted,
    rows,
    field,
    under,
    below,
    authorNotes,
    numberFor,
    resultFor,
    onChange,
    onGo,
  }: {
    counted: CountedFile;
    rows: FileRows;
    /** Shows a field of the file. */
    field: Snippet<[FieldView, { hint?: string; whyOff?: string }?]>;
    /** Shows what stands under the row of a field: its range and its messages. */
    under: Snippet<[FieldView]>;
    /** Shows the message that stands at a row, by its id. */
    below: Snippet<[string]>;
    /** Shows what the author of the sheet wrote about a row, by its id. */
    authorNotes: Snippet<[string]>;
    numberFor: NumberFor;
    resultFor: ResultFor;
    /** Makes a change, or gives the reason why it is refused. */
    onChange: (change: sheetFile.Change) => string | undefined;
    /** Brings a field or a row into view, by its id. */
    onGo: (id: string) => void;
  } = $props();

  const NEW = 'new.requirement';
  const names = $derived(sheetNames(counted.file, rows.reader, 'requirement', numberFor));
  let root = $state<HTMLElement>();
  /** The id of the row whose text is open. */
  let open = $state<string>();

  async function focus(id: string): Promise<void> {
    await tick();
    root?.querySelector<HTMLElement>(`[data-field="${CSS.escape(id)}"]`)?.focus();
  }

  /** The cursor stays at a line with a mistake. After a new line it goes to the next new one, and after
   *  a changed one to the sign that opened it. */
  function goOn(id: string, line: string | undefined): void {
    const wrong = rows.requirements.find((row) => row.isWrong && row.line === line);
    if (wrong) void focus(lineId(wrong));
    else void focus(id === NEW || line === undefined ? NEW : id);
  }

  const lineId = (row: RequirementRow): string => `${idOf(row.path)}.line`;

  const EDIT = 'line';
  const SIGN_OPTIONS = [
    ...Object.entries(SIGN_WORDS).map(([value, meaning]) => ({
      ...{ value, meaning, label: meaning },
      nameHtml: escapeHtml(SIGNS[value]),
    })),
    {
      ...{ value: EDIT, meaning: 'edit the line', label: 'edit the line', nameHtml: '' },
      ...{ isApart: true, isAction: true },
    },
  ];
  function pickSign(row: RequirementRow, to: string): void {
    if (to === EDIT) open = lineId(row);
    else if (to !== row.sign?.op)
      onChange(sheetFile.setSign(counted.pair, row.path, to as CheckOp));
  }

  /** Whether a point misses a requirement: not, by less than its table error, or by more. */
  const missOf = ({ status }: RequirementPoint): number =>
    status === 'fail' ? 2 : status === 'borderline' ? 1 : 0;

  /** The point that decides about a requirement. A requirement that fails only away from the design point
   *  shows the point where it is worst, so no cross stands beside a value that is good. One that has no number
   *  at a point, and fails at no other one, is not known to hold. */
  function shownPoint({ atDesign, worst, withoutHtml }: RequirementResult) {
    const isElsewhere = worst !== undefined && missOf(worst) > missOf(atDesign);
    const point = isElsewhere ? worst : atDesign;
    return { point, isElsewhere, isOpen: withoutHtml.length > 0 && point.status !== 'fail' };
  }
  /** Whether a value that misses its exact limit is worth a ≥ or a ≤ in place of the =. */
  const hasInstead = ({ tolerance }: RequirementRow, point?: RequirementPoint): boolean =>
    !!tolerance && !tolerance.isStated && point?.status === 'fail';
</script>

{#snippet elsewhere(whereHtml: string, what: string, own: ShownValue)}
  <span class="note" data-worst
    >at {@html whereHtml}<span class="own"
      ><FileValue {what} value={own} isNext isInText /> at the design point</span
    ></span
  >
{/snippet}

<div bind:this={root} class="rows">
  {#if rows.requirements.some((row) => row.kind)}<p class="heads" aria-hidden="true">
      critical
    </p>{/if}
  {#each rows.requirements as row (idOf(row.path))}
    {@const id = idOf(row.path)}
    {#if row.line !== undefined && (row.isWrong || open === lineId(row))}
      <div class="row" data-row={id}>
        <SheetLine
          pair={counted.pair}
          reader={rows.reader}
          kind="requirement"
          text={row.line}
          row={row.path}
          id={lineId(row)}
          {names}
          label="requirement on {row.of}"
          grabFocus={open === lineId(row)}
          {onChange}
          onLeave={() => (open = undefined)}
          onAccepted={(line) => goOn(lineId(row), line)}
        />
        {@render below(id)}
        {@render authorNotes(id)}
      </div>
    {:else}
      {@const given = resultFor(row)}
      {@const result = given && 'atDesign' in given ? given : undefined}
      {@const value = given && !('atDesign' in given) ? given : undefined}
      {@const shown = result && shownPoint(result)}
      {@const missed = value && 'why' in value && value.isMissed ? value : undefined}
      {@const note = notesText(rows.authorNotes.get(id))}
      {@const word = htmlPlain(row.nameHtml)}
      <div class="row requirement" data-row={id}>
        {#if shown?.isOpen}
          <span class="g und" role="img" aria-label="not known at every corner">?</span>
        {:else if shown}
          {@const [look, glyph, words] = MARKS[shown.point.status]}
          <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
        {:else if missed}
          {@const [look, glyph, words] = MARKS[missed.isNear ? 'borderline' : 'fail']}
          <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
        {:else}<span class="g und" role="img" aria-label={VERDICT_WORDS['not-calculated']}>?</span
          >{/if}
        <span class="name" title={note}
          >{#if row.givenBy}<button
              type="button"
              class="link"
              title={note ?? `Go to what gives ${row.of}`}
              onclick={() => onGo(row.givenBy!)}>{@html row.nameHtml}</button
            >{:else}{@html row.nameHtml}{/if}</span
        >
        <span class="limit" class:equal={row.tolerance}>
          {#if row.sign}<QuantityPicker
              value={row.sign.op}
              options={SIGN_OPTIONS}
              name="sign of {word}: {SIGN_WORDS[row.sign.op]}"
              title="change {word}"
              id={lineId(row)}
              hasCustom={false}
              onPick={(to) => pickSign(row, to)}
            />{:else if row.line !== undefined}<button
              type="button"
              class="link sign"
              data-field={lineId(row)}
              title="change {word}"
              aria-label="change {word}"
              onclick={() => (open = lineId(row))}>{row.op}</button
            >{:else}<span class="sign">{row.op}</span>{/if}
          {@render field(row.field)}
          {#if row.tolerance}{@const { field: within, hint, isOfZero } = row.tolerance}<span
              class="tolerance"
              >± {@render field(within, {
                hint: isOfZero ? undefined : hint,
                whyOff: isOfZero ? 'A percentage of 0 has no size.' : undefined,
              })}</span
            >{/if}
        </span>
        <span class="value"
          ><FileValue
            what={row.nameHtml}
            value={shown
              ? {
                  html: shown.point.valueHtml,
                  mark: shown.point.mark,
                  list: shown.point.valueList,
                }
              : lineValue(row.of, row.waitsFor, value)}
          /></span
        >
        <span
          class="margin"
          class:neg={shown?.point.status === 'fail'}
          class:near={shown?.point.status === 'borderline'}
          >{#if shown?.point.marginHtml}<FileValue
              what="margin of {row.nameHtml}"
              value={{ html: shown.point.marginHtml, list: shown.point.marginList }}
              isNext={shown.point.valueList !== undefined}
            />{/if}</span
        >
        {#if row.kind}
          {@const { path, isCritical } = row.kind}
          <label class="critical" title="critical"
            ><input
              type="checkbox"
              checked={isCritical}
              aria-label="{word} is critical"
              onchange={(e) =>
                onChange(
                  sheetFile.setKey(
                    counted.pair,
                    path,
                    e.currentTarget.checked ? 'critical' : 'advisory',
                  ),
                )}
            /></label
          >
        {/if}
        {#if shown?.point.partHtml}
          <span class="note" data-part>{@html shown.point.partHtml} has the least</span>
        {/if}
        {#if shown?.point.besideHtml && !shown.isElsewhere}
          <span class="note" data-beside>at {@html shown.point.besideHtml}</span>
        {/if}
        {#if shown?.isElsewhere}
          {@render elsewhere(result!.worst!.whereHtml, row.nameHtml, {
            html: result!.atDesign.valueHtml,
            list: result!.atDesign.valueList,
          })}
        {:else if missed?.elsewhere}
          {@render elsewhere(missed.elsewhere.whereHtml, row.nameHtml, missed.elsewhere.own)}
        {:else if result?.worst}
          <span
            class="note"
            class:neg={result.worst.status === 'fail'}
            class:near={result.worst.status === 'borderline'}
            data-worst
            ><span
              >worst <FileValue
                what="worst margin of {row.nameHtml}"
                value={{ html: result.worst.marginHtml, list: result.worst.marginList }}
                isNext
                isInText
              />
              at {@html result.worst.whereHtml}</span
            ></span
          >
        {/if}
        {#if result?.withoutHtml.length}
          <span class="note" data-without title={result.withoutHtml.map(htmlPlain).join(', ')}
            >{WITHHELD_NAME} at {@html firstNames(result.withoutHtml, 1)}</span
          >
        {/if}
        {#if row.sign && hasInstead(row, shown?.point)}
          <span class="instead" data-instead
            >{#each INSTEAD as op (op)}<button
                type="button"
                class="btn"
                onclick={() => {
                  pickSign(row, op);
                  void focus(lineId(row));
                }}>{SIGN_WORDS[op]} {row.sign.limit}</button
              >{/each}</span
          >
        {/if}
        {#if shown?.point.within}
          {@const { margin, error, past } = shown.point.within}
          <span class="note" data-within-error
            >{past === undefined
              ? `margin ${margin} is within its table error of ${error}`
              : `${past} · table error ${error}`}</span
          >
        {/if}
        {#if shown}<div class="reason"><ErrorReason mark={shown.point.mark} /></div>{/if}
        {@render under(row.field)}
        {#if row.tolerance}{@render below(row.tolerance.field.id)}{/if}
        {#if row.field.id !== id}{@render below(id)}{/if}
      </div>
    {/if}
  {/each}
  <div class="new">
    <SheetLine
      pair={counted.pair}
      reader={rows.reader}
      kind="requirement"
      id={NEW}
      {names}
      label="new requirement"
      example="gain >= 40 dB"
      {onChange}
      onAccepted={(line) => goOn(NEW, line)}
    />
  </div>
</div>

<style>
  /* The rows share their columns, so the signs, the results and the margins stand under each other. */
  .rows {
    display: grid;
    grid-template-columns:
      1rem minmax(3rem, 1fr) auto minmax(4.5rem, 1fr) minmax(3.75rem, auto)
      1.5rem;
    column-gap: var(--s-2);
  }
  .heads,
  .row,
  .new {
    grid-column: 1 / -1;
  }
  .heads {
    margin: 0;
    font: var(--t-note);
    text-align: right;
    color: var(--muted);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-height: 1.75rem;
    padding: var(--s-0) 0;
    border-top: 1px solid var(--rule);
  }
  .requirement {
    display: grid;
    grid-template-columns: subgrid;
  }
  .row:first-child {
    border-top: 0;
  }
  .link {
    padding: 0;
    font: inherit;
    text-align: left;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
    /* Below the descenders, so an underscore in a name stays visible. */
    text-underline-offset: 0.3em;
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .limit {
    display: grid;
    /* The fields stand under each other, also beside a long unit. */
    grid-template-columns: 2.75rem 8.25rem;
    align-items: center;
  }
  .limit :global(.qtrigger) {
    height: var(--h-field);
  }
  /* The field of a = is shorter, because its tolerance stands beside it. */
  .limit.equal {
    grid-template-columns: 2.75rem auto 1fr;
    --field-width: 3.75rem;
  }
  .tolerance {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    margin-left: var(--s-1);
    --field-width: 3.5rem;
  }
  .instead {
    grid-column: 3 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    padding: var(--s-0) 0;
  }
  /* The sign is the only way to the text of a requirement, so it is as large as a field. */
  .sign {
    min-width: 2.375rem;
    height: var(--h-field);
    line-height: var(--h-field);
    text-align: center;
  }
  .value,
  .margin {
    text-align: right;
  }
  .margin {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
    color: var(--muted);
  }
  .margin.neg,
  .note.neg {
    color: var(--fail);
  }
  .margin.near,
  .note.near {
    color: var(--near);
  }
  .reason {
    grid-column: 2 / -1;
  }
  .critical {
    justify-self: end;
    line-height: 1;
  }
  .critical input {
    margin: 0;
  }
  .note {
    grid-column: 2 / 6;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    column-gap: var(--s-3);
    font-size: calc(0.75rem * var(--text-scale));
    text-align: right;
    color: var(--muted);
  }
  .new {
    display: flex;
    flex-wrap: wrap;
    margin-top: var(--s-2);
  }

  /* On a phone the result and its margin stand under the name and the limit. */
  @container (width < 30rem) {
    .rows {
      grid-template-columns: 1rem minmax(0, 1fr) auto 2.5rem;
    }
    .limit {
      grid-template-columns: 2.75rem auto;
    }
    .requirement .value {
      grid-area: 2 / 2;
      text-align: left;
    }
    .requirement .margin {
      grid-area: 2 / 3;
    }
    /* A finger needs room around the box, or it hits the field beside it. */
    .requirement .critical {
      grid-area: 1 / 4;
      justify-self: stretch;
      padding: var(--s-2) 0;
      text-align: right;
    }
    .requirement .note {
      grid-column: 2 / 4;
    }
  }
</style>
