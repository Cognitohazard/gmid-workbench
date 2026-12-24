<script lang="ts">
  // The schematic of the netlist in hand, drawn from its connections. A transistor without a channel type
  // is blue, and so is a box that has one inside. A box that stands for a circuit of the file opens with a
  // click, and the path above the drawing leads back.
  import { svgOf, type Drawing, type Part } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import { drawAside } from './drawaside';
  import type { NetlistImport } from './netlistimport.svelte';
  import Remarks from './Remarks.svelte';

  let {
    netlist,
    lit = [],
  }: {
    netlist: NetlistImport;
    /** The transistors that light up, as the netlist names them. */
    lit?: readonly string[];
  } = $props();

  /** The least size of one step of the grid [px]. The smallest letters are then 9 px high, and a wider
   *  drawing scrolls sideways. */
  const LEAST_STEP = 7.5;

  const plain = $derived(netlist.drawn);
  const calls = $derived(
    new Map(
      plain.parts.flatMap((p) => {
        const circuit = circuitOf(p);
        return circuit === undefined ? [] : [[p.name, circuit] as const];
      }),
    ),
  );
  /** The circuit of the file that a box stands for. */
  function circuitOf(p: Part): string | undefined {
    if (p.kind !== 'box' || p.text === undefined) return undefined;
    return plain.circuits.find((c) => c.name === p.text)?.name;
  }
  /** The drawing changes with the parts and their types, and not with the table of a model. */
  const wanted = $derived(
    JSON.stringify({ circuit: plain.circuit, parts: plain.parts, ports: plain.ports }),
  );

  let picture = $state.raw<{ of: string; svg: string }>();
  $effect(() => {
    const from = wanted;
    const circuit = JSON.parse(from) as typeof plain;
    const of = circuit.circuit!;
    const show = (drawing: Drawing): void => {
      netlist.drawings.set(of, { from, drawing });
      picture = { of, svg: svgOf(drawing) };
    };
    const last = netlist.drawings.get(of);
    if (last?.from !== from) return drawAside(circuit, last?.drawing, show);
    show(last.drawing);
  });
  /** The picture stays while a new type changes it, and never stands under the name of another circuit. */
  const svg = $derived(picture && picture.of === plain.circuit ? picture.svg : undefined);

  /** The drawn parts that these transistors are in: the transistor itself, or the box around it. */
  function holding(transistors: readonly string[]): Set<string> {
    const lead = netlist.opened.map((c) => `${c.part}.`).join('');
    const inside = transistors.filter((t) => t.startsWith(lead)).map((t) => t.slice(lead.length));
    const names = plain.parts.map((p) => p.name);
    return new Set(names.filter((n) => inside.some((t) => t === n || t.startsWith(`${n}.`))));
  }
  const open = $derived(
    netlist.models.filter((m) => !m.type && !m.isOther).flatMap((m) => m.parts.map((p) => p.name)),
  );

  let pane = $state<HTMLElement>();
  let path = $state<HTMLElement>();
  /** The box that gets the focus back when its circuit closes. */
  let left: string | undefined;
  const drawnParts = (): SVGGElement[] => [
    ...(pane?.querySelectorAll<SVGGElement>('[data-part]') ?? []),
  ];

  function rectOf(x: number, y: number, width: number, height: number): SVGRectElement {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [k, v] of Object.entries({ x, y, width, height, rx: 0.5 }))
      rect.setAttribute(k, String(v));
    return rect;
  }

  $effect(() => {
    if (svg === undefined) return;
    const picture = pane!.querySelector('svg')!;
    picture.style.minWidth = `${picture.viewBox.baseVal.width * LEAST_STEP}px`;
    for (const g of drawnParts()) {
      const part = g.dataset.part!;
      const circuit = calls.get(part);
      if (circuit === undefined) continue;
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      g.setAttribute('aria-label', `open ${part}, circuit ${circuit}`);
      g.onclick = () => enter(part, circuit);
      g.onkeydown = (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        void enter(part, circuit);
      };
      const { x, y, width, height } = g.getBBox();
      const ring = rectOf(x, y, width, height);
      ring.dataset.ring = '';
      g.append(ring);
      if (part === left) g.focus();
    }
    left = undefined;
  });

  $effect(() => {
    if (svg === undefined) return;
    const [toAnswer, pointed] = [holding(open), holding(lit)];
    const marks = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    for (const g of drawnParts()) {
      const part = g.dataset.part!;
      g.toggleAttribute('data-is-untyped', toAnswer.has(part));
      if (!pointed.has(part)) continue;
      const { x, y, width, height } = g.getBBox();
      const mark = rectOf(x - 0.5, y - 0.5, width + 1, height + 1);
      mark.dataset.lit = part;
      marks.append(mark);
    }
    pane!.querySelector('svg')!.prepend(marks);
    return () => marks.remove();
  });

  async function enter(part: string, circuit: string): Promise<void> {
    netlist.enter(part, circuit);
    await tick();
    path?.querySelector<HTMLElement>('button:last-of-type')?.focus();
  }
  function leave(depth: number): void {
    left = netlist.opened[depth].part;
    netlist.leave(depth);
  }
  const levels = $derived([
    netlist.circuit || 'top level',
    ...netlist.opened.map((c) => `${c.part} ${c.circuit}`),
  ]);
  /** What the drawing leaves out or shows in another way. The other notes stand beside the questions. */
  const notes = $derived(
    plain.notes.filter(
      (n) => !netlist.read?.notes.some((o) => o.line === n.line && o.reason === n.reason),
    ),
  );
</script>

{#if calls.size || levels.length > 1}
  <p class="path" bind:this={path} data-drawing-path>
    {#each levels as level, i (i)}{#if i < levels.length - 1}<button
          type="button"
          class="btn quiet"
          onclick={() => leave(i)}>{level}</button
        ><span aria-hidden="true">›</span>{:else}<b>{level}</b>{/if}{/each}
    {#if calls.size}<span class="hint">click a box to see its circuit</span>{/if}
  </p>
{/if}
<div
  class="pane"
  role="group"
  aria-label="drawing of {levels.at(-1)}"
  aria-busy={svg === undefined}
  bind:this={pane}
  data-netlist-drawing
>
  {#if svg === undefined}<p class="wait">Drawing the circuit…</p>{:else}{@html svg}{/if}
</div>
{#if notes.length}
  <details data-drawing-notes>
    <summary>{notes.length} {notes.length === 1 ? 'note' : 'notes'} on the drawing</summary>
    <Remarks remarks={notes} />
  </details>
{/if}

<style>
  .path {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    margin: 0 0 var(--s-1);
  }
  .path .btn {
    height: auto;
    padding: 0;
    font: inherit;
  }
  .hint {
    color: var(--muted);
  }
  .pane {
    max-height: min(70vh, 48rem);
    overflow: auto;
    padding: var(--s-3);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
  }
  .pane :global(svg) {
    display: block;
    max-width: 100%;
    height: auto;
    margin: 0 auto;
    font-family: var(--sans);
  }
  .pane :global([data-is-untyped]) {
    color: var(--accent);
  }
  /* The small names are grey by their transparency, and that is too pale in blue. */
  .pane :global([data-is-untyped] text) {
    fill-opacity: 1;
  }
  .pane :global([data-lit]) {
    fill: var(--accent-tint);
    stroke: none;
  }
  .pane :global([role='button']) {
    cursor: pointer;
  }
  .pane :global([role='button'] path) {
    pointer-events: all;
  }
  .pane :global([role='button']:hover path) {
    fill: var(--tint);
  }
  /* An outline would be as wide as steps of the grid, so a box has a ring of its own. */
  .pane :global([role='button']:focus-visible) {
    outline: none;
  }
  .pane :global([data-ring]) {
    display: none;
  }
  .pane :global([role='button']:focus-visible [data-ring]) {
    display: inline;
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
  details {
    margin-top: var(--s-2);
  }
  summary {
    color: var(--muted);
    cursor: pointer;
  }
</style>
