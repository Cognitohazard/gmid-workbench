<script lang="ts">
  // The feasible range of a choice, on a bar over the range where it was looked for. Clear is
  // feasible, grey is not, and hatched was not calculated. For a length that is also the piece from the
  // last one that passes to the next one of the table. A bracket is a limit, and an end without one is an
  // end of the bar. Two limits that cross face away from each other, with a gap between them. Where a
  // value outside the range misses by about the error of the table, the bar has an amber mark: a fade that
  // is as wide as the miss is unclear, and at a length a spot, because only the lengths of the table were
  // calculated.
  import type { FeasibleRange, SearchedRange } from '@gmid/mostab-core';
  import BarTrack from './BarTrack.svelte';
  import { END_WORDS, strengthOf, withOpen, type BarSpan } from './choicerange';
  import { plotAxis } from './mapshape';
  let {
    spoken,
    value,
    typed,
    isNear,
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
    /** Whether the design with that value is borderline. */
    isNear: boolean;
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
  const conflict = $derived(range?.none?.why === 'conflict' ? range.none : undefined);
  const gap = $derived(
    conflict && ([at(conflict.far.to ?? NaN), at(conflict.near.from ?? NaN)] as const),
  );
  const ofRange = $derived.by((): BarSpan[] => {
    if (!searched || !range) return [{ kind: 'open', from: 0, to: 100 }];
    // A chart can go on past the values that were searched.
    const [start, stop] = [at(searched.lo), at(searched.hi)];
    const outside: BarSpan[] = [
      { kind: 'open', from: 0, to: start },
      { kind: 'open', from: stop, to: 100 },
    ];
    const drawn = (spans: BarSpan[]): BarSpan[] =>
      [...outside, ...spans].filter((s) => s.to > s.from);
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
  /** The marks outside the range. For a length, each of them has one value. */
  const near = $derived(
    (range?.near ?? []).map((s) => s.map((v) => ({ x: at(v.at), strength: strengthOf(v.share) }))),
  );
  /** No value was calculated between a length with a mark and the lengths beside it. */
  const spans = $derived.by(() => {
    const lengths = searched?.lengths;
    if (!lengths || !near.length) return ofRange;
    const beside = (range?.near ?? []).flat().map(({ at: v }) => {
      const k = lengths.indexOf(v);
      return [at(lengths[k - 1] ?? v), at(lengths[k + 1] ?? v)] as const;
    });
    return withOpen(ofRange, beside);
  });
  const mix = (strength: number): string =>
    `color-mix(in srgb, var(--near) ${(100 * strength).toFixed(0)}%, transparent)`;
  const fades = $derived(
    searched?.lengths
      ? []
      : near.flatMap((marks) => {
          const [from, to] = [marks[0].x, marks[marks.length - 1].x];
          if (to === from) return [];
          const part = (x: number): string => `${((100 * (x - from)) / (to - from)).toFixed(1)}%`;
          const colours = marks.map(({ x, strength }) => `${mix(strength)} ${part(x)}`).join(', ');
          return [{ from, to, colours }];
        }),
  );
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
  <BarTrack {spoken} {spans} {brackets} here={searched && at(value)} {typed} {isNear}>
    {#each fades as f, k (k)}
      <span
        class="fade"
        data-near-fade
        style:left="{f.from}%"
        style:width="{f.to - f.from}%"
        style:background="linear-gradient(to right, {f.colours})"
      ></span>
    {/each}
    {#if searched?.lengths}
      {#each near.flat() as { x, strength } (x)}
        <span class="spot" data-near-spot style:left="{x}%" style:opacity={strength}></span>
      {/each}
    {/if}
  </BarTrack>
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
  .fade,
  .spot {
    position: absolute;
    top: 50%;
    height: 0.375rem;
    transform: translateY(-50%);
  }
  .spot {
    width: 1rem;
    height: 1rem;
    transform: translate(-50%, -50%);
    background: radial-gradient(closest-side, var(--near) 22%, transparent);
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
