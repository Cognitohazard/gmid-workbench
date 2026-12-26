<script lang="ts">
  // The two large tabs under the title of a sheet: the design, and what its circuit can do with other numbers.
  // Each has its verdict, so both are in view on either side.
  import { sameCondition } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import CornerCount from './CornerCount.svelte';
  import type { SheetSide } from './dashboard';
  import { CONTROL_HELP, NO_POINT_TITLE } from './help';
  import type { ResultWords } from './resultWords.svelte';
  import { arrowStep } from './tabkeys';
  import type { TopologyHost } from './topologyHost.svelte';
  import { wordOf } from './verdict';
  import VerdictBadge from './VerdictBadge.svelte';
  import type { VerdictWords } from './verdictWords.svelte';

  let {
    calculation,
    words,
    verdict,
    topology,
    side,
    isNarrow,
    uid,
    onSide,
  }: {
    calculation: Calculation;
    words: ResultWords;
    verdict: VerdictWords;
    topology: TopologyHost;
    /** The side that is open. */
    side: SheetSide;
    /** Whether the tabs share a width that is too small for the count of the corners. */
    isNarrow: boolean;
    /** The id of the panel. The tab and the pane of a side are `{uid}-side-…` and `{uid}-of-…`. */
    uid: string;
    onSide: (side: SheetSide) => void;
  } = $props();

  const SIDES = ['design', 'topology'] as const;
  const { condText } = $derived(calculation);
  const { waiting, firstRun, answeredRun, nominalKey } = $derived(calculation);
  const { multi, single, holding, agg, isOld } = $derived(calculation);
  const { sheetVerdict, badgeVerdict } = $derived(calculation);
  const { isUpdating } = $derived(verdict);

  /** With only choices left to set, there is no design yet, so their count stands in place of its verdict. */
  const openText = $derived(
    !topology.open.stops && topology.open.choices ? `${topology.open.choices} open` : undefined,
  );
  /** A screen reader hears the verdict when it is final: not while the table error can change it, and not while
   *  it is of the inputs before the last change. */
  const isBusy = $derived(
    badgeVerdict === 'calculating' || (!answeredRun && calculation.busy('run')),
  );
  /** What stands beside the badge where the design is not sized at the nominal condition, or is
   *  checked at one condition only and sized at another. */
  const stamp = $derived.by((): string => {
    if (!agg.base || waiting) return '';
    const at = `sized at ${condText(agg.base)}`;
    if (holding && single) return `${at}, checked at ${condText(single)}`;
    return !multi && nominalKey && !sameCondition(agg.base, nominalKey) ? at : '';
  });

  let list = $state<HTMLElement>();
  function onKey(e: KeyboardEvent): void {
    const to = arrowStep(e, SIDES.indexOf(side), SIDES.length);
    if (to === undefined) return;
    onSide(SIDES[to]);
    void tick().then(() =>
      list?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true }),
    );
  }
</script>

<div class="sides" class:narrow={isNarrow} role="tablist" aria-label="Side" bind:this={list}>
  {#each SIDES as s (s)}
    <button
      type="button"
      role="tab"
      id="{uid}-side-{s}"
      aria-controls="{uid}-of-{s}"
      aria-selected={side === s}
      tabindex={side === s ? 0 : -1}
      data-side-tab={s}
      onclick={() => onSide(s)}
      onkeydown={onKey}
    >
      <span class="name">{s === 'design' ? 'This design' : 'This topology'}</span>
      {#if s === 'design'}
        <!-- Before the first run, the line below says that the sheet is not calculated yet. -->
        {#if firstRun}
          <span data-feasibility data-verdict="none"></span>
        {:else}
          <VerdictBadge
            verdict={badgeVerdict}
            word={openText}
            {isOld}
            {isUpdating}
            title={waiting
              ? undefined
              : sheetVerdict === 'no-operating-point'
                ? NO_POINT_TITLE
                : CONTROL_HELP.feasBadge}
            aria-busy={isBusy}
            data-feasibility
          />
          {#if stamp}<span class="sheldat" title={CONTROL_HELP.cornerBase} data-badge-stamp
              >{stamp}</span
            >{/if}
        {/if}
        {#if !isNarrow}<CornerCount {calculation} {words} />{/if}
      {:else if !firstRun}
        <VerdictBadge
          verdict={topology.verdict}
          {isOld}
          isUpdating={topology.isUpdating}
          title={CONTROL_HELP.topologyBadge}
          data-topology-verdict
        />
      {/if}
    </button>
  {/each}
</div>
<!-- What stands in a tab is part of its name, so a screen reader hears the verdict from here. -->
<span class="heard" role="status" aria-busy={isBusy}>{firstRun ? '' : wordOf(badgeVerdict)}</span>

<style>
  .sides {
    display: flex;
    gap: 0.375rem;
    margin-top: var(--s-1);
    border-bottom: 1px solid var(--rule);
  }
  button {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) 0.625rem;
    min-width: 0;
    margin-bottom: -1px;
    padding: 0.4375rem 0.875rem;
    font: var(--t-row);
    font-size: calc(0.9375rem * var(--text-scale));
    text-align: left;
    color: var(--muted);
    background: var(--sunk);
    border: 1px solid var(--rule);
    border-radius: 6px 6px 0 0;
    cursor: pointer;
  }
  button[aria-selected='true'] {
    color: var(--ink);
    font-weight: 650;
    background: var(--bg);
    border-top: 2px solid var(--ink);
    border-bottom-color: var(--bg);
  }
  button:focus-visible {
    outline-offset: -2px;
  }
  /* The badge stands under the name, and the two tabs share the width. */
  .narrow button {
    flex: 1;
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    padding: 0.375rem 0.5rem;
  }
  .heard {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
