<script lang="ts">
  // The Viewer: the operating point and the size of one transistor beside the charts of its table. The
  // charts draw its length and its point, and hold every other axis where the fields do.
  import { formatQuantity, type AnyTable, type DeviceTable } from '@gmid/mostab-core';
  import type { ComponentProps } from 'svelte';
  import type { Bench } from './families';
  import Panel from './Panel.svelte';
  import SizingFields from './SizingFields.svelte';
  import { createSizing } from './sizing.svelte';
  import {
    LENGTH_AXIS,
    MAX_SLOTS,
    SWEEP_AXIS,
    tableUid,
    type Panel as Chart,
    type Tab,
  } from './dashboard';
  import { disabledWhy } from './disabled';
  import { fieldMark, fieldText } from './eng';
  import { chosenLengths, PICK_MAX } from './familyscale';
  import { CONTROL_HELP } from './help';
  import { axisUnit, qLabel } from './labels';
  import { unread } from './tablevalues.svelte';

  type PanelProps = ComponentProps<typeof Panel>;
  let {
    device,
    overlays,
    valuesFor,
    bench,
    sweep,
    sharedBias,
    tab,
    families,
    options,
    styleVersion,
    overlayMenu,
    onLengths,
    onPanel,
    onRemove,
    onAdd,
  }: {
    device: AnyTable;
    overlays: AnyTable[];
    /** A table with its values, or undefined while they are read. */
    valuesFor: (t: AnyTable) => DeviceTable | undefined;
    bench: Bench;
    sweep: string;
    /** The value of each swept axis. A field writes it. */
    sharedBias: Record<string, number>;
    /** The charts on the screen, and the lengths they draw. */
    tab: Tab;
    families: string[];
    options: PanelProps['options'];
    styleVersion: number;
    overlayMenu: PanelProps['overlayMenu'];
    onLengths: (lengths: number[]) => void;
    onPanel: (cfg: Chart, patch: Partial<Chart>) => void;
    onRemove: (id: string) => void;
    onAdd: () => void;
  } = $props();

  /** Whether the values of this table can be read at all. */
  const readable = $derived(!unread.has(tableUid(device)));
  // The fields keep the table before while the values of the next one are read, so nothing flickers.
  let last: DeviceTable | undefined;
  const table = $derived((last = readable ? (valuesFor(device) ?? last) : undefined));
  const sizing = createSizing({
    head: () => table ?? device,
    table: () => table,
    bias: () => sharedBias,
  });

  /** Where the charts are held: at the length and the bias of the fields, and, along another axis than
   *  vgs, at the gate voltage of the sized transistor. */
  const bias = $derived.by(() => {
    const at: Record<string, number> = { ...sharedBias };
    if (Number.isFinite(sizing.L)) at[LENGTH_AXIS] = sizing.L;
    if (sizing.result) at[SWEEP_AXIS] = sizing.result.vgs;
    delete at[sweep];
    return at;
  });

  // ── The lengths drawn beside the one of the transistor, one choice for every chart of the tab.
  const lengthsOf = (t: AnyTable): number[] =>
    Array.from(t.grid.axes.find((a) => a.name === LENGTH_AXIS)?.values ?? []);
  const ownLengths = $derived(lengthsOf(device));
  const heldLengths = $derived(
    [...new Set([device, ...overlays].flatMap(lengthsOf))].sort((a, b) => a - b),
  );
  const chosen = $derived(chosenLengths(tab.lengths, heldLengths, ownLengths));
  const others = $derived(
    heldLengths.filter((l) => l !== sizing.L && chosen.includes(l)).slice(0, MAX_SLOTS),
  );
  const full = $derived(others.length >= MAX_SLOTS);
  /** Every length with a switch, and the transistor's own where no table holds it. */
  const switches = $derived(
    [...new Set([...heldLengths, ...(Number.isFinite(sizing.L) ? [sizing.L] : [])])].sort(
      (a, b) => a - b,
    ),
  );
  /** The switches stand where a chart draws one curve for each length, and the lengths are few enough to
   *  choose one by one. */
  const choosable = $derived(
    ownLengths.length > 1 &&
      ownLengths.length <= PICK_MAX &&
      tab.panels.some((p) => p.family === LENGTH_AXIS),
  );
  function toggleLength(l: number): void {
    // A length that no table holds now stays chosen for a table that does.
    const kept = [...new Set([...(tab.lengths ?? []), ...chosen])];
    onLengths(others.includes(l) ? kept.filter((v) => v !== l) : [...new Set([...kept, l])]);
  }
  const fullNote = $props.id();
</script>

<div class="viewer" class:bare={!readable}>
  {#if readable}<div class="col"><SizingFields {sizing} /></div>{/if}
  <div class="right">
    {#if sweep !== SWEEP_AXIS && !sizing.result && SWEEP_AXIS in sharedBias}
      <!-- Charts along another axis hold one gate voltage. That of the sized transistor, where there is
           one, stands with the fields. -->
      <label class="fld gate" title={CONTROL_HELP.bias}
        ><span class="k">{@html qLabel(SWEEP_AXIS)} <span class="u">V</span></span>
        <input
          data-gate
          use:fieldMark={sharedBias[SWEEP_AXIS]}
          value={fieldText(sharedBias[SWEEP_AXIS], axisUnit(SWEEP_AXIS))}
          spellcheck="false"
          onchange={(e) => sizing.commitBias(SWEEP_AXIS, e.currentTarget)}
        /></label
      >
      {#if sizing.biasNote(SWEEP_AXIS)}<span class="near" data-gate-note
          >{sizing.biasNote(SWEEP_AXIS)}</span
        >{/if}
    {/if}
    {#if choosable}
      <div class="lengths" role="group" aria-label="lengths drawn on the charts" data-lengths>
        <span class="lab">L</span>
        {#each switches as l (l)}
          {@const own = l === sizing.L}
          {@const on = own || others.includes(l)}
          <button
            type="button"
            class="schip"
            class:own
            class:on
            aria-pressed={on}
            use:disabledWhy={own
              ? { reason: 'the length of the transistor, which every chart draws', inline: true }
              : !on && full
                ? { reason: 'full', by: fullNote }
                : null}
            title={own || (!on && full) ? undefined : on ? 'click to hide' : 'click to draw'}
            onclick={() => toggleLength(l)}>{formatQuantity(l, 'm')}</button
          >
        {/each}
        {#if full}<span class="note" id={fullNote}
            >{MAX_SLOTS} other lengths are drawn: hide one to show another</span
          >{/if}
      </div>
    {/if}
    <div class="grid">
      {#each tab.panels as cfg (cfg.id)}
        <Panel
          {device}
          {overlays}
          {valuesFor}
          {bench}
          {sweep}
          {bias}
          sizing={readable ? sizing : undefined}
          lengths={others}
          {cfg}
          {families}
          {options}
          {styleVersion}
          onChange={(patch) => onPanel(cfg, patch)}
          onRemove={() => onRemove(cfg.id)}
          {overlayMenu}
        />
      {/each}
      {#if tab.panels.length === 0}
        <div class="empty empty-state" data-empty="no-panels">
          <h3>This tab is empty</h3>
          <p>Add a chart of the device. Design sheets open in the Sheets view.</p>
          <div class="acts">
            <button class="btn primary" onclick={onAdd} data-empty-panel>Add a chart</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  /* The fields and the charts scroll apart, so the fields stay beside every chart. */
  .viewer {
    height: 100%;
    min-height: 0;
    display: grid;
    grid-template-columns: 18.25rem minmax(0, 1fr);
    column-gap: 1.75rem;
    padding-left: var(--s-4);
  }
  .viewer.bare {
    grid-template-columns: minmax(0, 1fr);
  }
  .col,
  .right {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    padding: var(--s-3) 0 var(--s-5);
  }
  .right {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding-right: var(--s-4);
  }
  .lengths {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    font: var(--t-note);
  }
  .lab,
  .note {
    color: var(--muted);
  }
  .near {
    color: var(--near);
    font: var(--t-note);
  }
  /* As many charts to a row as fit, and rows that share the height of the window. */
  .grid {
    flex: 1 1 auto;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    grid-auto-rows: minmax(300px, 1fr);
    gap: 1.25rem 1.625rem;
  }
  /* On a narrow window the fields come first, then the charts one below the other, and all of it
     scrolls together. */
  @media (max-width: 760px) {
    .viewer,
    .viewer.bare {
      display: block;
      overflow: auto;
      padding: 0 var(--s-3);
    }
    .col,
    .right {
      overflow: visible;
    }
    .right {
      padding-right: 0;
    }
  }
</style>
