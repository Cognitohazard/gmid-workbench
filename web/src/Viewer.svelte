<script lang="ts">
  // The Viewer: the operating point and the size of one transistor beside the charts of its table. The
  // charts draw its length and its point, and hold every other axis where the fields do. A transistor of
  // a sheet has its point from the sheet, and what the designer changes here goes into the sheet.
  import {
    formatQuantity,
    type AnyTable,
    type DeviceTable,
    type sheetFile,
  } from '@gmid/mostab-core';
  import type { ComponentProps } from 'svelte';
  import type { Bench } from './families';
  import type { PointMove } from './ChartBox.svelte';
  import FoldButton from './FoldButton.svelte';
  import Panel from './Panel.svelte';
  import SizingFields from './SizingFields.svelte';
  import { viewedPoint, type Viewed } from './sheetviewer.svelte';
  import { createSizing } from './sizing.svelte';
  import {
    GM_ID,
    LENGTH_AXIS,
    MAX_SLOTS,
    SWEEP_AXIS,
    tableUid,
    type Panel as Chart,
    type Tab,
  } from './dashboard';
  import { disabledWhy } from './disabled';
  import { fieldMark, fieldText } from './eng';
  import { chosenLengths } from './familyscale';
  import { createFold } from './foldrow.svelte';
  import { CONTROL_HELP } from './help';
  import { axisUnit, qLabel } from './labels';
  import { FEASIBLE } from './mapwords';
  import { unread } from './tablevalues.svelte';

  type PanelProps = ComponentProps<typeof Panel>;
  let {
    device,
    overlays,
    viewed,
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
    /** The transistor of a sheet. `device` is then its table. */
    viewed: Viewed | undefined;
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
  const point = viewedPoint(
    () => viewed,
    () => device,
  );
  const sizing = createSizing({
    head: () => table ?? device,
    table: () => table,
    bias: () => point.bias ?? sharedBias,
    of: () => point.point,
  });

  /** Where the charts are held: at the length and the bias of the fields, and, along another axis than
   *  vgs, at the gate voltage of the sized transistor. */
  const bias = $derived.by(() => {
    const at: Record<string, number> = { ...(point.bias ?? sharedBias), ...sizing.fixed };
    if (Number.isFinite(sizing.L)) at[LENGTH_AXIS] = sizing.L;
    // A chart along vgs doesn't read the point, so it stays as it is while the point moves.
    const vgs = sizing.valueOf(SWEEP_AXIS);
    if (sweep !== SWEEP_AXIS && vgs !== undefined) at[SWEEP_AXIS] = vgs;
    delete at[sweep];
    return at;
  });

  // ── A transistor of a sheet: what its charts let the designer change, and how far each choice can go.
  const gmId = $derived(viewed && point.valueOf(GM_ID));
  const length = $derived(viewed && point.valueOf(LENGTH_AXIS));
  const reachOf = (choice: string | undefined): readonly [number, number] | undefined => {
    const ends = choice === undefined ? undefined : viewed?.sheet.choices.range(choice)?.ends;
    return ends && [ends[0].at, ends[1].at];
  };
  const reach = $derived(reachOf(gmId?.choice));
  const lengthReach = $derived(reachOf(length?.choice));
  /** An expression along the feasible lengths. It holds for the gm/ID of the sheet only, so it goes while
   *  another one is tried. */
  const alongLengths = $derived(
    lengthReach && !point.isPending ? sizing.readAlongLengths(lengthReach) : undefined,
  );
  const typeInto = (field: { path: sheetFile.EntryPath } | undefined, text: string): void =>
    void (field && viewed?.sheet.host.type(field.path, text));

  /** On a chart, gm/ID moves in tenths of 1 S/A. */
  const STEPS = 10;
  /** What moves the point along its curve. The sheet has the new gm/ID when the move ends. */
  const move = $derived.by((): PointMove | undefined => {
    const [at, held] = [gmId?.number, sizing.gmIds];
    if (!viewed || !gmId?.field || at === undefined || !held || !sizing.result) return undefined;
    if (sweep !== SWEEP_AXIS) return undefined;
    const [from, to] = [Math.ceil(held[0] * STEPS), Math.floor(held[1] * STEPS)];
    return {
      name: viewed.transistor.names.join(', '),
      value: point.tried ?? at,
      from: from / STEPS,
      to: to / STEPS,
      try: (v: number): void => {
        const next = Math.min(Math.max(Math.round(v * STEPS), from), to) / STEPS;
        if (sizing.isInReach(next)) point.tried = next;
      },
      take: (): void => {
        const v = point.tried;
        if (v !== undefined && v !== at) typeInto(gmId.field, fieldText(v, '1/V'));
        point.tried = undefined;
      },
      leave: (): void => void (point.tried = undefined),
    };
  });
  /** Gives the transistor the length of another curve. */
  const takeLength = $derived(
    length?.field && ((l: number): void => typeInto(length.field, fieldText(l, 'm'))),
  );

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
  /** The switches stand where a chart draws one curve for each length. */
  const choosable = $derived(
    ownLengths.length > 1 && tab.panels.some((p) => p.family === LENGTH_AXIS),
  );
  const fold = createFold(
    () => tab.id,
    () => heldLengths.length,
  );
  const shown = $derived(
    fold.closed
      ? switches.filter(
          (l) => l === sizing.L || others.includes(l) || fold.placeOf(l) !== undefined,
        )
      : switches,
  );
  function toggleLength(l: number): void {
    // A length that no table holds now stays chosen for a table that does.
    const kept = [...new Set([...(tab.lengths ?? []), ...chosen])];
    if (others.includes(l)) fold.keep(l);
    onLengths(others.includes(l) ? kept.filter((v) => v !== l) : [...new Set([...kept, l])]);
  }
  const fullNote = $props.id();
</script>

<div class="viewer" class:bare={!readable}>
  {#if readable}<div class="col"><SizingFields {sizing} {point} /></div>{/if}
  <div class="right">
    {#if !viewed && sweep !== SWEEP_AXIS && sizing.valueOf(SWEEP_AXIS) === undefined && SWEEP_AXIS in sharedBias}
      <!-- Charts along another axis hold one gate voltage. That of the transistor, where the typed values
           give one, stands with the fields. -->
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
        {#each shown as l (l)}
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
        <FoldButton {fold}>length</FoldButton>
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
          {move}
          {takeLength}
          {reach}
          {alongLengths}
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
    {#if tab.panels.length && (reach || alongLengths)}
      <p class="key" data-reach-key>
        {#if reach}<span
            ><svg width="42" height="10" aria-hidden="true"
              ><line class="thick" x1="1" x2="41" y1="5" y2="5" /><line
                x1="1"
                x2="41"
                y1="5"
                y2="5"
              /></svg
            >
            {FEASIBLE}
            {@html qLabel(GM_ID)}</span
          >{/if}
        {#if alongLengths}<span
            ><svg class="along" width="12" height="16" aria-hidden="true"
              ><path d="M1 1H11M6 1V15M1 15H11" /></svg
            >
            {FEASIBLE} L</span
          >{/if}
      </p>
    {/if}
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
    /* Below the last charts there is room for what the pointer reads. */
    padding-bottom: 3.5rem;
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
  .key {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-5);
    margin: 0;
    font: var(--t-note);
    color: var(--muted);
  }
  .key svg {
    vertical-align: middle;
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
  }
  .key .thick {
    stroke-width: 7;
    opacity: 0.35;
  }
  .key .along {
    stroke: var(--ink);
    stroke-width: 1.75;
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
