<script lang="ts" module>
  import type { ChoiceMap } from '@gmid/mostab-core';
  import type { Dot, EdgeEnd } from './mapshape';

  /** What the pointer or the keyboard is at, with its place on the plot in pixels. */
  export type Pointed = { readonly px: Dot } & (
    | { readonly kind: 'place'; readonly x: number; readonly y: number }
    | { readonly kind: 'edge'; readonly id: string; readonly end: EdgeEnd }
  );
  export interface MarkedDesign {
    readonly kind: 'yours' | 'smallest' | 'roomiest';
    readonly x: number;
    readonly y: number;
  }
  /** The result that colours the clear part, with its smallest and its largest value. */
  export interface MapColour {
    readonly of: (pair: ChoiceMap['pairs'][number]) => number | null | undefined;
    readonly span: readonly [number, number];
  }
  /** Whether the colours stand for equal ratios: over a decade or more, equal steps would give most of
   *  the clear part one colour. */
  export const isLog = ([lo, hi]: MapColour['span']): boolean => lo > 0 && hi / lo >= 10;
</script>

<script lang="ts">
  // The plot of the map of two choices. The clear part has a fill, and each of its edges has the colour
  // of the requirement that sets it, with a label that says what fails beyond it. What is not
  // calculated yet is hatched. An amber fade beyond an edge, or an amber spot at two lengths, is where a
  // design misses by about the error of the table. The shapes and the places of the labels come from mapshape.ts. Where a
  // choice is a length, dots or thin lines mark the designs at lengths that the tables store, because
  // only those rest on simulated data.
  //
  // The plot is SVG, and not a chart behind the ChartAdapter, because uPlot draws curves against one
  // axis and this plot is made of areas and labelled edges. A pointer move draws only the cross and its
  // label again, and not the areas, the edges or their labels.
  import { readsOn, VERDICT_WORDS, type Limit, type SheetVar } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import { SERIES } from './chart';
  import MapMark from './MapMark.svelte';
  import { rgbOf, viridis, viridisSpan } from './colormap';
  import type { LabelBox } from './labelgeom';
  import {
    besideEdge,
    edgeGroups,
    inClearPart,
    mapFade,
    mapShape,
    nearest,
    nearestEnd,
    pathOf,
    plotAxis,
    readOver,
    storedMarks,
    type EdgeGroup,
    type PlotAxis,
  } from './mapshape';
  import {
    CLEAR_NAME,
    axisWords,
    cornerText,
    failWords,
    storedName,
    inSheetOrder,
    type FailWords,
    type MapWords,
  } from './mapwords';

  let {
    map,
    words,
    params,
    room,
    square,
    colour,
    marks,
    spoken,
    also,
    pointed,
    tip,
    onPoint,
    onPick,
    onOpen,
    styleVersion,
  }: {
    map: ChoiceMap;
    words: MapWords;
    params: readonly [SheetVar | undefined, SheetVar | undefined];
    /** The width that the plot can take [px]. */
    room: number;
    /** Whether the plot takes all of it and is square. */
    square: boolean;
    colour: MapColour | undefined;
    marks: readonly MarkedDesign[];
    /** The map in words, from the requirements that set its edges. */
    spoken: (limits: readonly Limit[]) => string;
    /** What else fails beyond the edge that was clicked. */
    also: { readonly id: string; readonly text: string } | undefined;
    pointed: Pointed | undefined;
    /** The label at the pointer. */
    tip: Snippet<[Pointed]>;
    onPoint: (p: Pointed | undefined) => void;
    /** A click, or Enter. `touch` where no pointer could rest there before. */
    onPick: (p: Pointed, touch: boolean) => void;
    /** Opens the requirement of an edge in the Design tab. */
    onOpen: (l: Limit) => ((e: MouseEvent) => void) | undefined;
    styleVersion: number;
  } = $props();
  const uid = $props.id();

  let root = $state<HTMLElement>();
  /** The sizes and the faces of the text, read where the plot is drawn. */
  const type = $derived.by(() => {
    void styleVersion;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const cs = root && getComputedStyle(root);
    const scale = parseFloat(cs?.getPropertyValue('--text-scale') ?? '') || 1;
    const face = (name: string): string => cs?.getPropertyValue(name).trim() || 'sans-serif';
    return {
      rem,
      row: `400 ${0.8125 * rem * scale}px ${face('--sans')}`,
      strong: `650 ${0.8125 * rem * scale}px ${face('--sans')}`,
      device: `600 ${0.8125 * rem * scale}px ${face('--mono')}`,
      note: `400 ${0.71875 * rem * scale}px ${face('--sans')}`,
      line: 1.0625 * rem * scale,
      noteLine: 0.9375 * rem * scale,
    };
  });
  const ruler = document.createElement('canvas').getContext('2d');
  const widthOf = (text: string, font: string): number => {
    if (!ruler) return text.length * 7;
    ruler.font = font;
    return ruler.measureText(text).width;
  };

  const LEFT = $derived(2.75 * type.rem);
  const TOP = $derived(1.625 * type.rem);
  const width = $derived(
    Math.max(160, Math.round(square ? room - LEFT - 0.625 * type.rem : 36.875 * type.rem)),
  );
  const height = $derived(square ? width : Math.round(27.5 * type.rem));

  const across = $derived(map.x.searched && plotAxis(map.x.searched, width));
  const up = $derived(map.y.searched && plotAxis(map.y.searched, height, true));
  const shape = $derived(
    across && up ? mapShape(map, across, up, width, height) : { clear: [], edges: [], open: [] },
  );
  const stored = $derived(across && up ? storedMarks(map, across, up) : undefined);
  /** Below this reach [px] the line of the edge covers the fade. */
  const SEEN = 3;
  const fade = $derived.by(() => {
    const got = across && up ? mapFade(map, across, up, width, height) : undefined;
    return got && got.reach >= SEEN ? got : undefined;
  });
  /** The radius of the mark of a design with two lengths that is borderline [px]. */
  const SPOT = 9;
  /** The radius of a dot [px]. */
  const dotSize = $derived(Math.min(Math.max(width / 200, 2), 3));
  const clearPath = $derived(shape.clear.map((a) => pathOf(a, true)).join(''));
  const xAxis = $derived(across && axisWords(map.x, params[0], words, across, 2.25 * type.rem));
  const yAxis = $derived(up && axisWords(map.y, params[1], words, up, 1.5 * type.rem));

  const groups = $derived(
    inSheetOrder(
      edgeGroups(shape.edges, (l) => JSON.stringify(l.at.key)),
      words,
    ),
  );
  const colourOf = (k: number): string => (colour ? 'var(--ink)' : (SERIES[k] ?? 'var(--ink)'));

  const spots = $derived(
    marks.flatMap((m) => {
      const [x, y] = [map.x.searched, map.y.searched];
      const within =
        x && y && m.x >= x.lo && m.x <= x.hi && m.y >= y.lo && m.y <= y.hi && across && up;
      return within ? [{ ...m, px: { x: across.at(m.x), y: up.at(m.y) } }] : [];
    }),
  );

  // -- the labels --

  interface Form {
    readonly lines: readonly FailWords[];
    readonly notes: readonly string[];
    readonly w: number;
    readonly h: number;
  }
  const formOf = (lines: readonly FailWords[], notes: readonly string[]): Form => ({
    lines,
    notes,
    w: Math.max(
      ...lines.map(
        ({ device, text }) =>
          widthOf(text, type.row) + (device ? widthOf(`${device} `, type.device) : 0),
      ),
      ...notes.map((n) => widthOf(n, type.note)),
    ),
    h: lines.length * type.line + notes.length * type.noteLine,
  });
  /** A label on one line, and broken where its two lines are most alike. */
  function formsOf({ by, id }: EdgeGroup): Form[] {
    const said = failWords(by, words);
    const notes = [
      ...((cornerText(by, words) ?? []).length ? [cornerText(by, words)!] : []),
      ...(also?.id === id ? [also.text] : []),
    ];
    const parts = said.text.split(' ');
    const broken = parts
      .slice(said.device ? 0 : 1)
      .map((_, i) => {
        const k = i + (said.device ? 0 : 1);
        return formOf(
          [
            { ...(said.device ? { device: said.device } : {}), text: parts.slice(0, k).join(' ') },
            { text: parts.slice(k).join(' ') },
          ],
          notes,
        );
      })
      .sort((a, b) => a.w - b.w);
    return [formOf([said], notes), ...broken.slice(0, 1)];
  }

  const placed = $derived.by(() => {
    const boxOf = (line: readonly Dot[], pad: number): LabelBox => ({
      x0: Math.min(...line.map((d) => d.x)) - pad,
      x1: Math.max(...line.map((d) => d.x)) + pad,
      y0: Math.min(...line.map((d) => d.y)) - pad,
      y1: Math.max(...line.map((d) => d.y)) + pad,
    });
    const boxes: LabelBox[] = [
      ...spots.map(({ px }) => boxOf([px], 8)),
      ...(stored?.dots ?? []).map((d) => boxOf([d], dotSize + 1)),
      ...(stored?.near ?? []).map((d) => boxOf([d.at], SPOT)),
      ...(stored?.lines ?? []).map((l) => boxOf(l, 1)),
    ];
    const crowd = {
      width,
      height,
      clear: shape.clear,
      fade: fade?.steps[0].areas,
      lines: shape.edges.map((e) => e.line),
      boxes,
    };
    const labels = groups.flatMap((g) => {
      const forms = formsOf(g);
      const spot = besideEdge(g.edges[0], forms, crowd);
      if (!spot) return [];
      const form = forms[spot.form];
      boxes.push({
        x0: spot.at.x - form.w / 2,
        x1: spot.at.x + form.w / 2,
        y0: spot.at.y - form.h / 2,
        y1: spot.at.y + form.h / 2,
      });
      return [{ ...g, form, at: spot.at }];
    });
    const name = shape.clear.length
      ? inClearPart({ w: widthOf(CLEAR_NAME, type.strong), h: type.line }, crowd)
      : undefined;
    return { labels, name };
  });

  // -- the colour --

  let canvas = $state<HTMLCanvasElement>();
  /** How many pixels a value of the colour covers before it is smoothed. */
  const CELL = 4;
  $effect(() => {
    void styleVersion;
    const c = canvas;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !colour || !across || !up) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const [cols, rows] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
    const small = document.createElement('canvas');
    small.width = cols;
    small.height = rows;
    const paint = small.getContext('2d');
    if (!paint) return;
    const image = paint.createImageData(cols, rows);
    const read = readOver(map, colour.of);
    const ground = viridisSpan(getComputedStyle(c).getPropertyValue('--bg'));
    const { to } = readsOn(isLog(colour.span) ? 'log' : 'linear');
    const [lo, hi] = colour.span.map(to);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const v = read(across.value((i + 0.5) * CELL), up.value((j + 0.5) * CELL));
        const part = v === undefined ? NaN : hi > lo ? (to(v) - lo) / (hi - lo) : 0.5;
        const rgb = Number.isFinite(part) ? rgbOf(viridis(part, ground)) : null;
        if (rgb) image.data.set([...rgb, 255], 4 * (j * cols + i));
      }
    paint.putImageData(image, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.clip(new Path2D(clearPath));
    ctx.drawImage(small, 0, 0, cols * CELL, rows * CELL);
  });

  // -- pointing --

  /** How near an edge or a mark the pointer has to be [px]. */
  const NEAR = 7;
  /** The value of a choice that the pointer means, and its place: the nearest length of the table, or
   *  the value there with three digits. */
  const snap = ({ searched }: ChoiceMap['x'], axis: PlotAxis, px: number) => {
    if (searched?.lengths) {
      const away = (l: number): number => Math.abs(axis.at(l) - px);
      const v = searched.lengths.reduce((a, l) => (away(l) < away(a) ? l : a));
      return { v, px: axis.at(v) };
    }
    const v = Number(axis.value(px).toPrecision(3));
    return { v: searched ? Math.min(Math.max(v, searched.lo), searched.hi) : v, px };
  };
  function placeAt(px: Dot): Pointed | undefined {
    if (!across || !up) return undefined;
    const mark = spots.find((m) => Math.hypot(m.px.x - px.x, m.px.y - px.y) < NEAR);
    if (mark) return { kind: 'place', x: mark.x, y: mark.y, px: stored ? mark.px : px };
    const [x, y] = [snap(map.x, across, px.x), snap(map.y, up, px.y)];
    return { kind: 'place', x: x.v, y: y.v, px: { x: x.px, y: y.px } };
  }
  function under(px: Dot): Pointed | undefined {
    if (spots.some((m) => Math.hypot(m.px.x - px.x, m.px.y - px.y) < NEAR)) return placeAt(px);
    const [edge] = shape.edges
      .filter((e) => e.ends.length)
      .map((e) => ({ ...e, ...nearest(e.line, px) }))
      .sort((a, b) => a.away - b.away);
    return edge && edge.away < NEAR
      ? { kind: 'edge', id: edge.id, end: nearestEnd(edge.ends, edge.at), px }
      : placeAt(px);
  }
  const at = (e: MouseEvent): Dot => ({ x: e.offsetX, y: e.offsetY });

  const STEPS: Readonly<Record<string, Dot>> = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  };
  /** An arrow key moves the place by this part of the plot. */
  const STEP = 1 / 50;
  /** The place one step from `px` along a side of the plot of `size` pixels: the next length, or a part
   *  of the plot. */
  function stepped(
    { searched }: ChoiceMap['x'],
    axis: PlotAxis,
    px: number,
    way: number,
    size: number,
  ): number {
    if (!way) return px;
    if (!searched?.lengths) return Math.min(Math.max(px + way * STEP * size, 0), size);
    const next = searched.lengths.map((l) => axis.at(l)).filter((l) => way * (l - px) > 0.5);
    return next.length ? next.reduce((a, b) => (way * (b - a) < 0 ? b : a)) : px;
  }
  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape') return onPoint(undefined);
    const step = STEPS[e.key];
    if (!step || !across || !up) return;
    e.preventDefault();
    const from = pointed?.px ?? spots[0]?.px ?? { x: width / 2, y: height / 2 };
    onPoint(
      placeAt({
        x: stepped(map.x, across, from.x, step.x, width),
        y: stepped(map.y, up, from.y, step.y, height),
      }),
    );
  }
  let touch = false;
</script>

<div
  class="plot"
  bind:this={root}
  style:width="{width + LEFT + 0.625 * type.rem}px"
  style:padding="{TOP}px {0.625 * type.rem}px {2.75 * type.rem}px {LEFT}px"
>
  <span class="title" data-axis-title="y">{yAxis?.title}</span>
  <div class="area" style:width="{width}px" style:height="{height}px">
    {#if colour}<canvas bind:this={canvas} style:width="{width}px" style:height="{height}px"
      ></canvas>{/if}
    <svg {width} {height} aria-hidden="true">
      <defs>
        <pattern
          id="{uid}-hatch"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"><path class="hatch" d="M0,0V6" /></pattern
        >
        <mask id="{uid}-left">
          <rect {width} {height} fill="white" />
          <path d={clearPath} fill="black" />
        </mask>
        <radialGradient id="{uid}-spot">
          <stop offset="22%" class="near" />
          <stop offset="100%" class="near none" />
        </radialGradient>
      </defs>
      <g mask="url(#{uid}-left)">
        {#each shape.open as area, k (k)}
          <path data-map-open d={pathOf(area, true)} fill="url(#{uid}-hatch)" />
        {/each}
      </g>
      {#if !colour && shape.clear.length}
        <path data-map-clear class="clear" d={clearPath} />
      {/if}
      {#if fade}
        <g mask="url(#{uid}-left)" data-map-fade={fade.reach.toFixed(0)}>
          {#each fade.steps as { areas, opacity }, k (k)}
            <path
              class="fade"
              fill-opacity={opacity}
              d={areas.map((a) => pathOf(a, true)).join('')}
            />
          {/each}
        </g>
      {/if}
      {#each stored?.near ?? [] as { at: d, strength }, k (k)}
        <circle
          data-map-near
          cx={d.x}
          cy={d.y}
          r={SPOT}
          fill="url(#{uid}-spot)"
          fill-opacity={strength}
        />
      {/each}
      {#each xAxis?.ticks ?? [] as t (t.at)}<path class="grid" d="M{t.at},0V{height}" />{/each}
      {#each yAxis?.ticks ?? [] as t (t.at)}<path class="grid" d="M0,{t.at}H{width}" />{/each}
      {#each stored?.lines ?? [] as l, k (k)}
        <path data-map-line class="stored" class:coloured={colour} d={pathOf(l)} />
      {/each}
      {#if colour}
        <path class="halo" d={shape.edges.map((e) => pathOf(e.line)).join('')} />
      {/if}
      {#each groups as g, k (g.id)}
        {#each g.edges as e, i (i)}
          <path class="edge" data-map-edge={g.id} style:stroke={colourOf(k)} d={pathOf(e.line)} />
        {/each}
      {/each}
      <path class="axis" d="M0,0V{height}H{width}" />
      {#each stored?.dots ?? [] as d, k (k)}
        <circle data-map-dot class="dot" cx={d.x} cy={d.y} r={dotSize} />
      {/each}
      {#each spots.toReversed() as m (m.kind)}
        <g data-map-mark={m.kind} transform="translate({m.px.x} {m.px.y})"
          ><MapMark kind={m.kind} /></g
        >
      {/each}
      {#if pointed?.kind === 'place'}
        <path
          class="here"
          d="M{pointed.px.x - 5},{pointed.px.y}h10M{pointed.px.x},{pointed.px.y - 5}v10"
        />
      {/if}
    </svg>
    <button
      type="button"
      class="hit"
      data-map-plot
      aria-label={spoken(groups.map((g) => g.by))}
      onpointerdown={(e) => (touch = e.pointerType === 'touch')}
      onpointermove={(e) => {
        if (e.pointerType !== 'touch') onPoint(under(at(e)));
      }}
      onpointerleave={(e) => {
        if (e.pointerType !== 'touch') onPoint(undefined);
      }}
      onclick={(e) => {
        // Enter gives a click with no place of its own.
        const p = e.detail ? under(at(e)) : pointed;
        if (!p) return;
        onPoint(p);
        onPick(p, e.detail > 0 && touch);
      }}
      onkeydown={key}
      onblur={(e) => {
        // A tap on `use` takes the focus before its click.
        if (!(e.relatedTarget as Element | null)?.closest('[data-map-tip]')) onPoint(undefined);
      }}
    ></button>
    <div class="keys">
      {#if fade || stored?.near.length}
        <span class="key" data-map-key="near"
          ><i class:spot={!fade}></i>{VERDICT_WORDS.borderline}</span
        >
      {/if}
      {#if stored && shape.clear.length}
        <span class="key" data-map-key="stored"
          ><svg width="8" height="12" aria-hidden="true"
            >{#if stored.dots.length}<circle class="dot" cx="4" cy="6" r="3" />{:else}<path
                class="stored"
                d={map.rowsOf === 'x' ? 'M4,0V12' : 'M0,6H8'}
              />{/if}</svg
          >{storedName(stored.dots.length > 0, placed.name !== undefined)}</span
        >
      {/if}
    </div>
    {#if placed.name}
      <span
        class="name"
        class:coloured={colour}
        style:left="{placed.name.x}px"
        style:top="{placed.name.y}px">{CLEAR_NAME}</span
      >
    {/if}
    {#each placed.labels as l (l.id)}
      {@const opens = onOpen(l.by)}
      <button
        type="button"
        class="label"
        class:quiet={!opens}
        data-map-label={l.id}
        style:left="{l.at.x}px"
        style:top="{l.at.y}px"
        style:line-height="{type.line}px"
        tabindex={opens ? undefined : -1}
        onclick={opens}
        >{#each l.form.lines as line, k (k)}<span
            >{#if line.device}<b>{line.device}</b>{/if}{line.device ? ' ' : ''}{line.text}</span
          >{/each}{#each l.form.notes as note, k (k)}<small style:line-height="{type.noteLine}px"
            >{note}</small
          >{/each}</button
      >
    {/each}
    {#if pointed}
      <div
        class="tip"
        class:left={pointed.px.x > width / 2}
        class:below={pointed.px.y < height / 4}
        style:left="{pointed.px.x}px"
        style:top="{pointed.px.y}px"
        style:max-width="{Math.max(pointed.px.x, width - pointed.px.x) + 8}px"
      >
        {@render tip(pointed)}
      </div>
    {/if}
  </div>
  {#each xAxis?.ticks ?? [] as t (t.at)}
    {#if t.text}<span
        class="tick x"
        data-tick="x"
        style:left="{LEFT + t.at}px"
        style:top="{TOP + height + 6}px">{t.text}</span
      >{/if}
  {/each}
  {#each yAxis?.ticks ?? [] as t (t.at)}
    {#if t.text}<span
        class="tick y"
        data-tick="y"
        style:left="{LEFT - 8}px"
        style:top="{TOP + t.at}px">{t.text}</span
      >{/if}
  {/each}
  <span class="title x" data-axis-title="x">{xAxis?.title}</span>
</div>

<style>
  .plot {
    position: relative;
    box-sizing: border-box;
    font: var(--t-note);
    font-size: calc(0.71875rem * var(--text-scale));
    color: var(--ink);
  }
  .title {
    position: absolute;
    top: 0;
    left: 0;
    white-space: nowrap;
  }
  .title.x {
    top: auto;
    left: auto;
    bottom: 0;
    right: 0.625rem;
  }
  .tick {
    position: absolute;
    color: var(--muted);
    white-space: nowrap;
  }
  .tick.x {
    transform: translateX(-50%);
  }
  .tick.y {
    transform: translate(-100%, -50%);
  }
  .area {
    position: relative;
  }
  canvas,
  svg {
    position: absolute;
    inset: 0;
    display: block;
    overflow: visible;
  }
  .clear {
    fill: var(--map-clear);
  }
  .hatch {
    stroke: var(--field-edge);
    stroke-width: 1.4;
    stroke-opacity: 0.6;
  }
  .dot {
    fill: var(--ink);
    stroke: var(--bg);
    stroke-width: 1;
  }
  .stored {
    stroke: var(--ink);
    stroke-opacity: 0.45;
    stroke-width: 1.5;
  }
  .stored.coloured {
    stroke: var(--bg);
    stroke-opacity: 0.8;
  }
  .grid {
    stroke: var(--ink);
    stroke-opacity: 0.09;
  }
  .axis {
    fill: none;
    stroke: var(--muted);
  }
  .edge,
  .halo {
    fill: none;
    stroke-width: 3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .halo {
    stroke: var(--bg);
    stroke-width: 6;
  }
  .here {
    stroke: var(--ink);
    fill: none;
  }
  .hit {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    cursor: crosshair;
  }
  .label,
  .name {
    position: absolute;
    transform: translate(-50%, -50%);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .label {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 0.125rem;
    border: 0;
    border-radius: 0;
    background: var(--bg);
    color: var(--ink);
    cursor: pointer;
  }
  .label:hover span {
    color: var(--accent);
  }
  .label.quiet {
    cursor: default;
    pointer-events: none;
  }
  .label b {
    font: var(--t-value);
    font-size: inherit;
    font-weight: 600;
  }
  .label small {
    font: var(--t-note);
    font-size: calc(0.71875rem * var(--text-scale));
    color: var(--muted);
  }
  .keys {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.375rem);
    display: flex;
    gap: var(--s-4);
  }
  .key {
    display: flex;
    gap: var(--s-1);
    align-items: center;
    white-space: nowrap;
  }
  .key i {
    width: 1.125rem;
    height: 0.5rem;
    background: linear-gradient(to right, var(--near), transparent);
  }
  .key i.spot {
    width: 0.875rem;
    height: 0.875rem;
    background: radial-gradient(closest-side, var(--near) 22%, transparent);
  }
  .fade {
    fill: var(--near);
  }
  stop.near {
    stop-color: var(--near);
  }
  stop.none {
    stop-opacity: 0;
  }
  .key svg {
    position: static;
  }
  .name {
    font-weight: 650;
    pointer-events: none;
  }
  .name.coloured {
    padding: 0 0.25rem;
    background: var(--bg);
  }
  .tip {
    position: absolute;
    z-index: 2;
    box-sizing: border-box;
    width: max-content;
    transform: translate(0.75rem, calc(-100% - 0.75rem));
    pointer-events: none;
  }
  .tip.left {
    transform: translate(calc(-100% - 0.75rem), calc(-100% - 0.75rem));
  }
  .tip.below {
    transform: translate(0.75rem, 0.75rem);
  }
  .tip.left.below {
    transform: translate(calc(-100% - 0.75rem), 0.75rem);
  }
</style>
