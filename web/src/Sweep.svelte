<script lang="ts" module>
  import type { LinedSheet, ConditionRun } from '@gmid/mostab-core';

  /** How the panel names what a sweep shows. */
  export interface SweepWords {
    /** Whose hardware a design has that is checked at another condition. */
    readonly hardware: string;
    /** One line of the chart: a check, or the worst margin at an end of the operating range. */
    readonly seriesLabel: (r: { id: string; endName?: string }) => string;
    readonly sizedWords: (r: ConditionRun) => string;
  }
</script>

<script lang="ts">
  // The Sweep tab of a sheet panel: one choice moves across its range, and the chart shows the margin of
  // every check, or one result. A second choice gives the place of the chart to the map.
  import {
    addressOf,
    choiceSpanText,
    MARGIN_PCT_CAP,
    conditionKeyId,
    rangePoints,
    namedResults,
    isPureNumberUnit,
    displayConversion,
    type SheetCheck,
    paramLabelOf,
    formatDisplay,
    paramLabel,
    spellUnit,
    formatSI,
    type CompliancePoint,
    type Line,
  } from '@gmid/mostab-core';
  import { SERIES, LINE, checkLineStyles, type ChartData, type LineStyle } from './chart';
  import { chartHost } from './chartHost.svelte';
  import { valueWithUnit, resultText, takesNoPrefix } from './labels';
  import { CONTROL_HELP } from './help';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import ResultOptions from './ResultOptions.svelte';
  import type { UnderChart } from './ChoiceRange.svelte';
  import { gapSentences, markedParts, partRows, plottedGaps, type Sentence } from './sweepwords';
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import type { SweepHost } from './sweepHost.svelte';

  let {
    calculation,
    doc,
    host,
    onSweep,
    onSweep2,
    shown,
    noChoices,
    words,
    pointLines,
    links,
    styleVersion,
    feasible,
    mapControls,
    choiceMap,
  }: {
    calculation: Calculation;
    /** The sheet as the designer wrote it. */
    doc: LinedSheet;
    host: SweepHost;
    onSweep: (address: string) => void;
    onSweep2: (address: string) => void;
    /** Whether the tab is open. */
    shown: boolean;
    /** Why no choice can be swept. */
    noChoices: string;
    words: SweepWords;
    /** Why a point has no result. */
    pointLines: (r: ConditionRun, pt: CompliancePoint) => readonly Line[];
    /** What the names in a line lead to. */
    links: ItemLinks;
    styleVersion: number;
    /** The feasible range of the choice that is swept, under the chart. */
    feasible: Snippet<[Omit<UnderChart, 'lead'>]>;
    /** The map of two choices, which takes the place of the chart when a second one is picked: its
     *  controls, and the map itself. */
    mapControls: Snippet;
    choiceMap: Snippet;
  } = $props();

  const { busy, condText, multi, rrCut, runs } = $derived(calculation);
  const { sweepable, sweepable2, active, active2 } = $derived(host.choices);
  const { key: sweepKey, run: sweepRun, ready: sweepReady, swept } = $derived(host);
  const { hardware, seriesLabel, sizedWords } = $derived(words);
  const twoD = $derived(active2 !== ''); // active2 is only ever set while `active` is

  const fmt = (v: number | undefined): string =>
    v == null || !Number.isFinite(v) ? '—' : formatSI(v);

  /** The range points the selection counts on this sheet (rangePoints of the cut sheet). */
  const rangeCount = $derived(rangePoints(rrCut).length);
  /** The quantities the corner check moves, as the controls and notes name them: the selection's
   *  operating axes. */
  const cornerParams = $derived((rrCut.operatingAxes ?? []).map((a) => a.param));
  const cornerParamsText = $derived(
    cornerParams.length === 0
      ? 'The corner quantities'
      : cornerParams.length < 3
        ? cornerParams.join(' and ')
        : `${cornerParams.slice(0, -1).join(', ')} and ${cornerParams[cornerParams.length - 1]}`,
  );
  const stayWords = $derived(
    cornerParams.length === 1 ? 'stays at its design value' : 'stay at their design values',
  );
  /** `4 VDD and CL corners`: how many corners the check adds, and over what. */
  const cornersWords = $derived(
    `${rangeCount}${cornerParams.length ? ` ${cornerParamsText}` : ''} ${rangeCount === 1 ? 'corner' : 'corners'}`,
  );
  /** The swept param as its field shows it: in its display unit where it has one (a gain ratio
   *  in dB, a slew rate in V/µs). The sweep's values stay in SI; only what is shown converts. */
  const sweptParam = $derived(doc.params.find((p) => p.name === active));
  // A sweep that reaches a value the display unit cannot write (a gain of zero or below has no
  // dB) is drawn and written in its own unit, as such a field reads.
  const sweptConv = $derived.by(() => {
    const c = displayConversion(sweptParam?.unit, sweptParam?.displayUnit);
    return c && (swept?.x ?? []).every((v) => Number.isFinite(c.to(v))) ? c : undefined;
  });
  /** The swept parameter's unit as its field shows it: the caption's and the axis title's. */
  const sweptUnit = $derived(sweptConv?.unit ?? swept?.unit ?? '');
  /** A swept value at the place it is drawn along the chart's x axis. */
  const shownX = (v: number): number => (sweptConv ? sweptConv.to(v) : v);
  /** The swept param as the sheet names it. */
  const activeLabel = $derived(paramLabelOf(doc, active));
  /** A value of the swept param, as every reader writes one: with its prefix and unit, in the
   *  unit its field shows. */
  const sweptText = (v: number): string =>
    !Number.isFinite(v)
      ? '—'
      : sweptConv
        ? formatDisplay(v, sweptParam?.unit, sweptParam?.displayUnit, true, true)
        : valueWithUnit(v, spellUnit(sweptUnit));
  /** An axis title: the quantity and, where it has one, its unit in brackets. */
  const axisTitle = (name: string, unit: string): string => (unit ? `${name} (${unit})` : name);

  // What the sweep draws: every check's margin (''), or one named result of the sheet, by name.
  let plotPick = $state('');
  /** The results that the sweep offers before it has an answer. */
  const resultNames = $derived(namedResults(doc).map((r) => r.name));
  const plotNames = $derived(swept?.values.map((c) => c.name) ?? resultNames);
  // A pick holds while a new sweep is on its way, and after it where the sweep has that result.
  const plotted = $derived(!swept || plotNames.includes(plotPick) ? plotPick : '');
  /** The plotted result's curve on the sweep shown. */
  const curve = $derived(plotted ? swept?.values.find((c) => c.name === plotted) : undefined);
  const curveUnit = $derived(spellUnit(curve?.unit ?? ''));

  // One line per requirement and advisory check, margin as a percentage, styled by the check's kind
  // and then its order: requirements in the four series hues, 2 px; advisory checks dashed in
  // muted ink (never gate). The physical limits are one line, at each value the tightest of them.
  // Drawn bottom to top: that line, the advisory checks, then the requirements, so nothing covers
  // them. The y = 0 line is the pass line, where a check sits exactly on its limit.
  //
  // The y range is linear and FIXED at ±MARGIN_CLIP %. Checks like slew rate scale linearly with
  // the swept current and run to several thousand percent, which auto-scales every check near its
  // boundary into one flat band at y = 0 — hiding the only thing the chart is for. Past the range a
  // line runs on in a strip MARGIN_STRIP px tall beyond the cut, on a compressed scale, so a line
  // that passes by far is still drawn; the numbers are not clamped and the checks table carries
  // exact values.
  const MARGIN_CLIP = 100;
  const MARGIN_STRIP = 20;
  /** The plot's height: a third of its width, between 320 and 480 px. */
  const PLOT_ASPECT = { ratio: 1 / 3, min: 320, max: 480 } as const;
  /** The physical limits' one line: ink, solid, its own width. */
  const LIMITS_STYLE: LineStyle = { ...checkLineStyles(['physical'])[0], label: true };
  /** Where a margin line leaves the window, as its key says it: "above 100 %" or "below −100 %",
   *  both in the order the line makes them; '' where it stays inside. The chart's end labels say
   *  the same where they are drawn; the key says it always, so it carries every clip where the
   *  names fall back to it. */
  const clipsOf = (pct: readonly (number | null)[]): string => {
    const above = pct.findIndex((m) => m != null && m * 100 > MARGIN_CLIP);
    const below = pct.findIndex((m) => m != null && m * 100 < -MARGIN_CLIP);
    const said = [
      { at: above, text: `above ${MARGIN_CLIP}\u00a0%` },
      { at: below, text: `below −${MARGIN_CLIP}\u00a0%` },
    ].filter((c) => c.at >= 0);
    return said
      .sort((a, b) => a.at - b.at)
      .map((c) => c.text)
      .join(', ');
  };
  /** One style per drawn line, in the order the chart strokes them; the key reads the same. */
  const lineStyles = $derived.by((): LineStyle[] => {
    if (!swept) return [];
    if (plotted) return [{ color: SERIES[0], width: LINE.requirement, dash: null, label: true }];
    // Every drawn line is named at its end, so each can be matched to its name.
    return checkLineStyles(swept.checks.map((r) => r.kind)).map((l) => ({ ...l, label: true }));
  });
  /** The physical limits, by check index. */
  const physical = $derived(
    (swept?.checks ?? []).flatMap((r, i) => (r.kind === 'physical' ? [i] : [])),
  );
  /** Whether a margin has a percentage. One against a limit of 0 has none, for example the voltage across
   *  a current source. */
  const hasPercentage = (m: number): boolean => Math.abs(m) <= MARGIN_PCT_CAP;
  /** The physical limits as one line: at each sample the smallest margin among them (in %) and
   *  which of them it is (an index into `physical`). A limit that holds without a percentage is never the
   *  tightest. Where any other of them has no percentage, the tightest is not known, and the line has a
   *  gap. */
  const limits = $derived.by(
    (): { values: (number | null)[]; binding: (number | null)[] } | null => {
      if (!swept || !physical.length) return null;
      const values: (number | null)[] = [];
      const binding: (number | null)[] = [];
      for (let k = 0; k < swept.x.length; k++) {
        let v: number | null = null;
        let b: number | null = null;
        for (let m = 0; m < physical.length; m++) {
          const x = swept.checks[physical[m]].marginPct[k];
          if (x != null && x > 0 && !hasPercentage(x)) continue;
          if (x == null || !hasPercentage(x)) {
            v = b = null;
            break;
          }
          if (v == null || x < v) {
            v = x;
            b = m;
          }
        }
        values.push(v == null ? null : v * 100);
        binding.push(b);
      }
      return { values, binding };
    },
  );
  /** What the margin chart draws, bottom to top: the physical limits' one line ('limits'), the
   *  advisory checks, then the requirements; each check by its index. */
  const drawnLines = $derived.by((): (number | 'limits')[] => {
    const of = (kind: SheetCheck['kind']): number[] =>
      (swept?.checks ?? []).flatMap((r, i) => (r.kind === kind ? [i] : []));
    return [...(physical.length ? (['limits'] as const) : []), ...of('advisory'), ...of('spec')];
  });
  /** Whether the margin chart shows a miss at the sample `k`. Only a line that is drawn below 0 shows one, so a margin
   *  without a percentage shows none. */
  const showsMiss = $derived.by(() => {
    const requirements = (swept?.checks ?? []).filter((c) => c.kind === 'spec');
    const isBelow = (m: number | null): boolean => m != null && m < 0 && hasPercentage(m);
    return (k: number): boolean =>
      requirements.some((c) => isBelow(c.marginPct[k])) || (limits?.values[k] ?? 0) < 0;
  });
  /** The parts of the sweep that the chart marks. One plotted result has no line that shows a miss, so its gaps there
   *  are marked too. */
  const gaps = $derived(swept && curve ? plottedGaps(swept, showsMiss, curve) : []);
  const parts = $derived(swept ? markedParts(swept, showsMiss, gaps) : []);
  /** The rows under the chart, one for each reason of a marked part. */
  const rows = $derived(swept ? partRows(swept, parts, condText(swept.base), gaps) : []);
  const chartData = $derived.by((): ChartData | null => {
    if (!swept || swept.x.length === 0) return null;
    const common = {
      spans: parts.map((p) => ({
        lo: shownX(p.lo),
        hi: shownX(p.hi),
        mark: p.mark,
        label: p.label,
        // The dots stand below the pass line of the margins. One result has no such line.
        ...(p.mark === 'dots' && !plotted ? { top: 0 } : {}),
      })),
      // A param that is a pure number reads its ticks as its field reads it: a plain number.
      xPlain: !sweptConv && isPureNumberUnit(swept.unit),
      plotAspect: PLOT_ASPECT,
    };
    const styled = (shown: LineStyle[]) => ({
      lineColors: shown.map((l) => l.color),
      lineWidth: shown.map((l) => l.width),
      lineDash: shown.map((l) => l.dash),
      endLabels: shown.map((l) => l.label),
    });
    // Drawn along the axis in the unit the param's field shows.
    const x = swept.x.map(shownX);
    // One named result: its own scale, a gap wherever a sample does not determine it.
    if (plotted)
      return curve
        ? {
            x,
            lines: [curve.y],
            lineLabels: [resultText(curve.name)],
            ...common,
            ...styled(lineStyles),
            yPlain: takesNoPrefix(curve.unit),
          }
        : null;
    const checks = swept.checks;
    const env = limits;
    const pct = (m: readonly (number | null)[]) =>
      m.map((v) => (v == null || !hasPercentage(v) ? null : v * 100));
    const name = (m: number | null): string => (m == null ? '' : seriesLabel(checks[physical[m]]));
    // The limits' line is named at its end by the limit that binds there.
    const lastBinding = env?.binding.findLast((b) => b != null) ?? null;
    return {
      x,
      lines: drawnLines.map((d) => (d === 'limits' ? env!.values : pct(checks[d].marginPct))),
      lineLabels: drawnLines.map((d) =>
        d === 'limits' ? 'physical limits' : seriesLabel(checks[d]),
      ),
      endLabelText: drawnLines.map((d) =>
        d === 'limits' ? name(lastBinding) || 'physical limits' : seriesLabel(checks[d]),
      ),
      ...common,
      ...styled(drawnLines.map((d) => (d === 'limits' ? LIMITS_STYLE : lineStyles[d]))),
      // Where a leader must give way, a requirement keeps its leader longest, the limits least.
      linePriority: drawnLines.map((d) => (d === 'limits' ? 0 : checks[d].kind === 'spec' ? 2 : 1)),
      yRange: [-MARGIN_CLIP, MARGIN_CLIP],
      yStrips: { px: MARGIN_STRIP, unit: '%' },
      // A margin past the cut says so beside its name.
      clipNotes: { above: `above ${MARGIN_CLIP}\u00a0%`, below: `below −${MARGIN_CLIP}\u00a0%` },
      ...(env
        ? {
            envelope: {
              line: 0,
              members: physical.map((i) => ({
                label: seriesLabel(checks[i]),
                values: pct(checks[i].marginPct),
              })),
              binding: env.binding,
            },
          }
        : {}),
    };
  });
  /** The key's groups, by kind (the chart draws its lines in the sheet's order of checks), each
   *  saying how its lines are drawn and what they do. */
  const KEY_GROUPS: readonly { kind: SheetCheck['kind']; label: string }[] = [
    { kind: 'spec', label: 'Critical requirements:' },
    { kind: 'advisory', label: 'Advisory, dashed, never decide the verdict:' },
  ];
  /** Whether a line stays level across the sweep: it has a margin at every sample, and every one
   *  is the same, so the check does not depend on the swept param. */
  const levelLine = (m: readonly (number | null)[]): boolean =>
    m.length > 1 &&
    m.every((x) => x != null && Math.abs(x - m[0]!) <= 1e-9 * Math.max(1, Math.abs(m[0]!)));
  /** The key's swatch for a line: its colour, width and dash, drawn as a short stroke. */
  const swatchStyle = (l: LineStyle | undefined): string =>
    l
      ? `border-top: ${l.width}px ${l.dash ? 'dashed' : 'solid'} ${l.color}`
      : 'border-top: 2px solid var(--ink)';

  /** How the sentences of the caption name what the sweep holds. */
  const sweepNames = $derived({
    param: activeLabel,
    value: sweptText,
  });
  const gapNote = $derived(swept && curve ? gapSentences(swept, curve, parts, sweepNames) : []);
  /** Why there is no design to sweep at the chart's condition, as its corner says it. */
  const noSweepLines = $derived(
    sweepRun && !sweepReady && sweepRun.points[0] ? pointLines(sweepRun, sweepRun.points[0]) : [],
  );

  // The embedded uPlot chart, owned outside Svelte via the shared host: destroyed on
  // leaving sweep mode, refit in place on data edits, restyled on a theme/font change.
  let el: HTMLDivElement | undefined = $state();
  /** Where the plot of the chart starts and ends across, in CSS px. */
  let plot = $state.raw({ from: 0, to: 0 });
  /** The place of a value along the axis of the chart, in percent. */
  const along = (v: number): number => {
    const x = chartData?.x ?? [];
    const [first, last] = [x[0], x[x.length - 1]];
    return last > first ? (100 * (shownX(v) - first)) / (last - first) : 50;
  };
  const sweepChart = chartHost({
    el: () => el,
    data: () => chartData,
    active: () => active !== '' && !twoD && shown,
    styleVersion: () => styleVersion,
    // The chart can draw inside the callback that watches its size. The bar changes its width in the next
    // frame, because the browser reports a second change of size in that callback as an error.
    onPlot: (from, to) => {
      if (plot.from !== from || plot.to !== to) requestAnimationFrame(() => (plot = { from, to }));
    },
  });
</script>

<!-- Sentences of a sweep in a row, each reason followed by its item's own text one click away. -->
{#snippet sentences(list: readonly Sentence[])}
  {#each list as s, k (k)}{@const why = s.why ?? []}{k ? ' ' : ''}{s.text}{#if s.clause}<ItemLine
        line={s.clause}
        {links}
      />.{/if}{why.length ? ' ' : ''}{#if why.length}<details
        class="swhy cwhy stopwhy"
        data-stop-why
      >
        <summary>why</summary>
        {#each why as l, i (i)}<p><ItemLine line={l} {links} /></p>{/each}
      </details>{/if}{/each}
{/snippet}

{#if !sweepable.length}
  <p class="feas" data-no-sweep>
    {noChoices}
  </p>
{/if}
<div class="sctl">
  <span class="stools">
    {#if sweepable.length}
      <label class="swsel" title={CONTROL_HELP.sheetSweep}>
        sweep
        <select
          value={addressOf(active)}
          onchange={(e) => onSweep((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">off</option>
          {#each sweepable as p}<option value={addressOf(p.name)}>{paramLabel(p)}</option>{/each}
        </select>
      </label>
    {/if}
    {#if active && sweepable2.length}
      <label class="swsel2" title={CONTROL_HELP.sheetSweep2}>
        ×
        <select
          value={addressOf(active2)}
          onchange={(e) => onSweep2((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">off</option>
          {#each sweepable2 as p}<option value={addressOf(p.name)}>{paramLabel(p)}</option>{/each}
        </select>
      </label>
    {/if}
    <!-- Each sample also asked at every range point the selection counts: off by default. -->
    {#if active && !twoD && rangeCount}
      <label class="swrange" title={CONTROL_HELP.sweepRange}>
        <input type="checkbox" data-sweep-range bind:checked={host.range} />Also check each design
        at the {cornersWords} ({1 + rangeCount} times the evaluations)
      </label>
    {/if}
    <!-- With several conditions on the page the chart still draws one: this one. -->
    {#if active && !twoD && multi && runs.length}
      <label class="swsel" title={CONTROL_HELP.sweepAt}>
        at
        <select
          data-sweep-at
          value={sweepKey ? conditionKeyId(sweepKey) : ''}
          onchange={(e) => host.pick((e.currentTarget as HTMLSelectElement).value)}
        >
          {#each runs as r (conditionKeyId(r.key))}
            <option value={conditionKeyId(r.key)}>{condText(r.key)}, {sizedWords(r)}</option>
          {/each}
        </select>
      </label>
    {/if}
    {#if active && !twoD && plotNames.length}
      <label class="swplot" title={CONTROL_HELP.sweepPlot}>
        plot
        <select
          data-plot
          value={plotted}
          onchange={(e) => (plotPick = (e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">margins</option>
          <ResultOptions names={plotNames} />
        </select>
      </label>
    {/if}
    {#if twoD}{@render mapControls()}{/if}
  </span>
</div>
{#if shown}
  {#if twoD}
    {@render choiceMap()}
  {:else if active && chartData && !twoD && swept}
    {@const at = condText(swept.key)}
    <!-- Which of the two curves this is: the design sized at the chart's condition at every
         sample, or the design sized at the base and held there. -->
    {#if curve}
      <div
        class="scap"
        data-sweep-caption
        data-sweep-design={swept.design}
        data-plot-curve={curve.name}
      >
        The curve is <b>{resultText(curve.name)}</b>{#if curveUnit}&nbsp;in {curveUnit}{/if} against
        <b>{activeLabel}</b>{#if sweptUnit}&nbsp;in {spellUnit(sweptUnit)}{/if} at
        <b>{at}</b>, {swept.design === 'checked'
          ? `with ${hardware} checked there unchanged`
          : 'with the design re-sized for each value'}. {@render sentences(gapNote)}
      </div>
    {:else}
      <div class="scap" data-sweep-caption data-sweep-design={swept.design}>
        {#if swept.design === 'checked'}
          Each line is one check’s margin at <b>{at}</b> for {hardware}, built once and kept as
          <b>{activeLabel}</b>
          changes{#if swept.range === 'checked'}; a corner line is that design’s worst margin at
            that corner{/if}.
        {:else}
          Each line is one check’s margin with the design re-sized at <b>{at}</b> for each value of
          <b>{activeLabel}</b>{#if swept.range === 'checked'}; a corner line is each design’s worst
            margin at that corner{/if}.
        {/if}
        Above 0 the check passes. Critical requirements are in colour, advisory ones dashed; the physical
        limits are one line, the tightest of them, dotted where it is below 0. Past ±{MARGIN_CLIP}&nbsp;%
        a line runs on in a strip beyond the cut.
      </div>
    {/if}
    {#if rangeCount && swept.range !== 'checked'}
      <div class="scap" data-range-not-checked>
        {cornerParamsText}
        {stayWords} along the curves. To check the corners too, tick “Also check each design at the
        {cornersWords}”.
      </div>
    {/if}
    {#if host.kept.note}
      <div class="scap" data-kept-lengths>{host.kept.note}</div>
    {/if}
    <div class="schart">
      <div class="scy" data-axis-title="y">
        {curve ? axisTitle(resultText(curve.name), curveUnit) : 'margin (%)'}
      </div>
      <div
        class="pchart"
        bind:this={el}
        data-marks={parts.map((p) => `${p.mark} ${fmt(p.lo)}–${fmt(p.hi)}`).join(', ')}
        data-x-range={chartData?.x.length
          ? `${fmt(chartData.x[0])}–${fmt(chartData.x[chartData.x.length - 1])}`
          : ''}
      ></div>
      <div class="scx" data-axis-title="x">
        {axisTitle(paramLabelOf(doc, active), spellUnit(sweptUnit || '1'))}
      </div>
      <div class="srange" data-sweep-range-of={addressOf(active)}>
        {@render feasible({ ...plot, along })}
      </div>
    </div>
    <!-- Colour key: every line, with its own colour, width and dash, grouped by what it is, so
         a line the chart does not label at its end is still named. The chart labels the
         requirement lines at their right ends where it is wide enough; this key is the complete
         one. A line that stays level across the sweep is marked so. -->
    <div class="skey">
      {#if curve}<span class="kitem" data-line-kind="curve"
          ><i style={swatchStyle(lineStyles[0])}></i>{resultText(curve.name)}</span
        >{:else}
        <span class="kzero" data-key-zero
          ><i class="zsw"></i>&nbsp;the pass line at 0&nbsp;%: a check on its limit; above it, the
          check passes</span
        >
        {#each KEY_GROUPS as g (g.kind)}
          {@const members = swept.checks
            .map((r, i) => ({ r, i }))
            .filter(({ r }) => r.kind === g.kind)}
          {#if members.length}
            <span class="kgroup" data-key-group={g.kind}>
              <span class="klabel">{g.label}</span>
              {#each members as { r, i } (i)}
                {@const flat = levelLine(r.marginPct)}
                {@const clips = clipsOf(r.marginPct)}
                <span
                  class="kitem"
                  class:req={r.kind === 'spec'}
                  data-line-kind={r.kind}
                  data-check={r.rangeEnd ? undefined : r.id}
                  data-line-color={lineStyles[i]?.color}
                  data-level={flat ? '' : undefined}
                  title={flat ? `${seriesLabel(r)} does not move with ${active}` : undefined}
                  ><i style={swatchStyle(lineStyles[i])}></i><span class="ktext"
                    >{seriesLabel(r)}{#if flat}&nbsp;·&nbsp;level{/if}{#if clips}&nbsp;<span
                        class="kclip"
                        data-clip={clips}>·&nbsp;{clips}</span
                      >{/if}</span
                  ></span
                >
              {/each}
            </span>
          {/if}
        {/each}
        {#if physical.length}
          {@const clips = limits
            ? clipsOf(limits.values.map((v) => (v == null ? null : v / 100)))
            : ''}
          <!-- The physical limits are one entry, as they are one line. Hovering it (or the line)
               draws each of them faintly, the binding one heavier, named with its value. -->
          <span class="kgroup" data-key-group="physical">
            <button
              type="button"
              class="kitem klimits"
              data-line-kind="physical"
              data-limits={physical.length}
              data-line-color={LIMITS_STYLE.color}
              title={physical.map((i) => seriesLabel(swept.checks[i])).join(', ')}
              onmouseenter={() => sweepChart.adapter()?.showLimits(true)}
              onmouseleave={() => sweepChart.adapter()?.showLimits(false)}
              onfocus={() => sweepChart.adapter()?.showLimits(true)}
              onblur={() => sweepChart.adapter()?.showLimits(false)}
              ><i style={swatchStyle(LIMITS_STYLE)}></i><span class="ktext"
                >physical limits ({physical.length}){#if clips}&nbsp;<span
                    class="kclip"
                    data-clip={clips}>·&nbsp;{clips}</span
                  >{/if}</span
              ></button
            >
          </span>
        {/if}
      {/if}
    </div>
    <!-- The key of the marks: a row for each marked part, with its values and its reason. -->
    {#if rows.length}
      <div class="parts" data-marked-parts>
        {#each rows as r (`${r.mark} ${r.lo}`)}
          <div class="part" data-part={r.mark}>
            <i class="swatch {r.mark}" aria-hidden="true"></i>
            <span>{r.label}</span>
            <span class="values" data-part-values>{choiceSpanText(r.lo, r.hi, sweptParam)}</span>
            <div class="reason">
              <ItemLine line={r.reason} {links} />
              {#if r.why.length}<details class="swhy cwhy" data-stop-why>
                  <summary>why</summary>
                  <p>
                    At {choiceSpanText(r.at, r.at, sweptParam)}:
                    {#each r.why as l, i (i)}{i ? ' ' : ''}<ItemLine line={l} {links} />{/each}
                  </p>
                </details>{/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {:else if active && busy('sweep')}
    <!-- The sweep is running in the background; the chart appears here when it is done. -->
    <p class="feas sbusy" data-sweeping>sweeping {activeLabel}…</p>
  {:else if active && sweepKey && sweepRun && !sweepReady}
    <!-- The sweep is a statement about a design, and there is no design here yet. -->
    <p class="feas" data-no-sweep>
      There is no design to sweep at {condText(sweepKey)}.
      {#each noSweepLines as l, k (k)}{k ? ' ' : ''}<ItemLine line={l} {links} />{/each}
    </p>
  {/if}
{/if}

<style>
  .swsel select,
  .swsel2 select,
  .swplot select {
    font: var(--t-row);
    font-size: var(--row);
    height: var(--h-field);
  }
  .swsel,
  .swsel2,
  .swplot,
  .swrange {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    color: var(--muted);
  }
  .srange {
    grid-column: 2;
    grid-row: 3;
    min-width: 0;
    font: var(--t-row);
  }
  /* The sweep chart with its axis titles, laid out like the map: y title left, x title below. */
  .schart {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-rows: auto auto;
    gap: 0.1rem 0.2rem;
    min-width: 0;
  }
  /* The chart sets its own height: its plot a third of its width, between 320 and 480 px. */
  .pchart {
    grid-column: 2;
    grid-row: 1;
    min-width: 0;
  }
  .scy {
    grid-column: 1;
    grid-row: 1;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    justify-self: center;
    align-self: center;
    font-size: calc(0.72rem * var(--text-scale));
    opacity: 0.85;
    white-space: nowrap;
  }
  .scx {
    grid-column: 2;
    grid-row: 2;
    text-align: center;
    font-size: calc(0.72rem * var(--text-scale));
    opacity: 0.85;
    white-space: nowrap;
  }
  /* Colour key for the margin chart — the chart canvas carries no legend of its own. */
  .skey {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: calc(0.72rem * var(--text-scale));
    font-family: var(--sans);
  }
  .kgroup {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.7rem;
  }
  .klabel {
    font-family: var(--sans);
    color: var(--muted);
  }
  .kitem {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--muted);
  }
  .kitem.req {
    color: var(--ink);
  }
  .kzero {
    color: var(--muted);
  }
  /* The zero band's swatch, as the chart draws it: a soft, heavy ink stroke. */
  .zsw {
    display: inline-block;
    vertical-align: middle;
    width: 0.9rem;
    border-top: 3px solid var(--ink);
    opacity: 0.3;
  }
  .kitem {
    white-space: nowrap;
  }
  .kclip {
    color: var(--muted);
  }
  /* The physical limits' entry is a button only so that it can be hovered and focused. */
  .klimits {
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: default;
  }
  .kitem i {
    flex: none;
    width: 0.9rem;
    height: 0;
  }
  .parts {
    display: grid;
    grid-template-columns: auto auto auto minmax(0, 1fr);
    gap: var(--s-1) var(--s-3);
    align-items: baseline;
    margin-top: var(--s-2);
    font: var(--t-row);
  }
  .part {
    display: contents;
  }
  .values {
    font: var(--t-value);
    white-space: nowrap;
  }
  /* "why" stands behind the reason, on its line. */
  .reason details,
  .reason summary {
    display: inline;
    margin: 0;
  }
  .reason summary {
    font-size: inherit;
    list-style: none;
  }
  .reason p {
    color: var(--muted);
  }
  /* The same mark as on the chart, small. */
  .swatch {
    align-self: start;
    width: 1.4rem;
    height: 0.9rem;
    margin-top: 0.15rem;
    border: 1px solid var(--field-edge);
    border-radius: 2px;
  }
  .swatch.hatch {
    background: repeating-linear-gradient(-45deg, var(--rule) 0 2px, transparent 2px 5px);
  }
  .swatch.cross {
    background:
      repeating-linear-gradient(-45deg, var(--faint) 0 1px, transparent 1px 5px),
      repeating-linear-gradient(45deg, var(--faint) 0 1px, transparent 1px 5px);
  }
  .swatch.dots {
    background: radial-gradient(var(--fail) 0.8px, transparent 1px) 0 0 / 4px 4px;
  }
  @media (max-width: 600px) {
    .parts {
      grid-template-columns: auto auto minmax(0, 1fr);
    }
    .reason {
      grid-column: 2 / -1;
      margin-bottom: var(--s-1);
    }
  }
  /* The text behind a sentence's "why" is set in from the sentences, so the next one reads apart. */
  .stopwhy[open] {
    margin-bottom: var(--s-1);
  }
  .stopwhy p {
    padding-left: var(--s-4);
  }
</style>
