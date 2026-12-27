<script lang="ts">
  // The feasible range of a choice, on a bar over the range where it was looked for. Clear is
  // feasible, grey is not, and hatched was not calculated. For a length that is also the piece from the
  // last one that passes to the next one of the table. A bracket is a limit, and an end without one is an
  // end of the bar. Two limits that cross face away from each other, with a gap between them.
  import type { FeasibleRange, SearchedRange } from '@gmid/mostab-core';
  import BarTrack from './BarTrack.svelte';
  import { END_WORDS } from './choicerange';
  import { plotAxis } from './mapshape';
  let {
    spoken,
    value,
    typed,
    searched,
    range,
    along,
    ask,
    onAsk,
  }: {
    /** The bar in words, for a reader who does not see it. */
    spoken: string;
    /** The present value. */
    value: number;
    /** Whether the designer typed it, and not a search. */
    typed: boolean;
    /** The range that the bar covers, where it is known. */
    searched: SearchedRange | undefined;
    /** Undefined while it is not calculated. */
    range: FeasibleRange | undefined;
    /** The place of a value in percent, where the bar follows the axis of a chart. Else the bar covers
     *  `searched`, on its own scale. */
    along?: (v: number) => number;
    /** What a click on the bar does while the range is not calculated. Undefined where it does nothing. */
    ask: string | undefined;
    onAsk: () => void;
  } = $props();

  const place = $derived(along ?? (searched && plotAxis(searched, 100).at));
  /** A value as a place on the bar, in percent. */
  const at = (v: number): number => (place ? Math.min(Math.max(place(v), 0), 100) : 50);
  type Span = { kind: 'removed' | 'allowed' | 'open' | 'gap'; from: number; to: number };
  const conflict = $derived(range?.none?.why === 'conflict' ? range.none : undefined);
  const gap = $derived(
    conflict && ([at(conflict.far.to ?? NaN), at(conflict.near.from ?? NaN)] as const),
  );
  const spans = $derived.by((): Span[] => {
    if (!searched || !range) return [{ kind: 'open', from: 0, to: 100 }];
    // A chart can go on past the values that were searched.
    const [start, stop] = [at(searched.lo), at(searched.hi)];
    const outside: Span[] = [
      { kind: 'open', from: 0, to: start },
      { kind: 'open', from: stop, to: 100 },
    ];
    const drawn = (spans: Span[]): Span[] => [...outside, ...spans].filter((s) => s.to > s.from);
    if (gap)
      return drawn([
        { kind: 'removed', from: start, to: gap[0] },
        { kind: 'gap', from: gap[0], to: gap[1] },
        { kind: 'removed', from: gap[1], to: stop },
      ]);
    if (!range.ends) return drawn([{ kind: 'removed', from: start, to: stop }]);
    const [lo, hi] = range.ends;
    // Beyond an end, the limit was asked up to the value where it passes again, and no further.
    const beyond = ({ again, fails }: typeof lo, end: number): number =>
      again === undefined ? end : at(fails ?? again);
    const [low, high] = [beyond(lo, start), beyond(hi, stop)];
    /** The first value beyond an end that is known to fail: one step for a choice of any value. */
    const failed = (e: typeof lo): number => at((searched.lengths && e.fails) ?? e.at);
    return drawn([
      { kind: 'open', from: start, to: low },
      { kind: 'removed', from: low, to: failed(lo) },
      { kind: 'open', from: failed(lo), to: at(lo.at) },
      { kind: 'allowed', from: at(lo.at), to: at(hi.at) },
      { kind: 'open', from: at(hi.at), to: failed(hi) },
      { kind: 'removed', from: failed(hi), to: high },
      { kind: 'open', from: high, to: stop },
    ]);
  });
  const brackets = $derived.by(() => {
    if (gap)
      return [
        { x: gap[0], opens: 'left' as const },
        { x: gap[1], opens: 'right' as const },
      ];
    const [lo, hi] = range?.ends ?? [];
    return [
      ...(lo?.by ? [{ x: at(lo.at), opens: 'right' as const }] : []),
      ...(hi?.by ? [{ x: at(hi.at), opens: 'left' as const }] : []),
    ];
  });
  /** What stands at each end of the bar where no requirement ends the range before it. */
  const free = $derived([0, 1].map((k) => searched && range?.ends && !range.ends[k].by));
</script>

<div class="fbar" data-feasible-bar={range ? '' : 'open'}>
  <BarTrack {spoken} {spans} {brackets} here={searched && at(value)} {typed} />
  {#if ask !== undefined}
    <button type="button" class="over" aria-label={ask} title={ask} onclick={onAsk}></button>
  {:else}
    {#each free as f, k (k)}
      {#if f && searched}<span class="end" class:hi={k === 1} title={END_WORDS[searched.ends[k]]}
        ></span>{/if}
    {/each}
  {/if}
</div>

<style>
  .fbar {
    --removed: var(--tint);
    --bracket: var(--ink);
    position: relative;
    /* Half the diamond, so it is whole at both ends. */
    padding: 0 0.5rem;
  }
  .over {
    position: absolute;
    inset: -0.25rem 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .end {
    position: absolute;
    inset: 0 auto 0 0;
    width: 1.25rem;
  }
  .end.hi {
    inset: 0 0 0 auto;
  }
</style>
