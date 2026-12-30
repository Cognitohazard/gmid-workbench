<script lang="ts">
  // The map of two choices with the designs that it names: the one on the sheet, the one that the goal
  // of the sheet prefers, and the most room. Pointing at a place calculates its design, and a click writes the
  // two values into the sheet. Pointing at an edge says which requirement fails there first.
  import {
    choiceText,
    COST_NAME,
    costOf,
    paramLabelOf,
    roomAt,
    UNIT_SPACE,
    type DesignCost,
    type Limit,
    type SheetVar,
  } from '@gmid/mostab-core';
  import type { Calculation } from './calculationHost.svelte';
  import FileValue from './FileValue.svelte';
  import { CONTROL_HELP } from './help';
  import { resultText } from './labels';
  import MapMark from './MapMark.svelte';
  import MapPlot, {
    isLog,
    type MapColour,
    type MarkedDesign,
    type Pointed,
  } from './MapPlot.svelte';
  import type { MapHost } from './mapHost.svelte';
  import {
    GATE_AREA,
    alsoText,
    colourText,
    costOnMap,
    edgeText,
    estimatedText,
    noneText,
    placeText,
    roomText,
    spokenMap,
    type MapWords,
  } from './mapwords';
  import { viridisGradient, viridisSpan } from './colormap';
  import { NEAR_MISS } from './verdict';

  let {
    calculation,
    host,
    words,
    params,
    misses,
    isNear,
    onOpen,
    styleVersion,
  }: {
    calculation: Calculation;
    host: MapHost;
    words: MapWords;
    /** The two choices, the one across first. */
    params: readonly [SheetVar | undefined, SheetVar | undefined];
    /** The critical requirement that the design on the sheet misses. */
    misses: string | undefined;
    /** Whether that design is borderline. */
    isNear: boolean;
    onOpen: (l: Limit) => ((e: MouseEvent) => void) | undefined;
    styleVersion: number;
  } = $props();

  const { shownSheet, shownParam, runs, answeredRun } = $derived(calculation);
  const map = $derived(host.map);
  const colour = $derived(host.colour);
  const kept = $derived.by(() => {
    const { doc } = host;
    const [param = '', param2 = ''] = params.map((p) => p?.name);
    return calculation.keptBy(doc && { doc, param, param2 }).note;
  });
  const names = $derived(params.map((p) => (p ? paramLabelOf(words.doc, p.name) : '')));

  /** The width of the panel, and the width below which the table stands under the map. */
  let panel = $state(0);
  const NARROW = 44;
  const rem = $derived.by(() => {
    void styleVersion;
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  });
  const narrow = $derived(panel < NARROW * rem);

  // -- the designs --

  /** The design on the sheet: its two values, and what it costs. */
  const design = $derived.by(() => {
    const sized = runs.find((r) => r.design === 'sized')?.result;
    const valueOf = (p: SheetVar | undefined): number => (p && shownParam(p.name)?.value) ?? NaN;
    return {
      x: valueOf(params[0]),
      y: valueOf(params[1]),
      ...(sized && answeredRun ? costOf(shownSheet, sized) : {}),
    };
  });

  interface Row extends MarkedDesign, DesignCost {
    readonly name: string;
    readonly help?: string;
    readonly room?: number;
    readonly misses?: string;
  }
  /** Whether the goal of the sheet counts the supply current too. */
  const isByCurrent = $derived(map?.goal === 'current-area');
  const costName = $derived(isByCurrent ? COST_NAME : GATE_AREA);
  const rows = $derived.by((): Row[] => {
    if (!map) return [];
    const { x, y } = design;
    const room = map.rowsLeft || misses !== undefined ? undefined : roomAt(map, x, y);
    return [
      { kind: 'yours', name: 'your design', ...design, room, misses },
      ...(map.best
        ? [
            {
              kind: 'best' as const,
              name: `smallest ${costName}`,
              help: isByCurrent ? CONTROL_HELP.mapBest : CONTROL_HELP.mapSmallestArea,
              ...map.best,
            },
          ]
        : []),
      ...(map.roomiest ? [{ kind: 'roomiest' as const, name: 'most room', ...map.roomiest }] : []),
    ];
  });

  const estimated = $derived(map && estimatedText(map, design));

  // -- the colour --

  const coloured = $derived.by((): (MapColour & { unit?: string; name: string }) | undefined => {
    if (!map || !colour) return undefined;
    if (colour === GATE_AREA)
      return map.area && { name: GATE_AREA, of: (p) => p.area, span: map.area };
    const k = map.results.findIndex((r) => r.name === colour);
    const { name, unit, span } = map.results[k] ?? {};
    return name !== undefined && span ? { name, unit, of: (p) => p.values[k], span } : undefined;
  });
  const gradient = $derived.by(() => {
    void styleVersion;
    return viridisGradient(
      viridisSpan(getComputedStyle(document.documentElement).getPropertyValue('--bg')),
    ).replace('to top', 'to right');
  });

  // -- pointing --

  let pointed = $state.raw<Pointed>();
  /** Whether the pointed place shows `use`, because a tap put it there. */
  let tapped = $state(false);
  /** A design is calculated once the pointer has rested this long [ms]. */
  const REST = 300;
  $effect(() => {
    const p = pointed;
    if (p?.kind !== 'place' || host.running) return;
    const timer = setTimeout(() => host.calculate(p.x, p.y), REST);
    return () => clearTimeout(timer);
  });
  const outcome = $derived.by(() => {
    if (pointed?.kind !== 'place') return undefined;
    const runs = host.runsAt(pointed.x, pointed.y);
    return runs && placeText(runs, words, coloured);
  });

  let also = $state.raw<{ id: string; text: string }>();
  $effect(() => {
    void map;
    also = undefined;
  });
  function pick(p: Pointed, touch: boolean): void {
    tapped = touch && p.kind === 'place' && !host.running;
    if (p.kind === 'place') {
      if (!touch) use(p.x, p.y);
      return;
    }
    const { x, y } = p.end.beyond;
    host.calculate(x, y, () => {
      const runs = host.runsAt(x, y);
      if (runs) also = { id: p.id, text: alsoText(runs, p.id, words) };
    });
  }
  /** Write a design into the sheet, after it was calculated at every point that the verdict checks. */
  const use = (x: number, y: number): void =>
    host.calculate(x, y, () => {
      pointed = undefined;
      host.use(x, y);
    });
</script>

{#snippet tip(p: Pointed)}
  <div class="tip" data-map-tip={p.kind}>
    {#if p.kind === 'edge'}
      {edgeText(p.end.by, words)}
    {:else}
      <span>{names[0]} <b>{choiceText(p.x, params[0])}</b></span>
      <span>{names[1]} <b>{choiceText(p.y, params[1])}</b></span>
      {#if outcome}<span class="outcome" class:within={outcome.isNear}>{outcome.text}</span>{/if}
      {#if tapped}<button type="button" class="use" onclick={() => use(p.x, p.y)}>use</button>{/if}
    {/if}
  </div>
{/snippet}

{#if host.unmapped}
  <p class="feas" data-no-map>{CONTROL_HELP.analysisUndetermined}</p>
{/if}
{#if kept}
  <div class="scap" data-kept-lengths>{kept}</div>
{/if}
<div class="map" bind:clientWidth={panel} data-choice-map>
  {#if map}
    {@const none = noneText(map, words)}
    {#if none}<p class="none" data-map-none>{none}</p>{/if}
    {#if map.x.searched && map.y.searched && panel}
      <div class="parts" class:narrow>
        <div>
          <MapPlot
            {map}
            {words}
            {params}
            room={panel}
            square={narrow}
            colour={coloured}
            marks={rows}
            spoken={(limits) => spokenMap(map, limits, params, words)}
            {also}
            {pointed}
            {tip}
            onPoint={(p) => {
              pointed = p;
              tapped = false;
            }}
            onPick={pick}
            {onOpen}
            {styleVersion}
          />
          {#if coloured}
            <div class="scale" data-map-scale={coloured.name}>
              <span class="m">{colourText(coloured.span[0], coloured, words)}</span>
              {#if coloured.span[1] > coloured.span[0]}
                <i style:background={gradient}></i>
                <span class="m">{colourText(coloured.span[1], coloured, words)}</span>
              {/if}
              <span>{resultText(coloured.name)}{isLog(coloured.span) ? ', log' : ''}</span>
            </div>
          {/if}
        </div>
        <div class="designs">
          <table>
            <thead>
              <tr>
                <td></td>
                {#each names as name, k (k)}<th scope="col">{name}</th>{/each}
                <th scope="col">{costName}</th>
                <th scope="col" title={CONTROL_HELP.mapRoom}>room</th>
                <td></td>
              </tr>
            </thead>
            <tbody>
              {#each rows as r (r.kind)}
                {@const cost = costOnMap(r, isByCurrent)}
                <tr data-map-design={r.kind}>
                  <th scope="row" title={r.help}
                    ><span
                      ><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true"
                        ><MapMark kind={r.kind} /></svg
                      >{r.name}</span
                    ></th
                  >
                  <td class="m">{choiceText(r.x, params[0])}</td>
                  <td class="m">{choiceText(r.y, params[1])}</td>
                  <td class="m cost"
                    >{#if cost}<FileValue
                        value={cost}
                        what="{costName}, {r.name}"
                        isInText
                      />{/if}</td
                  >
                  <td
                    class="m"
                    class:misses={r.misses !== undefined && !isNear}
                    class:within={r.misses !== undefined && isNear}
                    >{#if r.misses !== undefined}{isNear
                        ? NEAR_MISS
                        : '✗'}{UNIT_SPACE}{r.misses}{:else if r.room !== undefined}{roomText(
                        r.room,
                      )}{/if}</td
                  >
                  <td
                    >{#if r.kind !== 'yours'}<button
                        type="button"
                        class="use"
                        aria-label="use the design with the {r.name}"
                        onclick={() => use(r.x, r.y)}>use</button
                      >{/if}</td
                  >
                </tr>
              {/each}
            </tbody>
          </table>
          {#if estimated}<p class="estimated" data-map-estimated>{estimated}</p>{/if}
        </div>
      </div>
    {/if}
  {/if}
  {#if host.used}
    {@const { x, y } = host.used}
    <p class="set" data-map-set>
      Set from the map: {names[0]}{UNIT_SPACE}={UNIT_SPACE}{choiceText(x, params[0])}, {names[1]}{UNIT_SPACE}={UNIT_SPACE}{choiceText(
        y,
        params[1],
      )}.
      <button type="button" class="use" onclick={host.undo}>undo</button>
    </p>
  {/if}
</div>

<style>
  .map {
    min-width: 0;
    margin-top: var(--s-4);
    font: var(--t-row);
    font-size: var(--row);
  }
  .none,
  .set {
    margin: 0 0 var(--s-3);
  }
  .set {
    margin: var(--s-3) 0 0;
  }
  .parts {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--s-4) var(--s-6);
  }
  .parts > div {
    flex: none;
    max-width: 100%;
  }
  .parts > .designs {
    flex: 1 1 22rem;
    margin-top: var(--s-4);
  }
  .narrow > .designs {
    flex-basis: 100%;
    margin-top: 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  .estimated {
    margin: var(--s-2) 0 0;
    color: var(--muted);
  }
  th,
  td {
    padding: var(--s-2) 0 var(--s-2) var(--s-3);
    text-align: right;
    font-weight: 400;
    white-space: nowrap;
  }
  .narrow th,
  .narrow td {
    padding-left: var(--s-2);
  }
  .narrow th {
    white-space: normal;
  }
  /* The unit goes under the number where the table has no room beside it. */
  .narrow .cost :global(.number) {
    white-space: normal;
  }
  thead > tr > * {
    padding-top: 0;
    border-bottom: 1px solid var(--ink);
    font-size: var(--head);
    color: var(--muted);
  }
  tbody > tr > * {
    border-bottom: 1px solid var(--rule);
  }
  tbody th {
    padding-left: 0;
    text-align: left;
  }
  tbody th span {
    display: flex;
    align-items: center;
    gap: var(--s-1);
  }
  tbody th svg {
    flex: none;
  }
  .m {
    font: var(--t-value);
    font-size: var(--row);
  }
  .misses {
    color: var(--fail);
  }
  .use {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .use:hover {
    text-decoration: underline;
  }
  .scale {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    margin: var(--s-2) 0 0 2.75rem;
    color: var(--muted);
  }
  .scale i {
    flex: 0 1 10rem;
    height: 0.625rem;
  }
  .scale span {
    white-space: nowrap;
  }
  .tip {
    padding: var(--s-1) var(--s-2);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    background: var(--bg);
    box-shadow: 0 2px 8px var(--shadow);
    font: var(--t-row);
    font-size: var(--row);
  }
  .tip b {
    font: var(--t-value);
    font-size: var(--row);
  }
  .tip span + span {
    margin-left: var(--s-3);
  }
  .tip .outcome {
    display: block;
    margin-left: 0;
  }
  .tip .use {
    pointer-events: auto;
  }
</style>
