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
  import { selectionRun, type ConditionRun } from '@gmid/mostab-core';
  import AskInPlace from './AskInPlace.svelte';
  import { EXAMPLE, pairOf, shownTitle, type DesignList } from './designs';
  import { differenceRows, differsHtml, isEvaluatedDifferently } from './differences';
  import Differences from './Differences.svelte';
  import type { ErrorHost } from './errorHost.svelte';
  import { calculatedDesign, lastCalculated, pairedConditions, primaryFor } from './designresults';
  import DesignTable from './DesignTable.svelte';
  import { devicePdk, type Bench } from './families';
  import type { CountedFile, FileRows } from './filerows';
  import { escapeHtml } from './labels';
  import { otherDesign } from './otherDesign.svelte';
  import QuantityPicker from './QuantityPicker.svelte';

  let {
    counted,
    rows,
    runs,
    errors,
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
    /** The errors of the table in the present design. */
    errors: Pick<ErrorHost, 'check'>;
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

  // ── The calculation of the other design
  const pair = $derived(choice && ($state.snapshot(choice.pair) as sheetFile.Pair));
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
  const other = otherDesign({
    pair: () => pair,
    primary: () => primary,
    corners: () => paired?.selection ?? bench.corners,
    bench: () => bench,
  });

  // ── The two columns
  const now = $derived(
    calculatedDesign(
      { counted, rows },
      paired ? runs.filter((r) => paired.isPaired(r.key)) : runs,
      present,
      bench.isClosed,
      errors,
    ),
  );
  /** Whether each of the two is being calculated. The two columns then stand at different conditions, or
   *  one of them at an earlier change, so no row has a difference. */
  const waits = $derived([other.isCalculating, isCalculating] as const);
  const [keptOne, keptNow] = [lastCalculated(), lastCalculated()];
  const shownOne = $derived(
    other.design && choice && keptOne(other.design, waits[0], choice.value),
  );
  const shownNow = $derived(keptNow(now, waits[1]));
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
</script>

<div class="designs-panel" data-compare-panel>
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
    <DesignTable
      designs={[shownOne, shownNow]}
      {heads}
      {waits}
      isOneSheet={!choice.isOther}
      hasWidths={!choice.isOther}
    >
      {#if choice.isOther}
        <div class="own" data-own-equations>
          <span>evaluated differently</span><span>each sheet has its own equations</span>
        </div>
      {:else if differences.length}<Differences {groups} {heads} />
      {:else}<p class="none" data-no-difference>no difference</p>{/if}
    </DesignTable>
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
  .with {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .label,
  .none,
  .own {
    color: var(--muted);
  }
  .own {
    display: flex;
    justify-content: space-between;
    gap: var(--s-2);
    padding-top: var(--s-2);
    padding-bottom: var(--s-1);
    font: var(--t-note);
  }
  p {
    margin: var(--s-2) 0;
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

  @container (width < 26rem) {
    .label {
      display: none;
    }
  }
</style>
