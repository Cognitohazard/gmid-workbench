<script lang="ts">
  // What the result on the screen rests on: the imposed values, the solver settings, the wiring, the condition,
  // the noise model and the currents of the imposed voltages.

  import {
    DEFAULT_SETTINGS,
    formatQuantity,
    UNIT_SPACE,
    fallbackSentences,
    noiseSourcesIn,
    describe as describeItem,
    findingLines,
  } from '@gmid/mostab-core';
  import { noiseLine } from './approx';
  import type { Calculation } from './calculationHost.svelte';
  import { CONTROL_HELP, SOLVER_HELP } from './help';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import { NetlistCompare } from './netlistcompare.svelte';
  import { ERROR_UNKNOWN, type ResultNotes } from './resultNotes.svelte';
  import { itemAt, distinct } from './resultWords.svelte';
  import { changedSolverSettings, settingText, solverSettings } from './solver.svelte';
  import Why from './Why.svelte';

  let {
    calculation,
    notes,
    links,
    netlist,
    isSized,
  }: {
    calculation: Calculation;
    notes: ResultNotes;
    links: ItemLinks;
    /** The comparison with a netlist, whose result stands beside the wiring. */
    netlist: NetlistCompare;
    /** Whether the numbers on the screen are those of a sized design, which have table errors. */
    isSized: boolean;
  } = $props();

  const { condLabel, condText } = $derived(calculation);
  const { result, refRun, refKey, multi, shownVerdict } = $derived(calculation);
  const { wiring, unscaled } = $derived(notes);

  const solver = $derived(solverSettings());
  /** The settings that differ from their defaults — the header marks the panel while any does. */
  const solverChanged = $derived(changedSolverSettings());
  const solverTitle = $derived(
    [
      CONTROL_HELP.solverNonDefault,
      ...solverChanged.map(
        (k) =>
          `${SOLVER_HELP[k].label}: ${settingText(k, solver[k])} (default ${settingText(k, DEFAULT_SETTINGS[k])})`,
      ),
    ].join('\n'),
  );
  const evaluated = $derived(refRun?.state === 'evaluated');
  /** The sized devices of the reference run, with where each one's noise figures come from. */
  const noiseDevices = $derived(result ? noiseSourcesIn(result) : []);
  const noiseText = $derived(noiseLine(noiseDevices));
  /** The noise line's tooltip: what the sources mean, then every fallback that fired on any sized
   *  device, each in full — the quantity, the missing column, the form used and what it costs —
   *  said once and grouped by quantity. */
  const noiseTitle = $derived.by((): string =>
    [CONTROL_HELP.noiseSource, ...fallbackSentences(noiseDevices.flatMap((d) => d.fallbacks))].join(
      '\n\n',
    ),
  );
  /** The values the run imposed instead of solving, each in the core's words. */
  const imposedLines = $derived(
    distinct(
      (shownVerdict?.imposed ?? []).flatMap((ref) => {
        const item = itemAt(result?.items, ref);
        return item ? findingLines(describeItem(item)) : [];
      }),
      (l) => l,
    ),
  );

  /** The current the source holding each imposed wire delivers, in the run shown (NodesReport
   *  balance `delivered`). Listed per wire, never summed: the netlist does not say which is a
   *  supply. */
  const delivered = $derived(
    (result?.nodes?.balance ?? []).flatMap((b) =>
      b.delivered === undefined ? [] : [{ wire: b.wire, current: b.delivered }],
    ),
  );
</script>

<!-- The values the run imposed instead of solving. An imposed value is not a fault. -->
{#if imposedLines.length}
  <div class="simposed" data-imposed-values>
    <span class="glabel">Imposed</span>
    {#each imposedLines as l, k (k)}<p><ItemLine line={l} {links} /></p>{/each}
  </div>
{/if}
<p class="sstatus" data-status>
  <!-- The solver ran under settings other than its defaults: these numbers are not the ones
    the same sheet gives at the defaults, and the tooltip lists what differs. -->
  {#if solverChanged.length}
    <span class="ssolver" title={solverTitle} data-solver-nondefault
      >solver settings: non-default</span
    >
  {/if}
  {#if wiring}
    <span class="wireb {wiring.cls}" title={CONTROL_HELP.wiringState} data-wiring
      >{wiring.text}</span
    >
    <!-- The list of `Compare` opens the comparison, and its result stands here. -->
    {#if netlist.outcome}
      <button
        class="wireb nlres {netlist.outcome.same ? 'ok' : 'skip'}"
        title={CONTROL_HELP.netlistCompare}
        onclick={(e) => netlist.show(e.currentTarget)}
        data-netlist-compare={netlist.outcome.same ? 'same' : 'open'}
        >{netlist.outcome.same ? '✓ ' : ''}{netlist.outcome.text}</button
      >
    {/if}
  {/if}
  {#if refKey && !multi}
    <span class="scond" data-condition={condLabel(refKey)} title={CONTROL_HELP.cornerSelection}
      >at {condText(refKey)}</span
    >
  {/if}
  <!-- Which noise the noise rows are: the table's own, or the γ = 1.0 estimate, and any figure a
    missing column made fall back to a lesser form (the tooltip spells each one out). -->
  {#if evaluated && noiseText}
    <span class="snoise" title={noiseTitle}>noise: {noiseText}</span>
  {/if}
  <!-- Which numbers are read at the characterization width: the pass-through columns. -->
  {#if evaluated && unscaled.length}
    <span class="snoise" data-passthrough title={CONTROL_HELP.passthrough}
      >at w0, not scaled: {unscaled.join(', ')}</span
    >
  {/if}
</p>
{#if delivered.length}
  <div class="sdelivered" title={CONTROL_HELP.deliveredCurrent} data-delivered>
    current delivered at each imposed voltage: {delivered
      .map((x) => `${x.wire}${UNIT_SPACE}${formatQuantity(x.current, 'A')}`)
      .join(' · ')}{#if isSized}{` · ${ERROR_UNKNOWN}`}<Why
        text="The estimate does not cover these currents."
        about="is there no table error of these currents"
      />{/if}
  </div>
{/if}

<style>
  .sstatus {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-0) var(--s-2);
    margin: 0;
  }
  .sstatus:empty {
    display: none;
  }
  .wireb {
    display: inline-flex;
    align-items: center;
    height: var(--h-chip);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid var(--rule);
    font: var(--t-head);
    font-size: var(--head);
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
  }
  .wireb.ok {
    color: var(--ok);
  }
  /* A wiring finding never decides a verdict, so it is never the failure red. */
  .wireb.warn {
    color: var(--near);
  }
  /* A point that was not run, or that could not be answered: neither status colour. */
  .wireb.skip {
    color: var(--faint);
    border-style: dashed;
  }
  /* The result of a comparison with a netlist opens it again, and a long file name wraps. */
  .nlres {
    height: auto;
    min-height: var(--h-chip);
    background: none;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  /* Work in progress behind the numbers on screen: quiet, and pulsing so it reads as live. */
  .ssolver {
    font-size: var(--head);
    padding: 0 var(--s-1);
    border-radius: var(--r-button);
    border: 1px solid currentColor;
    color: var(--muted);
  }
  .scond {
    font-family: var(--mono);
    font-size: var(--head);
    color: var(--muted);
  }
  .snoise {
    font-size: var(--head);
    color: var(--muted);
  }
  .simposed {
    margin-top: var(--s-1);
    color: var(--muted);
  }
  .simposed p {
    margin: 0;
  }
  .simposed :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
  :global(.waiting) .sstatus {
    color: var(--muted);
  }
  .sdelivered {
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
</style>
