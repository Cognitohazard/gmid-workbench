<script lang="ts" module>
  /** What a part, or the name of a node, shows beside what the drawing has for it. */
  export interface Look {
    /** Blue: something of it is left to set or to answer. */
    readonly isOpen?: boolean;
    /** Red: something of it is to correct. */
    readonly isWrong?: boolean;
    /** Amber: the designer should know something about it. */
    readonly isNoted?: boolean;
    /** Grey: it stands outside the circuit. */
    readonly isOutside?: boolean;
    readonly isLit?: boolean;
    /** The text at its place for a value, or `waits` for a hatch. */
    readonly value?: string | typeof WAITS;
    /** Whether that text is red. */
    readonly isMissed?: boolean;
    /** What stands beside the pointer. */
    readonly title?: string;
    readonly button?: {
      readonly label: string;
      readonly isPressed?: boolean;
      /** `byKey` tells that a key and not the pointer pressed it. */
      readonly press: (byKey: boolean) => void;
    };
  }
  export const WAITS = Symbol('waits');
</script>

<script lang="ts">
  // The schematic of a circuit, drawn from its connections. The picture is that of the core. This component
  // gives its parts and its names their colours and their values, and makes them answer a click.
  import { svgOf, type Circuit, type Drawing } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import { drawAside, type Drawings } from './drawaside';

  let {
    name = '',
    circuit,
    drawings,
    keepsPlaces = false,
    label,
    partAt = () => undefined,
    nodeAt = () => undefined,
    top,
    onDrawn,
  }: {
    /** Which circuit it is, where there are several. The picture of one never stands under the name of
     *  another. */
    name?: string;
    circuit: Circuit;
    drawings: Drawings;
    /** Whether the parts stay where they are when the circuit changes. */
    keepsPlaces?: boolean;
    label: string;
    partAt?: (part: string) => Look | undefined;
    nodeAt?: (node: string) => Look | undefined;
    /** What stands above the picture, in its frame. */
    top?: Snippet;
    /** Runs when a new picture is there. `focus` puts the focus on a part. */
    onDrawn?: (focus: (part: string) => void) => void;
  } = $props();

  /** The least size of one step of the grid [px]. The smallest letters are then 9 px high, and a wider
   *  drawing scrolls sideways. A regulator of 17 parts fits beside the requirements in a window of
   *  1280 px. */
  const LEAST_STEP = 7.2;

  const wanted = $derived(
    JSON.stringify({ parts: circuit.parts, ports: circuit.ports, rooms: circuit.rooms }),
  );
  let picture = $state.raw<{ of: string; svg: string }>();
  $effect(() => {
    const [of, from] = [name, wanted];
    const show = (drawing: Drawing): void => {
      drawings.set(of, { from, drawing });
      picture = { of, svg: svgOf(drawing) };
    };
    const last = drawings.get(of);
    if (last?.from === from) return show(last.drawing);
    return drawAside(JSON.parse(from) as Circuit, keepsPlaces ? last?.drawing : undefined, show);
  });
  /** The picture stays while a change of the circuit is drawn. */
  const svg = $derived(picture?.of === name ? picture.svg : undefined);

  let pane = $state<HTMLElement>();
  const groups = (attribute: string): SVGGElement[] => [
    ...pane!.querySelectorAll<SVGGElement>(`[${attribute}]`),
  ];

  $effect(() => {
    if (svg === undefined) return;
    const drawn = pane!.querySelector('svg')!;
    drawn.style.minWidth = `${drawn.viewBox.baseVal.width * LEAST_STEP}px`;
  });

  $effect(() => {
    if (svg === undefined) return;
    for (const g of groups('data-part')) give(g, partAt(g.dataset.part!) ?? {});
    for (const g of groups('data-node')) give(g, nodeAt(g.dataset.node!) ?? {});
    for (const g of groups('data-line'))
      g.toggleAttribute('data-is-outside', !!nodeAt(g.dataset.line!)?.isOutside);
  });

  // This runs after the effect above, because a part takes the focus only as a button.
  $effect(() => {
    if (svg === undefined) return;
    onDrawn?.((part) =>
      groups('data-part')
        .find((g) => g.dataset.part === part)
        ?.focus(),
    );
  });

  function give(g: SVGGElement, look: Look): void {
    const { value, button } = look;
    g.toggleAttribute('data-is-open', !!look.isOpen);
    g.toggleAttribute('data-is-wrong', !!look.isWrong);
    g.toggleAttribute('data-is-noted', !!look.isNoted);
    g.toggleAttribute('data-is-outside', !!look.isOutside);
    g.toggleAttribute('data-is-lit', !!look.isLit);
    const place = g.querySelector<SVGElement>('[data-value]');
    if (place) {
      place.textContent = value === WAITS ? HATCH : (value ?? '');
      place.toggleAttribute('data-is-hatch', value === WAITS);
      place.toggleAttribute('data-is-missed', !!look.isMissed);
    }
    g.querySelector('title')?.remove();
    if (look.title) {
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = look.title;
      g.prepend(title);
    }
    g.onclick = button ? (e) => button.press(e.detail === 0) : null;
    g.onkeydown = button
      ? (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          button.press(true);
        }
      : null;
    for (const [key, text] of Object.entries({
      role: button && 'button',
      tabindex: button && '0',
      'aria-label': button?.label,
      'aria-pressed': button?.isPressed === undefined ? undefined : String(button.isPressed),
    }))
      if (text === undefined) g.removeAttribute(key);
      else g.setAttribute(key, text);
  }
  /** What stands in place of a number that is not there yet. */
  const HATCH = '/////';
</script>

<div class="frame">
  {@render top?.()}
  <div
    class="pane"
    role="group"
    aria-label={label}
    aria-busy={svg === undefined}
    bind:this={pane}
    data-schematic
  >
    {#if svg === undefined}<p class="wait">Drawing the circuit…</p>{:else}{@html svg}{/if}
  </div>
</div>

<style>
  .frame {
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
  }
  .pane {
    max-height: min(70vh, 48rem);
    overflow: auto;
    /* The picture has a step of room at each side. */
    padding: var(--s-3) var(--s-1);
  }
  .pane :global(svg) {
    display: block;
    max-width: 100%;
    height: auto;
    margin: 0 auto;
    font-family: var(--sans);
  }
  .pane :global([data-is-outside]) {
    color: var(--muted);
  }
  .pane :global([data-is-noted]) {
    color: var(--near);
  }
  .pane :global([data-is-open]) {
    color: var(--accent);
  }
  .pane :global([data-is-wrong]) {
    color: var(--fail);
  }
  /* The small texts are grey by their transparency, and that is too pale in a colour. */
  .pane :global([data-is-noted] text),
  .pane :global([data-is-open] text),
  .pane :global([data-is-wrong] text),
  .pane :global([data-is-outside] text),
  .pane :global([data-is-missed]) {
    fill-opacity: 1;
  }
  .pane :global([data-value]) {
    fill: var(--muted);
    fill-opacity: 1;
  }
  .pane :global([data-value][data-is-hatch]) {
    fill: var(--faint);
  }
  .pane :global([data-value][data-is-missed]) {
    fill: var(--fail);
  }

  /* The area lies over the lines that end at the part, so its colour lets them through. */
  .pane :global([data-is-lit] > [data-area]),
  .pane :global([aria-pressed='true'] > [data-area]) {
    fill: var(--accent);
    fill-opacity: 0.12;
  }
  .pane :global([aria-pressed='true'] > [data-area]) {
    stroke: var(--accent);
    stroke-width: 1px;
    vector-effect: non-scaling-stroke;
  }
  /* The area has the ring, because an outline would be as wide as steps of the grid. */
  .pane :global([role='button']) {
    outline: none;
    cursor: pointer;
  }
  .pane :global([role='button'] > [data-area]) {
    pointer-events: all;
  }
  .pane :global([role='button']:not([aria-pressed='true']):hover > [data-area]) {
    fill: currentColor;
    fill-opacity: 0.08;
  }
  .pane :global([role='button']:focus-visible > [data-area]) {
    stroke: var(--focus);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }
  /* A drawing is there in a moment, so the words wait before they show. */
  .wait {
    margin: 0;
    color: var(--muted);
    animation: show 0s 0.4s backwards;
  }
  @keyframes show {
    from {
      visibility: hidden;
    }
  }
</style>
