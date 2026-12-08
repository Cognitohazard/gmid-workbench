<script lang="ts">
  // One chart in a panel. The ChartAdapter lives outside Svelte (chartHost owns its lifecycle);
  // this component exists so a panel can hold as many charts as its series need — one per four.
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
    host = $bindable(),
  }: {
    data: ChartData | null | undefined;
    active: boolean;
    styleVersion: number;
    onCursor?: (info: CursorInfo | null) => void;
    onAxisToggle?: (axis: 'x' | 'y') => void;
    onScale?: (eff: { x: boolean; y: boolean }) => void;
    onEndLabels?: (shown: boolean) => void;
    host?: HTMLDivElement;
  } = $props();

  chartHost({
    el: () => host,
    data: () => data,
    active: () => active,
    styleVersion: () => styleVersion,
    onCursor: (info) => onCursor?.(info),
    onAxisToggle: (axis) => onAxisToggle?.(axis),
    onScale: (eff) => onScale?.(eff),
    onEndLabels: (shown) => onEndLabels?.(shown),
  });
</script>

<div class="pchart" bind:this={host}></div>

<style>
  .pchart {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    height: 100%;
  }
</style>
