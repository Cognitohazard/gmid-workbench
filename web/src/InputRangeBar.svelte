<script lang="ts">
  // The input range on a bar from ground to the supply. Clear is where every transistor stays in
  // saturation, grey is where one leaves it, and hatched is what was not calculated. A bracket is an
  // end of the range, with the name of the transistor that sets it. The line is the range that the
  // sheet asks for, and the diamond is the typed input voltage.
  import BarTrack from './BarTrack.svelte';
  import type { RangeBar } from './inputrangerow';
  let {
    bar,
    outdated,
    canOpen,
    onopen,
  }: {
    bar: RangeBar;
    /** The bar is of the sheet before its last change, so it shows in grey. */
    outdated: boolean;
    /** Whether the panel has a card for a transistor, which its name then opens. */
    canOpen: (device: string) => boolean;
    onopen: (e: MouseEvent, device: string) => void;
  } = $props();

  let width = $state(0);
  /** A name stands outside its bracket and every mark near it, and a word just inside the place where
   *  the range ends without a bracket. One without the room goes on a line above the bar. */
  const labels = $derived.by(() => {
    const px = (percent: number): number => (percent / 100) * width;
    const marks = [...bar.brackets.map((b) => b.x), ...(bar.asked ?? []), bar.typed];
    return bar.labels.map((l) => {
      const [side, other] = l.side === 'left' ? ['left', 'right'] : ['right', 'left'];
      // In px from the side of the label: the first mark, and the place that it names.
      const [free, place] = [marks, [l.x]].map((xs) =>
        px(side === 'left' ? Math.min(...xs) : 100 - Math.max(...xs)),
      );
      // About the width of a letter in the row size.
      const w = l.text.length * 7 + 8;
      const above = l.device ? w > free || place - free > 16 : place + w > free;
      const from = above ? place : free;
      const style = !l.device
        ? `${side}: ${place}px`
        : from < w
          ? `${side}: 0`
          : `${other}: ${width - from}px`;
      return { ...l, above, style };
    });
  });
</script>

<div class="ibar" class:outdated class:names={labels.some((l) => l.above)} data-input-range-bar>
  <BarTrack
    bind:width
    spoken={bar.spoken}
    spans={bar.spans}
    brackets={bar.brackets}
    here={bar.typed}
    typed
  >
    {#if bar.asked}
      <span
        class="asked"
        data-asked-range
        style:left="{bar.asked[0]}%"
        style:width="{bar.asked[1] - bar.asked[0]}%"
      ></span>
    {/if}
  </BarTrack>
  {#each labels as l (l.side)}
    {@const { device } = l}
    {@const place = {
      class: l.above ? 'lab above' : 'lab',
      style: l.style,
      title: l.title,
      'data-range-limit': l.text,
    }}
    {#if device && canOpen(device)}
      <button type="button" {...place} onclick={(e) => onopen(e, device)}>{l.text}</button>
    {:else}
      <span {...place}>{l.text}</span>
    {/if}
  {/each}
</div>

<style>
  .ibar {
    --bar: 100%;
    --removed: var(--tint);
    --bracket: var(--ink);
    position: relative;
    margin: 0 var(--s-2) var(--s-0) 0;
  }
  .ibar.outdated {
    --ink: var(--muted);
    --accent: var(--muted);
  }
  .ibar.names {
    padding-top: 1rem;
  }
  .asked {
    position: absolute;
    box-sizing: border-box;
    top: calc(50% - 0.25rem);
    height: 0.5rem;
    border: 1.5px solid var(--ink);
    border-width: 0 1.5px;
  }
  .asked::before {
    content: '';
    position: absolute;
    inset: calc(50% - 1px) 0 auto;
    height: 2px;
    background: var(--ink);
  }
  .lab {
    position: absolute;
    bottom: 0;
    padding: 0 0.375rem;
    border: 0;
    background: none;
    font: var(--t-row);
    line-height: 1rem;
    white-space: nowrap;
    color: var(--muted);
  }
  button.lab {
    color: var(--accent);
    cursor: pointer;
  }
  button.lab:hover {
    text-decoration: underline;
  }
  .lab.above {
    top: 0;
    bottom: auto;
  }
</style>
