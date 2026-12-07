<script lang="ts">
  import {
    conditionOf,
    overlayCurvesXY,
    mirrorPinned,
    pinnedPoint,
    familyUnionCount,
    invertX,
    lookup,
    subsample,
    formatSI,
    parseSI,
    noiseLabel,
    noiseSource,
    readsGamma,
    tableFallbacks,
    conditionPart,
    type DeviceTable,
    type OverlayCurvesXY,
    type OverlayLine,
  } from '@gmid/mostab-core';
  import type { Bench } from './families';
  import { SERIES, type ChartData, type CursorInfo } from './chart';
  import { chartHost } from './chartHost.svelte';
  import { copyText, download } from './export';
  import { viridis, viridisGradient, LARGE_FAMILY } from './colormap';
  import { axisUnit, qLabel } from './labels';
  import { fieldMark, fieldText, markInvalid } from './eng';
  import { QUANTITY_HELP, CONTROL_HELP } from './help';
  import Help from './Help.svelte';
  import SheetPanel from './SheetPanel.svelte';
  import QuantityPicker from './QuantityPicker.svelte';
  import {
    clampLegendCount,
    defaultScale,
    deviceKey,
    GM_ID,
    UNRESTORED_SHEET,
    type Panel,
    type LegendConfig,
    type Scale,
  } from './dashboard';
  import { sizeMark } from './sizemark.svelte';

  let {
    device,
    overlays = [],
    bench,
    sweep,
    sharedBias,
    cfg,
    families,
    options,
    styleVersion,
    onChange,
    onRemove,
  }: {
    device: DeviceTable;
    overlays?: DeviceTable[];
    bench: Bench;
    sweep: string;
    sharedBias: Record<string, number>;
    cfg: Panel;
    families: string[];
    options: { value: string; label: string; formula?: string }[];
    styleVersion: number;
    onChange: (patch: Partial<Panel>) => void;
    onRemove: () => void;
  } = $props();

  // Axis picker: a dropdown of the quantities this device computes, with a custom-expression
  // escape hatch. A panel is in custom mode when the user chose "ƒx custom…" OR the stored
  // expression isn't a known option (e.g. a typed expression restored from a saved layout) —
  // so a custom expression is shown in its text field and never silently dropped.
  const optionValues = $derived(new Set(options.map((o) => o.value)));
  let yCustom = $state(false);
  let xCustom = $state(false);
  const setCustom = (which: 'x' | 'y', v: boolean) => {
    if (which === 'y') yCustom = v;
    else xCustom = v;
  };
  const setExpr = (which: 'x' | 'y', v: string) =>
    onChange(which === 'y' ? { yExpr: v } : { xExpr: v });
  function onPickAxis(which: 'x' | 'y', v: string): void {
    if (v === '__custom__') {
      focusCustom = which; // the picker unmounts under the keyboard user; move focus on
      setCustom(which, true); // reveal the text field, keep the current expression to edit
      return;
    }
    setCustom(which, false);
    setExpr(which, v);
  }
  // Focus (and select) the custom-expression input only when the user JUST picked
  // "ƒx custom…" — the same branch also mounts on a restored layout, which must not
  // steal focus at load.
  let focusCustom: 'x' | 'y' | null = $state(null);
  const focusIfPending = (node: HTMLInputElement, which: 'x' | 'y') => {
    if (focusCustom === which) {
      focusCustom = null;
      node.focus();
      node.select();
    }
  };
  // Return to the dropdown: leave custom mode, snapping a non-option expression back to a
  // known quantity so the select has something to show (the typed expression is abandoned).
  function backToList(which: 'x' | 'y'): void {
    setCustom(which, false);
    const cur = which === 'y' ? cfg.yExpr : cfg.xExpr;
    if (!optionValues.has(cur)) setExpr(which, options[0]?.value ?? 'id');
  }

  // Axis scale: the panel's pinned choice, else the quantity's default (log for decade-spanning
  // FOMs). Toggling flips it; the chart reads these through display.data and rebuilds.
  const scaleOf = (which: 'x' | 'y'): Scale =>
    which === 'x'
      ? (cfg.xScale ?? defaultScale(cfg.xExpr))
      : (cfg.yScale ?? defaultScale(cfg.yExpr));
  const xLog = $derived(scaleOf('x') === 'log');
  const yLog = $derived(scaleOf('y') === 'log');
  const toggleScale = (which: 'x' | 'y'): void => {
    const next: Scale = scaleOf(which) === 'log' ? 'lin' : 'log';
    onChange(which === 'x' ? { xScale: next } : { yScale: next });
  };
  // The scale the chart ACTUALLY drew, reported by ChartAdapter: a requested log axis is silently
  // downgraded to linear on non-positive data, so the axis tag must follow this, not the request —
  // otherwise a linear chart could wear a "log" label.
  let effScale = $state({ x: false, y: false });

  // Primary first, then overlays — `meta.tableIndex` indexes this list.
  const tablesAll = $derived([device, ...overlays]);
  // A chart of the γ-model noise (svth_m, vnth_m, gamma, or any expression reading them) plots each
  // table's own noise or the γ estimate, by the table (noiseSource), and the figures a missing
  // column made fall back: said on the chart, per table drawn, in the words of the noise line.
  const noiseNote = $derived.by((): string => {
    if (cfg.render === 'sheet' || !(readsGamma(cfg.yExpr) || readsGamma(cfg.xExpr))) return '';
    const per = tablesAll.map((t) => ({
      device: deviceKey(t),
      label: noiseLabel(noiseSource(t.grid), tableFallbacks(t)),
    }));
    return per.every((p) => p.label === per[0].label)
      ? `noise: ${per[0].label}`
      : `noise: ${per.map((p) => `${p.device}: ${p.label}`).join('; ')}`;
  });
  const overlaid = $derived(overlays.length > 0);
  // Dash by device: the primary (table 0) is always solid; overlays cycle dash-only patterns so
  // no overlay can ever render solid and be mistaken for the active device (even at table 4, 8…).
  const OVERLAY_DASHES: number[][] = [
    [6, 3],
    [2, 3],
    [6, 3, 2, 3],
    [1, 2],
  ];
  const dashFor = (tableIndex: number): number[] | null =>
    tableIndex === 0 ? null : OVERLAY_DASHES[(tableIndex - 1) % OVERLAY_DASHES.length];

  // The family drawn on this device: the panel's own where the device sweeps it. One the device
  // does not sweep is kept on the panel (a swap back finds it) and drawn as a single curve, said
  // beside the legend.
  const family = $derived(families.includes(cfg.family) ? cfg.family : '');

  // Pin every shared-bias axis except this panel's own family (which fans into the
  // curves); the sweep axis is consumed by overlayCurvesXY itself. A panel whose
  // family sits on a bias slider simply ignores that slider — by omission.
  const pinned = $derived(
    Object.fromEntries(Object.entries(sharedBias).filter(([k]) => k !== family)),
  );

  // Sheets receive the UNREDUCED table and own their operating point per block: each block's givens
  // declare its vds/vsb (or the panel's per-block bias control writes one), and body bias
  // defaults to 0. The dashboard's shared-bias sliders drive only the device-cockpit charts,
  // never a sheet's sizing — a stack's devices sit at different vds, so one shared value can't
  // speak for all of them. Device resolution for a composed child lives in SheetPanel, which
  // owns the condition the whole run is projected to.

  // The overlaid family of curves across the primary + any overlay devices, on one shared X
  // lattice. A degenerate X or bad expression yields no curves and a message; the last good
  // chart stays. Phase 1 draws overlays only for a DISCRETE (small) family — with overlays and
  // a dense family, fall back to the primary alone and note it; the colorbar/sample machinery
  // below is therefore always single-device.
  const built = $derived.by(() => {
    // A sheet panel draws no curves: skip the build entirely so its '' axes never reach
    // overlayCurvesXY (which would otherwise report a degenerate-axis error).
    if (cfg.render === 'sheet')
      return { ov: null as OverlayCurvesXY | null, err: null as string | null, gated: 0 };
    try {
      // Gate a dense overlay from the cheap count up front, so we never build curves we'd discard.
      const famCount = overlaid ? familyUnionCount([device, ...overlays], family) : 0;
      const gated = famCount > LARGE_FAMILY ? famCount : 0;
      const tables = gated ? [device] : [device, ...overlays];
      const ov = overlayCurvesXY(tables, cfg.xExpr, cfg.yExpr, sweep, family || null, pinned);
      // Nothing drawable (a degenerate single device, or every table failed) is a blocking
      // message; a partial failure (some tables drew) surfaces per-table below instead.
      const err = ov.lines.length === 0 ? (ov.notes.find((n) => n) ?? null) : null;
      return { ov, err, gated };
    } catch (e) {
      return { ov: null as OverlayCurvesXY | null, err: (e as Error).message, gated: 0 };
    }
  });

  // Decide how a many-valued family renders: a small family always uses the discrete palette +
  // per-curve legend; a large one defaults to a colormap+colorbar, or the sampled subset chosen.
  const cbarGradient = viridisGradient();
  function resolveMode(ov: OverlayCurvesXY): 'discrete' | 'colorbar' | 'sample' {
    if (ov.famName === '' || ov.famValues.length <= LARGE_FAMILY) return 'discrete';
    return cfg.legend?.mode === 'sample' ? 'sample' : 'colorbar';
  }
  // Produces the drawn lines, their colours (family value → colour on the shared scale), their
  // dashes (device → dash), and the meta behind each drawn line (load-bearing for hover).
  const display = $derived.by(() => {
    const ov = built.ov;
    if (!ov || ov.lines.length === 0) return null;
    const nFam = ov.famValues.length;
    const mode = resolveMode(ov);
    const famUnit = axisUnit(ov.famName);
    const famMin = nFam ? ov.famValues[0] : 0;
    const famMax = nFam ? ov.famValues[nFam - 1] : 0;
    const famIndex = new Map(Array.from(ov.famValues, (v, i) => [v, i] as const));

    // Which curves to draw: sample thins a dense family; otherwise draw all. Sample mode is
    // always single-device (the dense-overlay gate), so subsample's family-value indices ARE
    // the line indices.
    const keep =
      mode === 'sample'
        ? subsample(ov.famValues, cfg.legend!.count, cfg.legend!.include)
        : ov.lines.map((_, k) => k);

    const drawnMeta = keep.map((k) => ov.meta[k]);
    // The four series hues tell at most four family values apart; more than that drawn at once
    // take the colormap by value, so no two curves share a colour.
    const hues = new Set(drawnMeta.map((m) => m.famValue)).size <= SERIES.length;
    const colourOf = (m: OverlayLine, pos: number): string => {
      if (mode === 'colorbar' || (!hues && Number.isFinite(m.famValue)))
        return viridis(nFam <= 1 ? 0.5 : (m.famValue - famMin) / (famMax - famMin || 1));
      if (mode === 'sample') return SERIES[pos % SERIES.length]; // single device, sequential
      // discrete: colour by family-value index so the same value matches across devices, in the
      // fixed series order s1–s4
      const fi = Number.isFinite(m.famValue) ? (famIndex.get(m.famValue) ?? pos) : pos;
      return SERIES[fi % SERIES.length];
    };
    // Tag each table by the parts of (device, corner, temp) that VARY across the drawn
    // set: overlaying four corners of one device tags curves "tt"/"ss"/"ff", not four
    // copies of the same device name.
    const ids = tablesAll.map((tb) => ({ device: tb.id.device, cond: conditionOf(tb.id) }));
    const names = [...new Set(ids.flatMap((i) => Object.keys(i.cond)))];
    const varies = (read: (i: (typeof ids)[number]) => unknown): boolean =>
      new Set(ids.map(read)).size > 1;
    const vary = {
      device: varies((i) => i.device),
      dims: names.filter((n) => varies((i) => i.cond[n])),
    };
    const tagOf = (i: (typeof ids)[number]): string => {
      const parts: string[] = [];
      if (vary.device) parts.push(i.device);
      for (const n of vary.dims) {
        const v = i.cond[n];
        if (v === undefined || v === '') continue;
        parts.push(conditionPart(n, v));
      }
      return parts.length ? parts.join(' ') : i.device;
    };
    const labelOf = (m: OverlayLine): string => {
      const dev = tablesAll[m.tableIndex] ?? device;
      const fam =
        ov.famName !== '' && Number.isFinite(m.famValue)
          ? `${ov.famName}=${formatSI(m.famValue)}${famUnit}`
          : '';
      if (!overlaid) return fam || dev.id.device;
      const tag = tagOf({ device: dev.id.device, cond: conditionOf(dev.id) });
      return fam ? `${tag} ${fam}` : tag;
    };

    const lineColors = drawnMeta.map((m, p) => colourOf(m, p));
    const data: ChartData = {
      x: Array.from(ov.x),
      lines: keep.map((k) => Array.from(ov.lines[k], (v) => (Number.isFinite(v) ? v : null))),
      lineLabels: drawnMeta.map(labelOf),
      lineColors,
      lineDash: drawnMeta.map((m) => dashFor(m.tableIndex)),
      xLog,
      yLog,
      // The sized operating point, marked on every gm/ID-axis chart while the sizer
      // holds a solution — the tradeoff curves and the bound point stay one picture.
      marks:
        cfg.xExpr === GM_ID && sizeMark.gmId != null ? [{ x: sizeMark.gmId, label: 'sized' }] : [],
    };
    return { mode, data, lineColors, drawnMeta, famName: ov.famName, famUnit, famMin, famMax };
  });

  const seriesKey = $derived(
    (display?.data.lineLabels ?? []).map((label, i) => ({ label, color: display!.lineColors[i] })),
  );

  let el = $state<HTMLDivElement>();
  let cursor = $state<CursorInfo | null>(null);

  // Full operating point under the cursor: recover the sweep coordinate (vgs) behind the
  // hovered X value on the focused curve (invertX), then look up the device there — the
  // same rich readout the old explore view had, now per panel. Falls back to the per-line
  // values when no curve is focused or the point can't be inverted/looked up.
  const OP_FIELDS: [string, string, string][] = [
    ['vgs', 'vgs', 'V'],
    ['gm/ID', 'gm_id', 'S/A'],
    ['V*', 'vstar', 'V'],
    ['gm/gds', 'gm_gds', ''],
    ['fT', 'ft', 'Hz'],
    ['ID', 'id', 'A'],
  ];
  const opPoint = $derived.by(() => {
    const c = cursor;
    const d = display;
    if (!c || c.focusedLine == null || !d) return null;
    // focusedLine indexes the DRAWN lines (a subset in sample mode); its meta carries the
    // source table + family value, so invert/look up against THAT device's own grid.
    const m = d.drawnMeta[c.focusedLine];
    if (!m) return null;
    const dev = tablesAll[m.tableIndex] ?? device;
    // The SAME sign adaptation the curves were built with — otherwise the hover
    // numbers for a signed-polarity overlay come from a different (clamped) bias
    // than the drawn curve.
    const fixed: Record<string, number> = mirrorPinned(dev, pinned);
    if (d.famName !== '' && Number.isFinite(m.famValue)) fixed[d.famName] = m.famValue;
    const v = invertX(dev, cfg.xExpr, c.x, sweep, fixed);
    if (v == null) return null;
    try {
      // The point the curve was drawn at, every axis written out (a lookup refuses to choose
      // one); what it reads away from the pins is the overlay's warning.
      const q = lookup(
        dev,
        pinnedPoint(dev, { ...fixed, [sweep]: v }),
        OP_FIELDS.map((f) => f[1]),
      ).values;
      return {
        label: seriesKey[c.focusedLine]?.label ?? '',
        color: d.lineColors[c.focusedLine] ?? '',
        q,
      };
    } catch {
      return null;
    }
  });

  // Chart lifecycle (destroy / create-or-refit / restyle) — the shared host owns the
  // ChartAdapter; a null display (bad expr / degenerate) leaves the last good chart up.
  chartHost({
    el: () => el,
    data: () => display?.data,
    active: () => cfg.render === 'chart',
    styleVersion: () => styleVersion,
    onCursor: (info) => (cursor = info),
    onAxisToggle: (axis) => toggleScale(axis),
    onScale: (eff) => (effScale = eff),
  });

  // Get the numbers OUT: the plotted curves as TSV (x plus one column per curve,
  // legend labels as headers) and the rendered canvas as a PNG download. Both act on
  // exactly what is on screen — the resampled lattice, overlays, subsampling and all;
  // the table view stays the home of exact grid values.
  let csvCopied = $state(false);
  function copyCSV(): void {
    const d = display?.data;
    if (!d) return;
    const esc = (s: string) => s.replace(/\t/g, ' ');
    const rows = [[esc(cfg.xExpr || 'x'), ...d.lineLabels.map(esc)].join('\t')];
    for (let i = 0; i < d.x.length; i++)
      rows.push([d.x[i], ...d.lines.map((ln) => ln[i] ?? '')].join('\t'));
    copyText(rows.join('\n'), (on) => (csvCopied = on));
  }
  function savePNG(): void {
    const canvas = el?.querySelector('canvas');
    if (!canvas) return;
    const name = `${cfg.yExpr || 'chart'}-vs-${cfg.xExpr || 'x'}.png`.replace(/[\\/\s]+/g, '_');
    download(name, canvas.toDataURL('image/png'));
  }

  const fmt = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? '—' : formatSI(v));
  // The "always include" field: comma-separated family values, read with SI prefixes in the
  // family's unit. One value that cannot be read refuses the whole list, with the reason, and the
  // list in force stays.
  const famUnit = $derived(axisUnit(family) || undefined);
  function commitIncludes(el: HTMLInputElement, lg: LegendConfig): void {
    const values: number[] = [];
    for (const t of el.value
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      try {
        values.push(parseSI(t, famUnit));
      } catch (e) {
        markInvalid(el, `${(e as Error).message}; the list in force stays`);
        return;
      }
    }
    markInvalid(el, null);
    const include = values.slice(0, 32);
    el.value = include.map((v) => fieldText(v, famUnit)).join(', ');
    onChange({ legend: { ...lg, include } });
  }
</script>

{#snippet sw(color: string)}<i class="sw" style:background={color}></i>{/snippet}

<!-- A clickable axis title that doubles as the linear⇄log toggle. `eff` is the scale the chart
     actually drew (a log request downgrades to linear on non-positive data); `requested` only
     drives the explanatory tail so the toggle never looks broken. -->
{#snippet axisTitle(
  which: 'x' | 'y',
  prefix: string,
  expr: string,
  requested: boolean,
  eff: boolean,
)}
  <button
    type="button"
    class="axlabel"
    onclick={() => toggleScale(which)}
    title="{prefix} scale: {eff ? 'log' : 'linear'}{requested && !eff
      ? ' (log needs positive data)'
      : ''} — click or right-click the axis to toggle"
    >{@html qLabel(expr)}{#if eff}<span class="logtag"> log</span>{/if}</button
  >
{/snippet}

<!-- One axis control: a dropdown of computable quantities + a "ƒx custom…" entry that
     swaps to a datalist-backed text field for a typed expression. -->
{#snippet axis(which: 'x' | 'y', label: string)}
  {@const expr = which === 'y' ? cfg.yExpr : cfg.xExpr}
  {@const custom = (which === 'y' ? yCustom : xCustom) || !optionValues.has(expr)}
  <span class="axl">{label}</span>
  {#if custom}
    <input
      class="ex"
      list="exprs"
      value={expr}
      use:focusIfPending={which}
      onchange={(e) => setExpr(which, (e.currentTarget as HTMLInputElement).value)}
      spellcheck="false"
      title={`${label}: ${CONTROL_HELP.custom}`}
    />
    <button class="rm tiny" onclick={() => backToList(which)} title="back to the list">↩</button>
  {:else}
    <QuantityPicker
      value={expr}
      {options}
      title="{label} quantity"
      onPick={(v) => onPickAxis(which, v)}
    />
  {/if}
  {#if QUANTITY_HELP[expr]}<Help text={QUANTITY_HELP[expr]} />{/if}
{/snippet}

<div class="panel">
  <div class="ptools">
    {#if cfg.render === 'sheet'}
      <span class="axl">design sheet</span>
      <span class="grow"></span>
      <button class="rm" onclick={onRemove} title="remove panel">×</button>
    {:else}
      {@render axis('y', 'Y')}
      {@render axis('x', 'X')}
      <select
        class="fam"
        value={cfg.family}
        onchange={(e) => onChange({ family: (e.currentTarget as HTMLSelectElement).value })}
        title="family axis"
      >
        <option value="">(none)</option>
        {#each families as f}<option value={f}>{f}</option>{/each}
        {#if cfg.family && !family}<option value={cfg.family}>{cfg.family} (not swept here)</option
          >{/if}
      </select>
      <Help text={CONTROL_HELP.family} />
      <!-- Legend control for a dense family — lives in the toolbar (not its own row) so it
         never steals height from the plot. Only shown when the family has too many values
         for a per-curve legend; default colorbar, toggle to a sampled subset (N + includes). -->
      {#if built.ov && built.ov.famName !== '' && built.ov.famValues.length > LARGE_FAMILY}
        {@const lg = cfg.legend ?? { mode: 'colorbar' as const, count: 8, include: [] }}
        <span class="plegend">
          <button
            class="rm"
            onclick={() =>
              onChange({ legend: { ...lg, mode: lg.mode === 'sample' ? 'colorbar' : 'sample' } })}
            title="many curves: a colour scale + colorbar, or a sampled subset with a legend"
            >{lg.mode === 'sample' ? 'sample' : 'colorbar'}</button
          >
          {#if lg.mode === 'sample'}
            <label
              >N
              <input
                class="num"
                type="number"
                min="2"
                max="32"
                value={lg.count}
                onchange={(e) =>
                  onChange({
                    legend: {
                      ...lg,
                      count: clampLegendCount(+(e.currentTarget as HTMLInputElement).value),
                    },
                  })}
              /></label
            >
            <input
              class="inc"
              placeholder="include e.g. 0.5, 0.7"
              title="family values to always show"
              use:fieldMark={lg.include}
              value={lg.include.map((v) => fieldText(v, famUnit)).join(', ')}
              onchange={(e) => commitIncludes(e.currentTarget, lg)}
            />
            <span class="of">{built.ov.famValues.length} total</span>
          {/if}
        </span>
      {/if}
      <span class="grow"></span>
      {#if cfg.render === 'chart' && display}
        <button
          class="rm csv"
          onclick={copyCSV}
          title="copy the plotted curves — x plus one column per curve, paste-ready"
          >{csvCopied ? 'copied ✓' : 'csv'}</button
        >
        <button class="rm png" onclick={savePNG} title="download this chart as a PNG image"
          >png</button
        >
      {/if}
      <button
        class="rm"
        onclick={() => onChange({ render: cfg.render === 'chart' ? 'table' : 'chart' })}
        title="switch chart / table">{cfg.render === 'chart' ? 'table' : 'chart'}</button
      >
      <button class="rm" onclick={onRemove} title="remove panel">×</button>
    {/if}
  </div>

  {#if built.err}<p class="perr" title={built.err}>{built.err}</p>{/if}
  {#if cfg.render !== 'sheet' && cfg.family && !family}<p class="pnote" data-family-note>
      family {cfg.family}: this device does not sweep it, so one curve is drawn; the panel keeps it
      for a device that does
    </p>{/if}
  {#if built.ov?.warning}<p class="pwarn" title={built.ov.warning}>⚠ {built.ov.warning}</p>{/if}
  {#if built.gated}<p class="pwarn">
      ⚠ overlay hidden — {built.gated} family values exceed {LARGE_FAMILY}; showing the active
      device only
    </p>{/if}
  <!-- Per-table failures (e.g. one overlay degenerate) — only while others still draw; a fully
       undrawable panel reports through .perr above. -->
  {#if noiseNote}<p class="pnote" title={CONTROL_HELP.noiseSource} data-noise-note>
      {noiseNote}
    </p>{/if}
  {#if display}
    {#each built.ov?.notes ?? [] as note, t}
      {#if note}<p class="pwarn" title={note}>
          ⚠ {tablesAll[t]?.id.device ?? `table ${t}`}: {note}
        </p>{/if}
    {/each}
  {/if}

  {#if cfg.render === 'sheet'}
    {#if cfg.sheet || cfg.sheetLost}
      <!-- A sheet restored with a loss shows what it lost; one that could not be restored at all
           (no `sheet`) opens refused with the reason, its stored copy kept until a pick replaces it. -->
      <SheetPanel
        cfg={cfg.sheet ?? UNRESTORED_SHEET}
        restoreLost={cfg.sheetLost}
        unrestored={!cfg.sheet}
        restoreStored={cfg.sheetStored}
        cornersBefore={cfg.cornersBefore}
        sweep={cfg.sheetSweep ?? ''}
        sweep2={cfg.sheetSweep2 ?? ''}
        {bench}
        {styleVersion}
        onChange={(s) => onChange({ sheet: s })}
        onSweep={(s) => onChange({ sheetSweep: s })}
        onSweep2={(s) => onChange({ sheetSweep2: s })}
        onDismissCornersBefore={() => onChange({ cornersBefore: undefined })}
      />
    {:else}
      <p class="perr">this panel has no sheet</p>
    {/if}
  {:else if cfg.render === 'chart'}
    <div class="plotwrap">
      <div class="ylabel">{@render axisTitle('y', 'Y', cfg.yExpr, yLog, effScale.y)}</div>
      <div class="pchart" bind:this={el}></div>
      {#if display && display.mode === 'colorbar'}
        <div class="cbar" aria-hidden="true">
          <span class="ct">{formatSI(display.famMax)}{display.famUnit}</span>
          <div class="cstrip" style:background={cbarGradient}></div>
          <span class="ct">{formatSI(display.famMin)}{display.famUnit}</span>
          <div class="clabel">{@html qLabel(display.famName)}</div>
        </div>
      {/if}
    </div>
    <div class="xlabel">{@render axisTitle('x', 'X', cfg.xExpr, xLog, effScale.x)}</div>
  {:else if display?.data}
    <div class="ptable">
      <table>
        <thead>
          <tr>
            <th>{@html qLabel(cfg.xExpr)}</th>
            {#each seriesKey as s}<th>{@render sw(s.color)}{s.label}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each display.data.x as xv, r}
            <tr>
              <td>{fmt(xv)}</td>
              {#each display.data.lines as line}<td>{fmt(line[r])}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  <div class="pfoot">
    {#if opPoint}
      <strong>{@render sw(opPoint.color)}{opPoint.label}</strong>
      {#each OP_FIELDS as [label, key, unit]}<span>{label} {fmt(opPoint.q[key])}{unit}</span>{/each}
    {:else if display && display.mode === 'colorbar'}
      <span class="hint">hover a curve · color = {@html qLabel(display.famName)}</span>
    {:else if cursor}
      <span class="x">{cfg.xExpr} {fmt(cursor.x)}</span>
      {#each cursor.perLine as p}<span>{@render sw(p.color)}{fmt(p.value)}</span>{/each}
    {:else}
      {#each seriesKey as s}<span>{@render sw(s.color)}{s.label}</span>{/each}
    {/if}
  </div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    min-height: 300px;
    min-width: 0;
    border: 1px solid var(--rule);
    border-radius: 5px;
    padding: 0.35rem 0.45rem;
  }
  .ptools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    font-family: var(--mono);
    font-size: calc(0.8rem * var(--text-scale));
  }
  .ptools .grow {
    flex: 1 1 auto;
  }
  .axl {
    color: var(--faint);
    font-weight: 600;
  }
  .ex {
    width: 8rem;
    font: inherit;
    font-family: var(--mono);
    padding: 0.05rem 0.25rem;
  }
  .tiny {
    padding: 0 0.3rem;
  }
  .fam {
    font: inherit;
  }
  .rm {
    cursor: pointer;
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--field-edge);
    border-radius: 4px;
    padding: 0 0.35rem;
    line-height: 1.4;
  }
  .perr,
  .pwarn {
    margin: 0.15rem 0 0;
    color: var(--near);
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pnote {
    margin: 0.15rem 0 0;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plegend {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--muted);
  }
  .plegend label {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }
  .num {
    width: 2.8rem;
    font: inherit;
    font-family: var(--mono);
  }
  .inc {
    width: 9rem;
    font: inherit;
    font-family: var(--mono);
    padding: 0.05rem 0.25rem;
  }
  .of {
    color: var(--faint);
    white-space: nowrap;
  }
  .plotwrap {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
  }
  .pchart {
    flex: 1 1 auto;
    min-height: 0;
    /* min-width:0 lets the chart shrink below the uPlot canvas's current width when the column
       count grows (else a chart sized in 1-col can't shrink back and overflows its neighbor). */
    min-width: 0;
    /* room for the rotated Y-axis label strip; tracks the axis-title font so a larger title
       can't overlap the plot. */
    margin-left: calc(var(--font-axis-title) + 0.5rem);
  }
  .cbar {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.2rem;
    width: 2.6rem;
    padding-left: 0.2rem;
    font-size: calc(0.68rem * var(--text-scale));
    color: var(--muted);
  }
  .cstrip {
    flex: 1 1 auto;
    width: 0.7rem;
    border-radius: 2px;
    border: 1px solid var(--rule);
  }
  .ct {
    white-space: nowrap;
  }
  .clabel {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    font-size: var(--font-axis-title);
    color: var(--muted);
  }
  .ylabel {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: calc(var(--font-axis-title) + 0.5rem);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--font-axis-title);
    color: var(--muted);
  }
  .ylabel .axlabel {
    transform: rotate(-90deg);
    white-space: nowrap;
  }
  .xlabel {
    text-align: center;
    font-size: var(--font-axis-title);
    color: var(--muted);
    padding-top: 0.05rem;
  }
  /* Axis titles double as the linear⇄log toggle; reset the button chrome so they read as labels. */
  .axlabel {
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .logtag {
    font-size: 0.8em;
    color: var(--faint);
  }
  .ptable {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    margin-top: 0.25rem;
  }
  .ptable table {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    width: 100%;
  }
  .ptable th,
  .ptable td {
    padding: 0.05rem 0.5rem;
    text-align: right;
    white-space: nowrap;
  }
  .ptable th {
    position: sticky;
    top: 0;
    background: var(--bg);
    text-align: right;
    font-weight: 600;
    border-bottom: 1px solid var(--rule);
  }
  .ptable th:first-child,
  .ptable td:first-child {
    text-align: left;
    color: var(--faint);
  }
  .pfoot {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem 0.7rem;
    align-items: center;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
    padding-top: 0.2rem;
  }
  .pfoot span {
    display: inline-flex;
    align-items: center;
  }
  .pfoot .x {
    color: var(--faint);
  }
  .sw {
    display: inline-block;
    width: 0.65em;
    height: 0.65em;
    border-radius: 2px;
    margin-right: 0.3em;
  }
</style>
