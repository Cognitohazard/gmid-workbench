<script module lang="ts">
  /** What moves the point of a transistor along its curve. */
  export interface PointMove {
    /** The transistor, as its handle names it. */
    readonly name: string;
    /** The gm/ID of the point, and the least and the greatest one that it can have. */
    readonly value: number;
    readonly from: number;
    readonly to: number;
    /** Puts the point at another gm/ID, while the move goes on. */
    try(v: number): void;
    /** Ends the move at the point as it is, or puts the point back. */
    take(): void;
    leave(): void;
  }
</script>

<script lang="ts">
  // One chart in a panel. The ChartAdapter lives outside Svelte (chartHost owns its lifecycle);
  // this component exists so a panel can hold as many charts as its series need — one per four.
  // The handle on the point of a transistor is an element over the canvas, so the keyboard and a finger
  // reach it too.
  import { chartHost } from './chartHost.svelte';
  import type { ChartData, CursorInfo } from './chart';

  let {
    data,
    active,
    styleVersion,
    onCursor,
    onAxisToggle,
    onScale,
    onEndLabels,
    onLine,
    takesLine = false,
    move,
    gmIdAt,
    host = $bindable(),
  }: {
    data: ChartData | null | undefined;
    active: boolean;
    styleVersion: number;
    onCursor?: (info: CursorInfo | null) => void;
    onAxisToggle?: (axis: 'x' | 'y') => void;
    onScale?: (eff: { x: boolean; y: boolean }) => void;
    onEndLabels?: (shown: boolean) => void;
    /** Takes a click on a curve. */
    onLine?: (line: number) => void;
    /** Whether a click where the pointer is now does something. */
    takesLine?: boolean;
    /** What moves the point of the chart, where the designer can move it. */
    move?: PointMove;
    /** The gm/ID of the transistor's curve at a place along x. */
    gmIdAt?: (x: number) => number | undefined;
    host?: HTMLDivElement;
  } = $props();

  let place = $state.raw<{ x: number; y: number }>();
  let isDragged = $state(false);

  const chart = chartHost({
    el: () => host,
    data: () => data,
    active: () => active,
    styleVersion: () => styleVersion,
    onCursor: (info) => onCursor?.(info),
    onAxisToggle: (axis) => onAxisToggle?.(axis),
    onScale: (eff) => onScale?.(eff),
    onEndLabels: (shown) => onEndLabels?.(shown),
    onPoint: (at) => (place = at),
    onLine: (line) => onLine?.(line),
  });

  function onDrag(e: PointerEvent): void {
    const x = isDragged ? chart.adapter()?.xAt(e.clientX) : undefined;
    const v = x === undefined ? undefined : gmIdAt?.(x);
    if (v !== undefined) move?.try(v);
  }
  function onKey(e: KeyboardEvent): void {
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (e.key === 'Escape') {
      isDragged = false;
      move?.leave();
    } else if (way && move) move.try(move.value + way * (e.shiftKey ? 1 : 0.1));
    else return;
    e.preventDefault();
  }
  function end(): void {
    isDragged = false;
    move?.take();
  }
</script>

<div class="wrap">
  <div class="pchart" class:takes={takesLine} bind:this={host}></div>
  {#if move && place}
    <div
      class="handle"
      class:dragged={isDragged}
      role="slider"
      tabindex="0"
      aria-label="gm/ID of {move.name}"
      aria-valuemin={move.from}
      aria-valuemax={move.to}
      aria-valuenow={move.value}
      title="Drag to change gm/ID"
      style:left="{place.x}px"
      style:top="{place.y}px"
      data-move
      onpointerdown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        isDragged = true;
      }}
      onpointermove={onDrag}
      onpointerup={end}
      onpointercancel={() => {
        isDragged = false;
        move.leave();
      }}
      onkeydown={onKey}
      onkeyup={(e) => {
        if (e.key.startsWith('Arrow')) end();
      }}
      onblur={end}
    ></div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    height: 100%;
  }
  .pchart {
    height: 100%;
  }
  .takes :global(.u-over) {
    cursor: pointer;
  }
  .handle {
    position: absolute;
    width: 1.75rem;
    height: 1.75rem;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    cursor: grab;
    touch-action: none;
  }
  .handle.dragged {
    cursor: grabbing;
  }
  .handle:focus-visible {
    outline: 2px solid var(--focus);
  }
</style>
