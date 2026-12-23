<script lang="ts">
  // The 2-D map of a sheet over two of its parameters: one cell per pair of values, each one design
  // sized at its own values. The fill is one hue, light to dark, for how much margin the limiting
  // requirement has left; a non-compliant cell is dotted in the failure colour, an infeasible one
  // cross-hatched, an undetermined one plain grey, so the verdicts read apart without hue alone. A
  // map of one named result takes its colour from the colormap instead, on the stretch of it that
  // holds contrast against the ground. Hovering names the cell; clicking writes its two values into
  // the sheet. Painted by hand on a canvas, reading the colour tokens at draw time.
  import {
    VERDICT_WORDS,
    gapGroups,
    lineText,
    outsideMessage,
    stopFix,
    upperFirst,
    formatQuantity,
    formatAxisTicks,
    formatPlainTicks,
    isPureNumberUnit,
    spellUnit,
    displayConversion,
    formatDisplay,
    type DisplayConversion,
    type DesignVerdict,
    type SheetSweep2,
  } from '@gmid/mostab-core';
  import { drawPattern, LOOK } from './verdict';
  import { viridis, viridisSpan, rgbOf } from './colormap';
  import { valueWithUnit } from './labels';
  import { pct } from './eng';
  import type { Snippet } from 'svelte';
  import { mapSentences, withKept, type KeptLength, type Sentence } from './sweepwords';

  let {
    map,
    xName,
    yName,
    design,
    styleVersion,
    checkText,
    onSet,
    xParam = {},
    yParam = {},
    kept = [],
    sentences,
  }: {
    map: SheetSweep2;
    /** Each swept param's unit and the display unit its field shows, if any: the axis, the cell
     *  readout and the design line read in the field's unit. */
    xParam?: { unit?: string; displayUnit?: string };
    yParam?: { unit?: string; displayUnit?: string };
    /** The two swept parameters, as the sheet names them. */
    xName: string;
    yName: string;
    /** The design as set: where the cell outlined in ink sits. */
    design: { x?: number; y?: number };
    styleVersion: number;
    /** A check id in words. */
    checkText: (id: string) => string;
    /** The found lengths that every cell keeps. */
    kept?: readonly KeptLength[];
    /** Writes a cell's two values into the sheet. */
    onSet: (x: number, y: number) => void;
    /** Writes sentences with their "why", as under the sweep. */
    sentences: Snippet<[readonly Sentence[]]>;
  } = $props();

  /** The margin at which the fill reaches its darkest: more room than this reads alike. */
  const FULL_MARGIN = 0.6;

  /** The fill and pattern ink of each verdict that is not drawn as a margin; the pattern is the
   *  verdict's own (LOOK). A feasible cell with no measured margin is drawn plain in the ok tint. */
  const CELL: Readonly<
    Record<Exclude<DesignVerdict, 'feasible'> | 'unmeasured', { fill: string; ink: string }>
  > = {
    'non-compliant': { fill: '--fail-tint', ink: '--fail' },
    infeasible: { fill: '--bg', ink: '--ink' },
    undetermined: { fill: '--muted', ink: '--muted' },
    unmeasured: { fill: '--ok-tint', ink: '--ok' },
  };
  type CellVerdict = keyof typeof CELL;

  let canvas: HTMLCanvasElement | undefined = $state();
  let tip = $state('');

  const nx = $derived(map.x.length);
  const ny = $derived(map.y.length);
  /** An axis's display conversion: the one its param's field shows, where every value of the axis
   *  can be written in it (a gain of zero or below has no dB). */
  const convOf = (
    q: { unit?: string; displayUnit?: string },
    vals: readonly number[],
  ): DisplayConversion | undefined => {
    const c = displayConversion(q.unit, q.displayUnit);
    return c && vals.every((v) => Number.isFinite(c.to(v))) ? c : undefined;
  };
  const convX = $derived(convOf(xParam, map.x));
  const convY = $derived(convOf(yParam, map.y));
  const fmtX = (v: number) =>
    convX
      ? formatDisplay(v, xParam.unit, xParam.displayUnit, true, true)
      : valueWithUnit(v, map.unitX);
  const fmtY = (v: number) =>
    convY
      ? formatDisplay(v, yParam.unit, yParam.displayUnit, true, true)
      : valueWithUnit(v, map.unitY);

  /** The cell nearest the design as set, or null where the design lies off the plane. */
  const designCell = $derived.by((): { xi: number; yi: number } | null => {
    const near = (vs: readonly number[], v: number | undefined): number => {
      if (v == null || !vs.length) return -1;
      const lo = vs[0];
      const hi = vs[vs.length - 1];
      const step = vs.length > 1 ? (hi - lo) / (vs.length - 1) : 1;
      if (v < lo - step / 2 || v > hi + step / 2) return -1;
      let best = 0;
      for (let i = 1; i < vs.length; i++)
        if (Math.abs(vs[i] - v) < Math.abs(vs[best] - v)) best = i;
      return best;
    };
    const xi = near(map.x, design.x);
    const yi = near(map.y, design.y);
    return xi >= 0 && yi >= 0 ? { xi, yi } : null;
  });

  /** The lowest and highest determined value of the named result; null where it has none. */
  const valueSpan = $derived.by((): [number, number] | null => {
    if (!map.value) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const row of map.value.z)
      for (const v of row)
        if (v != null) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
    return lo <= hi ? [lo, hi] : null;
  });

  /** The requirements that fail somewhere on the plane: the map's cause in words. */
  const failing = $derived(
    [...new Set(map.binding.flat().filter((b): b is string => !!b))].map((b) => checkText(b)),
  );

  /** Why cells have no value or no design, and in how many. */
  const openCells = $derived(mapSentences(map, { x: xName, y: yName, valueX: fmtX, valueY: fmtY }));

  /** How many cells read each verdict, as "verdict:count" pairs, for a test to read what the
   *  canvas paints. */
  const counts = $derived.by(() => {
    const n: Record<string, number> = {};
    for (const row of map.verdicts) for (const v of row) n[v] = (n[v] ?? 0) + 1;
    return (['feasible', 'non-compliant', 'infeasible', 'undetermined'] as const)
      .filter((v) => n[v])
      .map((v) => `${v}:${n[v]}`)
      .join(' ');
  });

  /** How many cells are drawn each way — as a margin, a value, or a verdict's look — for a test to
   *  read what the canvas paints. */
  const looks = $derived.by(() => {
    const n: Record<string, number> = {};
    for (let yi = 0; yi < ny; yi++)
      for (let xi = 0; xi < nx; xi++) {
        const l = lookAt(yi, xi, [0, 1]);
        const k = l.value ? 'value' : l.margin !== undefined ? 'margin' : (l.verdict ?? '');
        n[k] = (n[k] ?? 0) + 1;
      }
    return Object.entries(n)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, c]) => `${k}:${c}`)
      .join(' ');
  });
  const token = (cs: CSSStyleDeclaration, name: string): string =>
    cs.getPropertyValue(name).trim() || cs.color;
  /** A colour between two, by t in [0, 1], for the margin fill. */
  function mix(a: string, b: string, t: number): string {
    const ca = rgbOf(a);
    const cb = rgbOf(b);
    if (!ca || !cb) return t < 0.5 ? a : b;
    const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
    return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  /** Paints one cell's look into a rectangle: a margin, a value, or a verdict's fill and pattern. */
  function paintCell(
    ctx: CanvasRenderingContext2D,
    cs: CSSStyleDeclaration,
    look: { margin?: number; value?: string; verdict?: CellVerdict },
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    if (look.value) {
      ctx.fillStyle = look.value;
      ctx.fillRect(x, y, w, h);
      return;
    }
    if (look.margin !== undefined) {
      const t = Math.max(0, Math.min(1, look.margin / FULL_MARGIN));
      ctx.fillStyle = mix(token(cs, '--accent-tint'), token(cs, '--accent'), 0.12 + 0.88 * t);
      ctx.fillRect(x, y, w, h);
      return;
    }
    const v = look.verdict ?? 'undetermined';
    const c = CELL[v];
    // Undetermined is a true grey, a quarter of the muted ink on the ground, so it cannot be read as
    // the faint end of the margin's hue.
    ctx.fillStyle =
      v === 'undetermined' ? mix(token(cs, '--bg'), token(cs, '--muted'), 0.25) : token(cs, c.fill);
    ctx.fillRect(x, y, w, h);
    if (v !== 'unmeasured') drawPattern(ctx, LOOK[v].pattern, x, y, w, h, token(cs, c.ink), 6);
  }

  /** What a cell shows: its value on a value map, else its margin where it complies, else its
   *  verdict's look. */
  function lookAt(
    yi: number,
    xi: number,
    span: readonly [number, number],
  ): { margin?: number; value?: string; verdict?: CellVerdict } {
    if (map.value) {
      const v = map.value.z[yi]?.[xi];
      const lo = valueSpan?.[0] ?? 0;
      const hi = valueSpan?.[1] ?? 1;
      if (v == null) return { verdict: 'undetermined' };
      return { value: viridis(hi > lo ? (v - lo) / (hi - lo) : 0.5, span) };
    }
    const verdict = map.verdicts[yi]?.[xi] ?? 'undetermined';
    // A feasible cell is shaded by its limiting margin; one with no measured margin is never drawn
    // as a margin of zero.
    if (verdict === 'feasible') {
      const lim = map.limiting[yi]?.[xi];
      return lim ? { margin: lim.marginPct } : { verdict: 'unmeasured' };
    }
    return { verdict };
  }

  function draw(): void {
    const c = canvas;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !nx || !ny) return;
    const cs = getComputedStyle(c);
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (!w || !h) return;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const span = viridisSpan(token(cs, '--bg'));
    const cw = w / nx;
    const ch = h / ny;
    const gap = Math.min(2, cw / 8, ch / 8);
    // The lowest y value at the bottom, as a design plane is read.
    for (let yi = 0; yi < ny; yi++)
      for (let xi = 0; xi < nx; xi++)
        paintCell(
          ctx,
          cs,
          lookAt(yi, xi, span),
          xi * cw + gap / 2,
          (ny - 1 - yi) * ch + gap / 2,
          cw - gap,
          ch - gap,
        );
    const d = designCell;
    if (d) {
      ctx.strokeStyle = token(cs, '--ink');
      ctx.lineWidth = 2.4;
      ctx.strokeRect(d.xi * cw + 1.2, (ny - 1 - d.yi) * ch + 1.2, cw - 2.4, ch - 2.4);
    }
  }

  // The observer lives as long as the canvas; repaints key on the data, the design and the theme.
  $effect(() => {
    const c = canvas;
    if (!c) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    return () => ro.disconnect();
  });
  $effect(() => {
    void map;
    void designCell;
    if (styleVersion >= 0) draw();
  });

  /** The cell under the pointer, or null. */
  function cellAt(e: MouseEvent): { xi: number; yi: number } | null {
    const c = e.currentTarget as HTMLCanvasElement;
    if (!nx || !ny || !c.clientWidth || !c.clientHeight) return null;
    const xi = Math.min(nx - 1, Math.max(0, Math.floor((e.offsetX / c.clientWidth) * nx)));
    const yi =
      ny - 1 - Math.min(ny - 1, Math.max(0, Math.floor((e.offsetY / c.clientHeight) * ny)));
    return { xi, yi };
  }
  /** Why a cell has no value or no design, then what to change. A cell with a verdict of its own
   *  that reads a device beyond its table says that read. */
  function openWhy(xi: number, yi: number): string[] {
    const stop = map.stops[yi]?.[xi];
    const on = map.value?.on[yi]?.[xi];
    const [why] = gapGroups([{ on, stop }]);
    if (!why) return (map.outside[yi]?.[xi] ?? []).map(outsideMessage);
    const fix = stop && stopFix(stop);
    return [`${lineText(upperFirst(why.clause))}.`, ...(fix ? [lineText(fix)] : [])];
  }
  /** A cell in words: where it is, its verdict, and what limits it or why it has no answer. */
  function describe(xi: number, yi: number): string {
    const where = `${xName} = ${fmtX(map.x[xi])}, ${yName} = ${fmtY(map.y[yi])}`;
    if (map.value) {
      const v = map.value.z[yi]?.[xi];
      return v == null
        ? [`${where}: ${map.value.name} has no value`, ...openWhy(xi, yi)].join('\n')
        : `${where}: ${map.value.name} = ${formatQuantity(v, map.value.unit)}`;
    }
    const verdict = map.verdicts[yi]?.[xi] ?? 'undetermined';
    const lim = map.limiting[yi]?.[xi];
    const bind = map.binding[yi]?.[xi];
    const why =
      verdict === 'feasible'
        ? lim
          ? `, ${checkText(lim.id)} limits at ${pct(lim.marginPct)}`
          : ', no margin measured'
        : bind && lim && lim.id === bind
          ? `, ${checkText(bind)} ${pct(lim.marginPct)}`
          : bind
            ? `, ${checkText(bind)} fails`
            : '';
    return [`${where}: ${VERDICT_WORDS[verdict]}${why}`, ...openWhy(xi, yi)].join('\n');
  }

  /**
   * An axis written as every chart writes one: the title carries the unit (the display unit the
   * param's field shows, where it has one), and every tick the prefix of the largest
   * (formatAxisTicks), at round values in that unit. Each tick sits where its value falls along the
   * cells, interpolated between the values of the cells on either side, so a tick lands right
   * whatever the spacing of the cells or the unit it is written in.
   */
  function axisOf(
    vals: readonly number[],
    unit: string,
    conv: DisplayConversion | undefined,
    plain: boolean,
    room: (a: { text: string; edge: string }, b: { text: string; edge: string }) => number,
  ): { unit: string; ticks: { at: number; text: string; edge: '' | 'lo' | 'hi' }[] } {
    const n = vals.length;
    const shown = conv ? vals.map(conv.to) : [...vals];
    const title = conv ? spellUnit(conv.unit) : unit;
    if (!n) return { unit: title, ticks: [] };
    const lo = Math.min(shown[0], shown[n - 1]);
    const hi = Math.max(shown[0], shown[n - 1]);
    const span = hi - lo;
    /** Where a value falls along the cells, as a fraction of the axis. */
    const posOf = (v: number): number => {
      // A round tick a hair past an end (float noise) belongs at that end.
      const t = Math.min(hi, Math.max(lo, v));
      for (let k = 0; k + 1 < n; k++) {
        const a = shown[k];
        const b = shown[k + 1];
        if ((t - a) * (t - b) <= 0 && a !== b) return (0.5 + k + (t - a) / (b - a)) / n;
      }
      return Math.abs(t - shown[0]) <= Math.abs(t - shown[n - 1]) ? 0.5 / n : (n - 0.5) / n;
    };
    const at: number[] = [];
    if (!(span > 0)) at.push(lo);
    else {
      const raw = span / 4;
      const mag = 10 ** Math.floor(Math.log10(raw));
      const norm = raw / mag;
      const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
      for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++)
        at.push(k * step);
    }
    const pos = at.map((t) => (span > 0 ? posOf(t) : 0.5));
    // A pure-number axis reads plain numbers, as its values read everywhere else.
    const texts = plain ? formatPlainTicks(at) : formatAxisTicks(at);
    // Round ticks in a display unit fall unevenly over the cells (dB over cells even in V/V); one
    // whose label would crowd the label before it, as drawn, is left out.
    const ticks = at
      .map((_, i) => ({
        at: pos[i],
        text: texts[i] ?? '',
        // A tick near an end of the plane is set inside it, so its label is not cut.
        edge: (pos[i] < 0.06 ? 'lo' : pos[i] > 0.94 ? 'hi' : '') as '' | 'lo' | 'hi',
      }))
      .sort((p, q) => p.at - q.at);
    const kept: typeof ticks = [];
    for (const t of ticks)
      if (!kept.length || t.at - kept[kept.length - 1].at >= room(kept[kept.length - 1], t))
        kept.push(t);
    return { unit: title, ticks: kept };
  }
  // The unit as the sweep chart's title spells it (Ω, √Hz); a pure number has none.
  const titleUnit = (u: string): string => (!u || u === '1' ? '' : spellUnit(u));
  // The plane's drawn size, so tick labels are spaced by the room they take: side by side across
  // (a character about 0.62 of the ticks' type size, and a gap; a label at an end of the plane is
  // set to one side, so all of it lies inward), a line and a half apart up. The type size is the
  // ticks' own (0.68 rem at the text scale), read where the plane is drawn.
  let planeW = $state(0);
  let planeH = $state(0);
  const tickPx = $derived.by(() => {
    void planeW;
    if (!canvas) return 11;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const scale = parseFloat(getComputedStyle(canvas).getPropertyValue('--text-scale')) || 1;
    return rem * 0.68 * scale;
  });
  const xAxis = $derived(
    axisOf(map.x, titleUnit(map.unitX), convX, !convX && isPureNumberUnit(map.unitX), (a, b) =>
      planeW
        ? (tickPx *
            0.62 *
            (a.text.length * (a.edge === 'lo' ? 1 : 0.5) +
              b.text.length * (b.edge === 'hi' ? 1 : 0.5)) +
            10) /
          planeW
        : 1 / 10,
    ),
  );
  const yAxis = $derived(
    axisOf(map.y, titleUnit(map.unitY), convY, !convY && isPureNumberUnit(map.unitY), () =>
      planeH ? (tickPx * 1.5) / planeH : 1 / 10,
    ),
  );

  /** A legend swatch painted as the map paints that cell. */
  function swatch(
    node: HTMLCanvasElement,
    arg: { look: { margin?: number; verdict?: CellVerdict; ramp?: boolean }; style: number },
  ) {
    let look = arg.look;
    const paint = () => {
      const ctx = node.getContext('2d');
      if (!ctx) return;
      const cs = getComputedStyle(node);
      ctx.clearRect(0, 0, node.width, node.height);
      if (look.ramp) {
        for (let i = 0; i < node.width; i++)
          paintCell(
            ctx,
            cs,
            { margin: (i / (node.width - 1)) * FULL_MARGIN },
            i,
            0,
            1,
            node.height,
          );
      } else paintCell(ctx, cs, look, 0, 0, node.width, node.height);
    };
    paint();
    return {
      update(next: typeof arg) {
        look = next.look;
        paint();
      },
    };
  }
</script>

<div class="map" data-sweep-map>
  {#if map.valueNotNamed}
    <p class="cap" data-map-not-named={map.valueNotNamed.name}>{map.valueNotNamed.message}</p>
  {/if}
  {#if map.value}
    <p class="cap" data-map-value={map.value.name}>
      {#if valueSpan}
        Each cell is coloured by <b>{map.value.name}</b>, from
        {formatQuantity(valueSpan[0], map.value.unit)} (dark) to
        {formatQuantity(valueSpan[1], map.value.unit)} (bright).{openCells.length
          ? ' A grey cell has no value.'
          : ''} Click a cell to set the design to it.
      {:else}
        No cell of this plane has a value of <b>{map.value.name}</b>.
      {/if}
    </p>
  {:else}
    <p class="cap">
      Each cell is one design, sized at its own <b>{xName}</b> (across) and <b>{yName}</b> (up), shaded
      by the margin of the requirement that limits it there. Click a cell to set the design to it.
    </p>
  {/if}
  <div class="plane smap">
    <div class="ytitle" data-axis-title="y">
      {yName}{#if yAxis.unit}&nbsp;({yAxis.unit}){/if}
    </div>
    <div class="yticks" aria-hidden="true">
      {#each yAxis.ticks as t (t.at)}
        <span style:bottom="{t.at * 100}%">{t.text}</span>
      {/each}
    </div>
    <canvas
      class="cells smapc"
      bind:this={canvas}
      bind:clientWidth={planeW}
      bind:clientHeight={planeH}
      data-map-verdicts={counts}
      data-map-looks={looks}
      data-design-cell={designCell ? `${designCell.xi},${designCell.yi}` : ''}
      title={tip}
      aria-label={map.value
        ? `Map of ${map.value.name}`
        : `Map of the limiting margin over ${xName} and ${yName}`}
      onmousemove={(e) => {
        const c = cellAt(e);
        tip = c ? describe(c.xi, c.yi) : '';
      }}
      onmouseleave={() => (tip = '')}
      onclick={(e) => {
        const c = cellAt(e);
        if (c) onSet(map.x[c.xi], map.y[c.yi]);
      }}
    ></canvas>
    <div class="xticks" aria-hidden="true">
      {#each xAxis.ticks as t (t.at)}
        <span style:left="{t.at * 100}%" class:lo={t.edge === 'lo'} class:hi={t.edge === 'hi'}
          >{t.text}</span
        >
      {/each}
    </div>
    <div class="xtitle" data-axis-title="x">
      {xName}{#if xAxis.unit}&nbsp;({xAxis.unit}){/if}
    </div>
  </div>
  {#if map.value && openCells.length}
    <div class="cap" data-map-caption>{@render sentences(openCells)}</div>
  {/if}
  {#if !map.value}
    <div class="legend" data-map-legend>
      <span data-legend="margin"
        ><canvas use:swatch={{ look: { ramp: true }, style: styleVersion }} width="36" height="14"
        ></canvas>margin 0 to +{FULL_MARGIN * 100}&nbsp;%, faint to strong</span
      >
      {#each ['non-compliant', 'infeasible', 'undetermined'] as const as v (v)}
        <span data-legend={v}
          ><canvas use:swatch={{ look: { verdict: v }, style: styleVersion }} width="22" height="14"
          ></canvas>{LOOK[v].glyph}
          {VERDICT_WORDS[v]}</span
        >
      {/each}
      <span data-legend="design"><i class="outline"></i>the design as set</span>
    </div>
    <div class="cap" data-map-caption>
      {withKept(
        kept,
        failing.length === 1
          ? `the requirement that fails on this plane is ${failing[0]}.`
          : failing.length
            ? `the requirements that fail on this plane are ${failing.join(' and ')}.`
            : openCells.length
              ? 'no critical requirement fails in a cell that has a design.'
              : 'no critical requirement fails on this plane.',
      )}
      {@render sentences(openCells)}
    </div>
  {/if}
</div>

<style>
  .map {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
  }
  .cap {
    margin: 0;
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
  }
  .plane {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto auto;
    column-gap: 0.25rem;
    height: 280px;
    max-width: 640px;
  }
  .ytitle {
    grid-row: 1;
    grid-column: 1;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    text-align: center;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--ink);
  }
  .yticks {
    grid-row: 1;
    grid-column: 2;
    position: relative;
    min-width: 3.6rem;
  }
  .yticks span {
    position: absolute;
    right: 0;
    transform: translateY(50%);
  }
  .yticks span,
  .xticks span {
    font-family: var(--sans);
    font-size: calc(0.68rem * var(--text-scale));
    color: var(--muted);
    white-space: nowrap;
  }
  .cells {
    grid-row: 1;
    grid-column: 3;
    width: 100%;
    height: 100%;
    min-height: 0;
    cursor: crosshair;
  }
  .xticks {
    grid-row: 2;
    grid-column: 3;
    position: relative;
    height: 1.1rem;
  }
  .xticks span {
    position: absolute;
    top: 0.1rem;
    transform: translateX(-50%);
  }
  .xticks span.lo {
    transform: none;
  }
  .xticks span.hi {
    transform: translateX(-100%);
  }
  .xtitle {
    grid-row: 3;
    grid-column: 3;
    text-align: center;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--ink);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.9rem;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--muted);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .legend canvas {
    border: 1px solid var(--rule);
  }
  .outline {
    display: inline-block;
    width: 18px;
    height: 12px;
    border: 2px solid var(--ink);
    border-radius: 2px;
  }
</style>
