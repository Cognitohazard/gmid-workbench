<script lang="ts">
  // The open design beside the same design with a whole number of fingers in each transistor: the fingers, the
  // verdict and each requirement. Nothing changes until the designer uses the whole numbers.
  import type { ConditionRun, sheetFile } from '@gmid/mostab-core';
  import { calculatedDesign, lastCalculated } from './designresults';
  import DesignRow from './DesignRow.svelte';
  import DesignTable from './DesignTable.svelte';
  import { disabledWhy } from './disabled';
  import type { ErrorHost } from './errorHost.svelte';
  import type { Bench } from './families';
  import type { CountedFile, FileRows } from './filerows';
  import { otherDesign } from './otherDesign.svelte';
  import { fingerSections } from './wholerows';

  let {
    fingers,
    counted,
    rows,
    runs,
    errors,
    isCalculating,
    bench,
    onUse,
    onCancel,
  }: {
    /** The fingers of the open design, from its last calculation. */
    fingers: sheetFile.WholeFingers;
    /** The open design: its sheet, its rows, and its last calculation. */
    counted: CountedFile;
    rows: FileRows;
    /** The runs of the open design as it is now. Empty while there are none. */
    runs: readonly ConditionRun[];
    /** The errors of the table in the open design. */
    errors: Pick<ErrorHost, 'check'>;
    /** Whether the open design is being calculated. */
    isCalculating: boolean;
    bench: Bench;
    onUse: (change: sheetFile.Change) => void;
    onCancel: () => void;
  } = $props();

  const { change } = $derived(fingers);
  const pair = $derived(change && 'pair' in change ? change.pair : undefined);
  const refused = $derived(change && 'refused' in change ? change.refused : undefined);
  const whole = otherDesign({
    pair: () => pair,
    primary: () => bench.primary,
    corners: () => bench.corners,
    bench: () => bench,
  });
  const now = $derived(
    calculatedDesign({ counted, rows }, runs, bench.primary, bench.isClosed, errors),
  );
  /** Whether each of the two is being calculated. The whole numbers follow from the open design, so they wait
   *  for it too. */
  const waits = $derived([isCalculating, isCalculating || whole.isCalculating] as const);
  const [keptNow, keptWhole] = [lastCalculated(), lastCalculated()];
  const shownNow = $derived(keptNow(now, waits[0]));
  const shownWhole = $derived(whole.design && keptWhole(whole.design, waits[1]));
  const ofFingers = $derived([isCalculating, isCalculating] as const);
  const waiting = $derived(isCalculating ? 'The design is being calculated.' : undefined);
</script>

<div class="designs-panel" role="group" aria-label="Use whole fingers" data-whole-fingers>
  {#if shownWhole}
    <DesignTable designs={[shownNow, shownWhole]} heads={['now', 'whole fingers']} {waits}>
      {#each fingerSections(fingers) as { title, groups } (title)}
        <div class="section" role="rowgroup">
          <div class="title" role="row"><span role="columnheader">{title}</span></div>
          {#each groups as group, i (i)}
            {#each group.rows as row (row.nameHtml)}<DesignRow {row} waits={ofFingers} />{/each}
            {#each group.ratios as text (text)}<p class="ratio" data-ratio>{text}</p>{/each}
          {/each}
        </div>
      {/each}
    </DesignTable>
  {/if}
  {#if refused}<p class="refused" role="alert">{refused}</p>{/if}
  <div class="acts">
    {#if pair}<button
        type="button"
        class="btn primary"
        title={waiting}
        use:disabledWhy={{ reason: waiting, inline: true }}
        onclick={() => onUse(change!)}
        data-use-whole>Use whole fingers</button
      >{/if}
    <button type="button" class="btn quiet" onclick={onCancel}>Cancel</button>
  </div>
</div>

<style>
  .title,
  .ratio {
    font: var(--t-note);
    color: var(--muted);
  }
  .title {
    padding-top: var(--s-2);
  }
  .title + :global(.row) {
    border-top: 0;
  }
  .ratio {
    margin: 0 0 var(--s-1);
  }
  .refused {
    margin: 0;
    color: var(--fail);
  }
  .acts {
    display: flex;
    gap: var(--s-2);
    margin-top: var(--s-3);
  }
</style>
