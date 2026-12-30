<script lang="ts" module>
  /** How each choice moves each headroom. */
  export interface Effects extends Pick<ChoiceHost, 'rows' | 'outdated'> {
    /** Why nothing can be calculated. Absent while a result can still come. */
    readonly notReady?: string;
  }
</script>

<script lang="ts">
  // The branches of a sheet file from the supply to ground, drawn to scale. In each transistor, the filled
  // part is V_DSAT and the open part is its headroom. A click on a transistor shows the choices that move
  // its headroom, as fields.
  import {
    WITHHELD_NAME,
    addressOf,
    findableLengths,
    lengthText,
    millivoltText,
    sheetFile,
    type Drawing,
  } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import { canvasCircuit } from './canvas';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { GM_ID } from './dashboard';
  import { drawAside, type Drawings } from './drawaside';
  import type { FieldView } from './filefields';
  import { flowsText, type CountedFile, type FileRows } from './filerows';
  import type { FileValues } from './filevalues';
  import { CONTROL_HELP } from './help';
  import { escapeHtml, htmlPlain, qLabel } from './labels';
  import Help from './Help.svelte';
  import { firstOf, movesOf, moveText } from './voltagemoves';
  import {
    HATCH,
    placesOf,
    voltText,
    wordsOf,
    type Measure,
    type PlacedBox,
    type Stroke,
    type TextKind,
  } from './voltageplaces';
  import { branchesOf, pictureOf, reasonsOf, type VoltageBox } from './voltages';
  import Why from './Why.svelte';

  let {
    counted,
    rows,
    values,
    drawings,
    effects,
    picked,
    onPick,
    field,
    under,
  }: {
    counted: CountedFile;
    rows: FileRows;
    values: FileValues;
    drawings: Drawings;
    effects: Effects;
    /** The transistor that was clicked last. */
    picked: string | undefined;
    onPick: (transistor: string) => void;
    field: Snippet<[FieldView, { readonly hasUnit?: boolean }]>;
    /** What stands under a field. */
    under: Snippet<[FieldView]>;
  } = $props();

  // ── The order of the branches, which is that of the canvas
  const canvas = $derived(canvasCircuit(counted.lines, rows));
  const wanted = $derived(
    JSON.stringify({ parts: canvas.parts, ports: canvas.ports, rooms: canvas.rooms }),
  );
  let places = $state.raw<ReadonlyMap<string, number>>();
  $effect(() => {
    const from = wanted;
    const use = (drawing: Drawing): void => {
      drawings.set('', { from, drawing });
      places = new Map(drawing.parts.map(({ part, x }) => [part.name, x]));
    };
    const last = drawings.get('');
    if (last?.from === from) return use(last.drawing);
    return drawAside(JSON.parse(from), undefined, use);
  });
  const branches = $derived(
    places && branchesOf(sheetFile.circuitOf(counted.lines), (part) => places!.get(part)),
  );
  const picture = $derived(branches && pictureOf(branches, values.voltages));

  // ── The places on the screen, in rem, so that the picture grows with the text size of the page
  let [width, tenRem] = $state([0, 160]);
  const brush = document.createElement('canvas').getContext('2d')!;
  const root = getComputedStyle(document.documentElement);
  const FONTS: Record<TextKind, string> = {
    name: `650 13px ${root.getPropertyValue('--sans')}`,
    value: `400 13px ${root.getPropertyValue('--mono')}`,
    note: `400 11.5px ${root.getPropertyValue('--sans')}`,
  };
  const measure: Measure = (text, kind) => {
    brush.font = FONTS[kind];
    return brush.measureText(text).width;
  };
  const pictures = $derived(
    picture && width ? placesOf(picture, (width / tenRem) * 160, measure) : [],
  );
  const rem = (px: number): string => `${px / 16}rem`;
  const at = (r: { x: number; y: number; w: number; h: number }): string =>
    `left:${rem(r.x)};top:${rem(r.y)};width:${rem(r.w)};height:${rem(r.h)}`;
  const path = ([x1, y1, x2, y2]: Stroke): string => `M${x1} ${y1}L${x2} ${y2}`;

  // ── The words
  const wordHtml = (text: string): string => escapeHtml(text).replace('V_DSAT', qLabel('vdsat'));
  const saturationOf = (b: VoltageBox) => (b.kind === 'transistor' ? b.saturation : undefined);
  /** Whether something moves the margin that a box shows. */
  const hasMargin = (b: VoltageBox): boolean => saturationOf(b)?.region !== undefined;
  const hasOpenPart = (b: VoltageBox): boolean =>
    b.upper - b.lower > (saturationOf(b)?.vdsat ?? Infinity);
  const nameOf = (b: VoltageBox): string => (b.kind === 'unknown' ? b.names.join(', ') : b.name);
  const isKnown = (b: VoltageBox): boolean => b.kind !== 'unknown';

  /** V_DS as the sheet draws the part, which is the sign that its row has. */
  const vdsText = (b: VoltageBox): string =>
    voltText(b.kind === 'transistor' && b.flows ? b.lower - b.upper : b.upper - b.lower);

  /** Everything about a box, for the pointer. */
  function titleOf(b: VoltageBox): string {
    if (b.kind === 'unknown') return reasonsOf(b.nodes, values).join('\n');
    const saturation = saturationOf(b);
    const { margin, shortOfHtml } = saturation?.region ?? {};
    const flows = b.kind === 'transistor' ? b.flows : undefined;
    return [
      `V_DS ${vdsText(b)}`,
      ...(flows ? [flowsText(flows)] : []),
      ...(saturation?.vdsat === undefined ? [] : [`V_DSAT ${voltText(saturation.vdsat)}`]),
      ...(shortOfHtml === undefined || margin === undefined
        ? []
        : [`headroom ${millivoltText(margin)}, and it needs ${htmlPlain(shortOfHtml)}`]),
    ].join('\n');
  }
  /** The nodes whose reason is open. */
  let asked = $state.raw<readonly string[]>();
  const reasons = $derived(
    asked && picture?.boxes.some((b) => b.kind === 'unknown' && `${b.nodes}` === `${asked}`)
      ? reasonsOf(asked, values)
      : [],
  );
  function press(b: VoltageBox): void {
    if (b.kind === 'unknown') asked = `${asked}` === `${b.nodes}` ? undefined : b.nodes;
    else onPick(nameOf(b));
  }

  // ── The transistor that was clicked
  const pickedBox = $derived(picture?.boxes.find((b) => hasMargin(b) && nameOf(b) === picked));
  const isTriode = $derived(
    pickedBox !== undefined && saturationOf(pickedBox)?.region?.is === 'triode',
  );
  const lengths = $derived(findableLengths(counted.lines));
  const moves = $derived(
    pickedBox &&
      effects.rows &&
      movesOf(effects.rows, nameOf(pickedBox), (param) => lengths.has(param)),
  );
  /** The transistor whose list is open in full. */
  let moreOf = $state<string>();
  const shownMoves = $derived((moreOf === picked ? moves : moves && firstOf(moves)) ?? []);

  const has = (is: (b: VoltageBox) => boolean): boolean => !!picture?.boxes.some(is);
  const least = $derived(values.leastHeadroom);
</script>

<h3>
  <span>Voltages of each branch <Help text={CONTROL_HELP.voltages} /></span>
  {#if least}
    {@const { transistor, here, worst, withoutHtml } = least}
    <span class="least" data-voltages-least
      >least headroom <button type="button" class="link" onclick={() => onPick(transistor)}
        >{transistor}</button
      >
      {#if here}<span class:fail={here.isShort}>{@html here.html}</span>{/if}{#if worst}{here
          ? ', '
          : ''}<span class:fail={worst.isShort}>{@html worst.html}</span>
        at {@html worst.whereHtml}{/if}{#if withoutHtml.length}, {WITHHELD_NAME} at {@html withoutHtml.join(
          ', ',
        )}{/if}</span
    >
  {/if}
</h3>

{#snippet box(p: PlacedBox)}
  {@const { box: b, text } = p}
  {@const words = wordsOf(b)}
  {@const saturation = saturationOf(b)}
  {@const isButton = !isKnown(b) || hasMargin(b)}
  <div
    class="box {b.kind}"
    class:fail={p.isFail}
    role="row"
    style={at(p)}
    title={titleOf(b)}
    data-box={nameOf(b)}
    data-is-picked={b === pickedBox || undefined}
  >
    <span class="sr" role="cell"
      >{b.from === b.to ? b.from + 1 : `${b.from + 1} to ${b.to + 1}`}</span
    >
    <span class="sr" role="cell"
      >{#if isButton}<button
          type="button"
          aria-pressed={b.kind === 'unknown' ? `${asked}` === `${b.nodes}` : b === pickedBox}
          onclick={() => press(b)}>{nameOf(b)}</button
        >{:else}{nameOf(b)}{/if}</span
    >
    <span class="sr" role="cell">{isKnown(b) ? vdsText(b) : 'not known'}</span>
    <span class="sr" role="cell"
      >{saturation?.vdsat === undefined ? '' : voltText(saturation.vdsat)}</span
    >
    <span class="sr" role="cell"
      >{b.kind === 'transistor' ? (words.value ?? words.note ?? '') : (words.note ?? '')}</span
    >
  </div>
  <!-- What the eye sees of it. The row above has the same in words. -->
  <div class="look" aria-hidden="true">
    {#if p.filled}<div class="filled" class:fail={p.isFail} style={at(p.filled)}></div>{/if}
    {#if p.missing}<div class="missing" style={at(p.missing)} data-missing></div>{/if}
    <div class="text" class:fail={text.isFail} class:apart={!!text.leader} style={at(text)}>
      {#each text.lines as line, i (i)}<div>
          {#each line as piece, k (k)}{#if piece.text === HATCH}<span class="hatch"
              ></span>{:else}<span class={piece.kind}>{@html wordHtml(piece.text)}</span
              >{/if}{/each}
        </div>{/each}
    </div>
    <div class="ring" style={at(p)}></div>
  </div>
{/snippet}

<div class="measure" aria-hidden="true" bind:clientWidth={tenRem}></div>
<div class="frame" bind:clientWidth={width} data-voltages-picture aria-busy={!picture}>
  {#if !canvas.parts.length}
    <p data-voltages-empty>The circuit has no part yet. Add one in Rows.</p>
  {:else if !picture}
    <p class="wait">Drawing the branches…</p>
  {:else if !picture.boxes.length}
    <p data-voltages-empty>No branch of the circuit carries a direct current.</p>
  {/if}
  {#each picture?.boxes.length ? pictures : [] as p, i (i)}
    {#if i > 0}<h4>Bias branches</h4>{/if}
    <div class="scroll">
      <div
        class="picture"
        role="table"
        aria-label={i > 0 ? 'Bias branches' : 'Voltages of each branch'}
        style="width:{rem(p.width)};height:{rem(p.height)}"
      >
        <div class="axis" aria-hidden="true">
          {#each p.ticks as tick (tick.y)}<span style="top:{rem(tick.y)}">{tick.text}</span>{/each}
        </div>
        <div class="sr" role="row">
          {#each ['branch', 'transistor', 'V_DS', 'V_DSAT', 'headroom'] as head (head)}<span
              role="columnheader">{head}</span
            >{/each}
        </div>
        {#each p.boxes as each (nameOf(each.box))}{@render box(each)}{/each}
        <svg aria-hidden="true" viewBox="0 0 {p.width} {p.height}">
          {#each p.links as link, k (k)}<path class="node" d={path(link)} />{/each}
          {#each p.boxes as { box: b, x, y, h, isFail, text }, k (k)}
            {#if b.kind === 'source'}
              {@const [sx, middle] = [x + 8, y + h / 2]}
              <g class="source" class:fail={isFail}>
                <path d="M{sx} {y}V{y + h}" />
                <path class="arrow" d="M{sx - 4} {middle - 4}h8l-4 8z" />
              </g>
            {/if}
            {#if text.leader}<path class="leader" d={path(text.leader)} />{/if}
          {/each}
          {#each p.labels as { node, leader } (node)}{#if leader}<path
                class="leader"
                d={path(leader)}
              />{/if}{/each}
        </svg>
        {#each p.labels as label (label.node)}
          <div class="label" aria-hidden="true" style={at(label)} data-voltage={label.node}>
            {label.name} <span>{label.volts}</span>
          </div>
        {/each}
      </div>
    </div>
  {/each}
  {#if picture?.boxes.length}
    <p class="legend" aria-hidden="true">
      {#if has((b) => saturationOf(b)?.vdsat !== undefined)}
        <span><i class="is-filled"></i>{@html qLabel('vdsat')}, needed for saturation</span>
      {/if}
      {#if has(hasOpenPart)}
        <span><i></i>headroom, {@html qLabel('vds')} − {@html qLabel('vdsat')}</span>
      {/if}
      {#if has((b) => b.kind === 'source')}<span>↓ an ideal current source</span>{/if}
      {#if has((b) => !isKnown(b))}<span><i class="is-unknown"></i>{WITHHELD_NAME} yet</span>{/if}
    </p>
  {/if}
</div>
{#each reasons as reason (reason)}<p class="reason" role="status">{reason}</p>{/each}
{#if branches?.unplaced.length}
  <p data-unplaced>
    Not drawn, because the currents inside are not known: {branches.unplaced.join(', ')}
  </p>
{/if}
{#if canvas.undrawn.length}
  <p data-undrawn>
    Not drawn, because a node is missing: {canvas.undrawn
      .map(({ nameHtml }) => htmlPlain(nameHtml))
      .join(', ')}
  </p>
{/if}

{#if pickedBox}
  <div class="moves" class:outdated={effects.outdated} data-moves={nameOf(pickedBox)}>
    <h4>
      {isTriode ? 'What moves the triode margin of' : 'What moves the headroom of'}
      {nameOf(pickedBox)}
    </h4>
    {#each shownMoves as { param, volts, falls, next }, i (param)}
      {@const view = rows.fieldFor(param)}
      {#if i === 0 || (next !== undefined && shownMoves[i - 1].next === undefined)}
        <div class="move head">
          <span>{i === 0 ? 'choice' : ''}</span><span class="rise"
            >{next === undefined ? 'if it rises 1\u00a0%' : 'if L rises to the next length'}</span
          >
        </div>
      {/if}
      <div class="move" data-move={addressOf(param)}>
        <span>{@html view?.labelHtml ?? qLabel(param)}</span>
        <span
          >{#if view}{@render field(view, { hasUnit: view.path.at(-1) !== GM_ID })}{/if}</span
        >
        <span class="effect"
          >{#if effects.notReady}<span class="hatch"
            ></span>{:else}{#if falls || next !== undefined}<span class="to"
                >{next === undefined ? '1\u00a0% less' : `at ${lengthText(next)}`}</span
              >&nbsp;{/if}{moveText(volts)}{/if}</span
        >
        {#if view}{@render under(view)}{/if}
      </div>
    {/each}
    {#if moves && moves.length > shownMoves.length}
      <button type="button" class="link" onclick={() => (moreOf = picked)}
        >{moves.length - shownMoves.length} more</button
      >
    {/if}
    {#if effects.notReady}
      <p>{WITHHELD_NAME} <Why text={effects.notReady} about="is no change calculated" /></p>
    {:else if !moves || effects.outdated}
      <p class="wait">Calculating the changes…</p>
    {:else if !moves.length}
      <p>No choice moves it.</p>
    {/if}
  </div>
{/if}

<style>
  h3,
  h4 {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 0 var(--s-3);
    margin: 0;
    padding-bottom: var(--s-1);
    font: var(--t-head);
    font-size: calc(0.8125rem * var(--text-scale));
    border-bottom: 1px solid var(--muted);
  }
  .frame h4 {
    margin-top: var(--s-3);
    font-weight: 400;
    color: var(--muted);
    border: 0;
  }
  .least {
    font-weight: 400;
    color: var(--muted);
  }
  p {
    margin: var(--s-2) 0;
    color: var(--muted);
  }
  .least .fail {
    color: var(--fail);
  }
  .link {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .measure {
    width: 10rem;
    height: 0;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* ---------- The picture */
  /* Its layers stay under the head of the panel, which is fixed while the page scrolls. */
  .frame {
    isolation: isolate;
  }
  .scroll {
    overflow-x: auto;
  }
  .picture {
    position: relative;
  }
  .picture > svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  /* The scale stays in view when the branches scroll sideways. */
  .axis {
    position: sticky;
    left: 0;
    z-index: 3;
    width: 2rem;
    height: 100%;
    font: var(--t-note);
    color: var(--muted);
    background: var(--bg);
  }
  .axis span {
    position: absolute;
    right: var(--s-1);
    transform: translateY(-50%);
  }
  .axis span::after {
    content: '';
    position: absolute;
    top: 50%;
    left: calc(100% + 1px);
    width: 3px;
    border-top: 1px solid var(--muted);
  }
  .box {
    position: absolute;
    border: 1px solid var(--field-edge);
    background: var(--field);
  }
  .box.diode,
  .box.plain {
    border-color: var(--rule);
    background: none;
  }
  .box.source {
    border: 0;
    background: none;
  }
  .box.unknown {
    background: repeating-linear-gradient(-45deg, var(--rule) 0 1px, transparent 1px 6px);
  }
  .box.fail:not(.source) {
    border-color: var(--fail);
  }
  /* The button of a box is as large as the box. Its words are those of the cell. */
  .box .sr:has(button) {
    inset: 0;
    width: auto;
    height: auto;
    clip-path: none;
  }
  .box button {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    font-size: 0;
    color: transparent;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .box button:focus-visible {
    outline: none;
  }
  .look,
  .look > * {
    pointer-events: none;
  }
  .look > *,
  .label {
    position: absolute;
  }
  /* It lies over the parts of the picture beside the box. */
  .ring {
    z-index: 1;
  }
  .box:has(button:hover) + .look .ring {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .box:has(button:focus-visible) + .look .ring,
  .box[data-is-picked] + .look .ring {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .filled {
    background: var(--tint);
    border: 1px solid var(--field-edge);
  }
  .filled.fail {
    background: var(--fail-tint);
    border-color: var(--fail);
  }
  .missing {
    z-index: 1;
    background: radial-gradient(var(--fail) 1px, transparent 1.4px) 0 0 / 5px 5px;
  }
  .text {
    white-space: nowrap;
  }
  .text > div {
    display: flex;
    align-items: baseline;
    gap: 0.4375rem;
  }
  .text .name {
    font: 650 0.8125rem/1.125rem var(--sans);
  }
  .text .value {
    font: 400 0.8125rem/1.125rem var(--mono);
  }
  .text .note {
    font: var(--t-note);
    color: var(--muted);
  }
  .text .hatch {
    height: 0.6875rem;
    margin: 0.21875rem 0;
  }
  .text.fail :is(.value, .note) {
    color: var(--fail);
  }
  .label {
    z-index: 2;
    padding: 0 0.25rem;
    font: var(--t-note);
    white-space: nowrap;
    background: var(--bg);
    pointer-events: none;
  }
  .label span {
    color: var(--muted);
  }
  svg path {
    fill: none;
    stroke: var(--field-edge);
  }
  svg .arrow {
    fill: var(--field-edge);
  }
  svg .fail path {
    stroke: var(--fail);
  }
  svg .fail .arrow {
    fill: var(--fail);
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-4);
    margin-left: 2.5rem;
    font: var(--t-note);
  }
  .legend i {
    display: inline-block;
    width: 0.875rem;
    height: 0.625rem;
    margin-right: var(--s-1);
    border: 1px solid var(--field-edge);
    background: var(--field);
  }
  .legend .is-filled {
    background: var(--tint);
  }
  .legend .is-unknown {
    background: repeating-linear-gradient(-45deg, var(--faint) 0 1px, transparent 1px 4px);
  }

  /* ---------- What moves the headroom */
  .moves {
    max-width: 28rem;
    margin-top: var(--s-4);
  }
  .move {
    display: grid;
    grid-template-columns: minmax(6rem, 1fr) minmax(7rem, auto) 8rem;
    column-gap: var(--s-2);
    align-items: center;
    min-height: 1.75rem;
    padding: var(--s-0) 0;
  }
  .move + .move {
    border-top: 1px solid var(--rule);
  }
  .move.head {
    min-height: 0;
    font: var(--t-note);
    color: var(--muted);
  }
  .move > :nth-child(3),
  .rise {
    text-align: right;
  }
  .rise {
    grid-column: 2 / -1;
  }
  .to {
    font: var(--t-note);
    color: var(--muted);
  }
  .effect {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .outdated .effect {
    color: var(--faint);
  }
  .wait {
    animation: show 0s 0.4s backwards;
  }
  @keyframes show {
    from {
      visibility: hidden;
    }
  }
</style>
