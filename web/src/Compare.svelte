<script lang="ts" module>
  import type { sheetFile } from '@gmid/mostab-core';

  /** Another sheet that is open on the bench. */
  export interface OpenSheet {
    readonly id: string;
    readonly title: string;
    readonly pair: sheetFile.Pair;
  }
</script>

<script lang="ts">
  // Two designs side by side: what differs between them, and then the results of both. The other design is
  // the one before the last change, another design of the sheet, or another open sheet. It is calculated here
  // while the panel is open, with the tables that are loaded now and at the conditions of the present sheet.
  import { tick } from 'svelte';
  import { VERDICT_WORDS, selectionRun, type ConditionRun } from '@gmid/mostab-core';
  import AskInPlace from './AskInPlace.svelte';
  import { EXAMPLE, pairOf, shownTitle, type DesignList } from './designs';
  import { differenceRows, differsHtml, isEvaluatedDifferently } from './differences';
  import Differences from './Differences.svelte';
  import {
    calculatedDesign,
    countedDesign,
    pairedConditions,
    primaryFor,
    resultRows,
    widthRows,
    type Design,
    type ResultCell,
    type ResultRow,
  } from './designresults';
  import { devicePdk, type Bench } from './families';
  import { MARKS, type CountedFile, type FileRows } from './filerows';
  import { escapeHtml } from './labels';
  import QuantityPicker from './QuantityPicker.svelte';
  import { SheetEvaluator } from './sheetEvaluator.svelte';
  import { solverSettings } from './solver.svelte';
  import { LOOK } from './verdict';

  let {
    counted,
    rows,
    runs,
    isCalculating,
    before,
    designs,
    sheets,
    bench,
    onDelete,
    onNetlist,
  }: {
    /** The present design: its sheet, its rows, and its last calculation. */
    counted: CountedFile;
    rows: FileRows;
    /** The runs of the present design as it is now. Empty while there are none. */
    runs: readonly ConditionRun[];
    /** Whether the present design is being calculated. */
    isCalculating: boolean;
    /** The design before the last change. */
    before?: sheetFile.Pair;
    /** The designs of the sheet. The open one is the present design. */
    designs: DesignList;
    sheets: readonly OpenSheet[];
    bench: Bench;
    /** Deletes the design with this id. */
    onDelete: (id: string) => void;
    /** Opens the comparison with a netlist. Absent where there is no circuit to compare. */
    onNetlist?: () => void;
  } = $props();

  // ── What the present design can stand beside
  interface Choice {
    readonly value: string;
    /** The name of the design, in the list and over its column. */
    readonly name: string;
    readonly pair: sheetFile.Pair;
    /** The id of a design of the designer, which can be deleted. */
    readonly own?: string;
    /** Whether it is another circuit, with equations of its own. */
    readonly isOther?: boolean;
  }
  const NETLIST = 'netlist';
  const choices = $derived<Choice[]>([
    ...(before ? [{ value: 'before', name: 'before the last change', pair: before }] : []),
    ...designs.list
      .filter(({ id }) => id !== designs.open)
      .map((d) => ({
        value: `design.${d.id}`,
        name: shownTitle(d.design.title),
        pair: pairOf(designs, d),
        ...(d.id === EXAMPLE ? {} : { own: d.id }),
      })),
    ...sheets.map(({ id, title, pair }) => ({
      value: `sheet.${id}`,
      name: title,
      pair,
      isOther: true,
    })),
  ]);
  /** The design that the designer made last, or the one before the last change where there is none. The example
   *  comes only after everything else. */
  const first = (): Choice | undefined =>
    choices.findLast((c) => c.own) ?? choices.find((c) => c.value !== `design.${EXAMPLE}`);
  let chosen = $state(first()?.value);
  const choice = $derived(choices.find((c) => c.value === chosen) ?? first() ?? choices[0]);
  const options = $derived([
    ...choices.map(({ value, name, pair, isOther }, i) => {
      return {
        value,
        label: name,
        nameHtml: escapeHtml(name),
        detailHtml: isOther ? 'open sheet' : differsHtml(pair, counted.pair),
        isApart: isOther && i > 0 && !choices[i - 1].isOther,
      };
    }),
    ...(onNetlist
      ? [
          {
            ...{ value: NETLIST, label: '', nameHtml: 'a netlist…' },
            isApart: choices.length > 0,
          },
        ]
      : []),
  ]);
  /** The id of the design that the panel asks about before it deletes it. */
  let asksAbout = $state<string>();
  let link = $state<HTMLElement>();
  /** Leaves the design where it is, and gives the cursor back to `delete`. */
  async function stay(): Promise<void> {
    asksAbout = undefined;
    await tick();
    link?.focus();
  }
  function pick(value: string): void {
    asksAbout = undefined;
    if (value === NETLIST) onNetlist?.();
    else chosen = value;
  }

  // ── The calculation of the other design. It ends with the panel.
  const evaluator = new SheetEvaluator('job');
  $effect(() => () => evaluator.dispose());
  const pair = $derived(choice && ($state.snapshot(choice.pair) as sheetFile.Pair));
  const other = $derived(pair && countedDesign(pair));
  const present = $derived(bench.primary);
  /** The device that names the process of each of the two, the other design first. */
  const processes = $derived(
    present && pair
      ? [pair, counted.pair].map((p) => primaryFor(p, present, bench.deviceOf))
      : undefined,
  );
  const isOneProcess = $derived(!processes || devicePdk(processes[0]) === devicePdk(processes[1]));
  const primary = $derived(isOneProcess ? present : processes![0]);
  const paired = $derived(
    present && primary && primary !== present
      ? pairedConditions(
          selectionRun(present, counted.lines, bench.corners),
          bench.corners,
          present,
          primary,
        )
      : undefined,
  );
  const asked = $derived(
    primary && other
      ? selectionRun(primary, other.counted.lines, paired?.selection ?? bench.corners)
      : undefined,
  );
  /** Everything that the calculation reads. It is a new object when any of it changes, so an answer to
   *  this object is about the inputs as they are now. */
  const asking = $derived({
    asked,
    primary,
    settings: solverSettings(),
    tables: bench.revision,
  });
  let answer = $state.raw<{ readonly to: unknown; readonly runs: readonly ConditionRun[] }>();
  $effect(() => {
    const to = asking;
    if (!to.asked?.keys.length || !to.primary) {
      evaluator.cancel('run');
      return;
    }
    const { doc, keys, base } = to.asked;
    evaluator.request(
      { kind: 'run', doc, keys: [...keys], ...(base ? { base } : {}), settings: to.settings },
      { bench, primary: to.primary, about: to },
      (runs, from) => (answer = { to: from.about, runs }),
      () => (answer = { to, runs: [] }),
    );
  });
  /** The runs of the other design. Undefined while they are calculated. */
  const otherRuns = $derived(
    !asked?.keys.length ? [] : answer?.to === asking ? answer.runs : undefined,
  );

  // ── The two columns
  const one = $derived<Design | undefined>(
    other && calculatedDesign(other, otherRuns ?? [], primary),
  );
  const now = $derived(
    calculatedDesign(
      { counted, rows },
      paired ? runs.filter((r) => paired.isPaired(r.key)) : runs,
      present,
    ),
  );
  /** Whether each of the two is being calculated. The two columns then stand at different conditions, or
   *  one of them at an earlier change, so no row has a difference. */
  const waits = $derived([otherRuns === undefined, isCalculating] as const);
  // What each column had before that. It stays in grey until the new numbers are there.
  let lastOne: { readonly of: string; readonly design: Design } | undefined;
  let lastNow: Design | undefined;
  const shownOne = $derived.by(() => {
    if (!one || !choice) return undefined;
    if (waits[0]) return lastOne?.of === choice.value ? lastOne.design : one;
    lastOne = { of: choice.value, design: one };
    return one;
  });
  const shownNow = $derived.by(() => {
    if (waits[1]) return lastNow ?? now;
    if (now.result) lastNow = now;
    return now;
  });
  const heads = $derived.by((): [string, string] => {
    const names = [choice?.name ?? '', choice?.isOther ? counted.file.title : 'now'];
    const [a, b] = names.map((name, i) => {
      const pdk = isOneProcess ? '' : devicePdk(processes![i]);
      return pdk ? `${name}, ${pdk}` : name;
    });
    return [a, b];
  });
  const differences = $derived(pair && !choice?.isOther ? differenceRows(pair, counted.pair) : []);
  const groups = $derived([
    { title: 'evaluated differently', rows: differences.filter(isEvaluatedDifferently) },
    { title: 'choices', rows: differences.filter((row) => !isEvaluatedDifferently(row)) },
  ]);
  let hasWidths = $state(false);
</script>

{#snippet verdict({ verdict: word }: Design, isWaiting: boolean)}
  <span class="cell" role="cell">
    {#if isWaiting}<span class="none" role="status">calculating</span>
    {:else if word}<strong class={LOOK[word].cls} data-word>{VERDICT_WORDS[word]}</strong>
    {:else}<span class="none">{VERDICT_WORDS['not-calculated']}</span>{/if}
  </span>
{/snippet}

{#snippet value(cell: ResultCell, isWaiting: boolean)}
  <span
    class="cell"
    role="cell"
    title={!isWaiting && 'at' in cell && cell.at ? `worst at ${cell.at}` : undefined}
  >
    {#if 'missing' in cell}
      <!-- While the design is calculated, its verdict says so. -->
      {#if !isWaiting || cell.missing === 'not asked'}<span class="none">{cell.missing}</span>{/if}
    {:else}
      <span class="said" class:old={isWaiting}>
        {#if cell.status && !isWaiting}
          {@const [look, glyph, words] = MARKS[cell.status]}
          <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
        {/if}
        <span class="number">{@html cell.html}</span>
      </span>
    {/if}
    {#if cell.limitHtml}<span class="limit">{@html cell.limitHtml}</span>{/if}
  </span>
{/snippet}

{#snippet result(row: ResultRow)}
  <div class="row" role="row" data-result>
    <span class="name" role="rowheader"
      >{@html row.nameHtml}
      {#if row.limitHtml}<span class="limit">{@html row.limitHtml}</span>{/if}</span
    >
    {@render value(row.one, waits[0])}
    {@render value(row.other, waits[1])}
    <span class="difference" role="cell">{waits[0] || waits[1] ? '' : row.difference}</span>
  </div>
{/snippet}

<div class="compare" data-compare-panel>
  <div class="with">
    <span class="label">Compare with</span>
    <QuantityPicker
      value={choice?.value ?? ''}
      {options}
      heading="Compare with"
      placeholder="choose a design"
      isWide
      hasCustom={false}
      onPick={pick}
    />
  </div>
  {#if !choice}
    <p class="none">The sheet has no other design, and no change to compare with.</p>
  {:else if shownOne}
    <div class="table" role="table" aria-label="{heads[0]} and {heads[1]}">
      <div class="row heads" role="row">
        <span role="columnheader"></span>
        <span role="columnheader">{heads[0]}</span>
        <span role="columnheader">{heads[1]}</span>
        <span role="columnheader">difference</span>
      </div>
      {#if choice.isOther}
        <div class="own" data-own-equations>
          <span>evaluated differently</span><span>each sheet has its own equations</span>
        </div>
      {:else if differences.length}<Differences {groups} {heads} />
      {:else}<p class="none" data-no-difference>no difference</p>{/if}
      <div class="row" role="row" data-verdicts>
        <span class="name" role="rowheader">Verdict</span>
        {@render verdict(shownOne, waits[0])}
        {@render verdict(shownNow, waits[1])}
        <span role="cell"></span>
      </div>
      <div class="title" role="row">
        <span role="columnheader">results, each at its worst point</span>
      </div>
      {#each resultRows(shownOne, shownNow, !choice.isOther) as row, i (i)}{@render result(
          row,
        )}{/each}
      {#if !choice.isOther}
        <details class="widths" bind:open={hasWidths} data-widths>
          <summary>widths</summary>
          {#if hasWidths}{#each widthRows(shownOne, shownNow) as row (row.nameHtml)}{@render result(
                row,
              )}{/each}{/if}
        </details>
      {/if}
    </div>
    {#if paired?.leftOut.length}
      <p class="none" data-left-out>
        Not compared at {paired.leftOut.join(', ')}, because only one of the two processes has it.
      </p>
    {/if}
    {#if choice.own}
      {@const { own, name } = choice}
      <div class="acts">
        {#if asksAbout === own}
          <AskInPlace
            text={`Delete ${name}?`}
            act="Delete"
            onAct={() => {
              asksAbout = undefined;
              onDelete(own);
            }}
            onCancel={() => void stay()}
          />
        {:else}
          <button type="button" class="link" bind:this={link} onclick={() => (asksAbout = own)}
            >delete</button
          >
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .compare {
    /* The columns of every row in the panel: the name, the two designs and the difference. */
    --two-columns: minmax(0, 1fr) 7.25rem 7.25rem 4.5rem;
    --two-gap: var(--s-2);
    container-type: inline-size;
    padding: var(--s-3);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 14px var(--shadow);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .with {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .label,
  .none,
  .limit,
  .difference,
  .title,
  .own,
  .heads,
  .old {
    color: var(--muted);
  }
  .row {
    display: grid;
    grid-template-columns: var(--two-columns);
    column-gap: var(--two-gap);
    align-items: center;
    min-height: 1.75rem;
    padding: var(--s-0) 0;
    border-top: 1px solid var(--rule);
  }
  .heads {
    align-items: end;
    margin-top: var(--s-1);
    font: var(--t-note);
    text-align: right;
    border-top: 0;
    border-bottom: 1px solid var(--rule);
  }
  .heads span {
    overflow-wrap: anywhere;
  }
  .title,
  .own {
    padding-top: var(--s-2);
    font: var(--t-note);
    border-top: 1px solid var(--rule);
  }
  .title + .row {
    border-top: 0;
  }
  .own {
    display: flex;
    justify-content: space-between;
    gap: var(--s-2);
    padding-bottom: var(--s-1);
    border-top: 0;
  }
  .own + .row {
    border-top: 0;
  }
  .name {
    overflow-wrap: anywhere;
  }
  .cell {
    text-align: right;
  }
  .number,
  .difference {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .difference {
    text-align: right;
  }
  .cell .limit {
    display: block;
    font: var(--t-note);
  }
  .said {
    display: inline-flex;
    gap: var(--s-1);
    align-items: baseline;
  }
  .g.ok,
  .v-ok {
    color: var(--ok);
  }
  .g.near {
    color: var(--near);
  }
  .g.fail,
  .v-fail,
  .v-proved {
    color: var(--fail);
  }
  .v-open {
    color: var(--und);
  }
  strong {
    padding: 0;
    font-weight: 650;
    background: none;
    border: 0;
  }
  strong::first-letter {
    text-transform: capitalize;
  }
  p {
    margin: var(--s-2) 0;
  }
  .widths {
    padding: var(--s-1) 0;
    border-top: 1px solid var(--rule);
  }
  .widths > summary {
    color: var(--muted);
    cursor: pointer;
  }
  .acts {
    margin-top: var(--s-2);
  }
  .link {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }

  /* On a phone the limit stands under the name, and the columns are closer. */
  @container (width < 26rem) {
    .table {
      --two-columns: minmax(0, 1fr) 6.125rem 6.125rem 4rem;
      --two-gap: var(--s-1);
    }
    .label {
      display: none;
    }
    .name .limit {
      display: block;
      font: var(--t-note);
    }
  }
</style>
