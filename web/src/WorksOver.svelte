<script lang="ts">
  // How far a value from outside the circuit can go with the present sizes: the two ends, the bar between
  // them, and the requirement that fails beyond each. The thick line is the range that the design must
  // work over, red where it goes beyond an end.
  import type { Limit } from '@gmid/mostab-core';
  import BarTrack from './BarTrack.svelte';
  import LimitName, { type LimitWords } from './LimitName.svelte';
  import type { WorksOverRow } from './worksoverrow';

  let {
    label,
    row,
    limitOf,
  }: {
    /** The value in words, for a reader who does not see the bar. */
    label: string;
    row: WorksOverRow;
    limitOf: (l: Limit) => LimitWords;
  } = $props();

  const SIDES = ['low', 'high'] as const;
  const spoken = $derived.by(() => {
    const words = (
      { text, by, isShort }: NonNullable<WorksOverRow['ends']>[number],
      way: string,
    ) => [`${way} ${text}`, ...(by ? [limitOf(by).name] : []), ...(isShort ? ['not enough'] : [])];
    if (!row.ends) return [label, row.text, ...row.fails.map((l) => limitOf(l).name)].join(', ');
    const [low, high] = row.ends;
    return [label, 'works', ...words(low, 'from'), ...words(high, 'up to')]
      .join(', ')
      .replace(/\u00a0/g, ' ');
  });
</script>

<div class="works" class:wide={row.bar}>
  {#if row.ends}
    <div class="line ends">
      {#each row.ends as end, k (k)}
        <span class:open={!end.by} title={end.title} data-end={SIDES[k]}
          >{#if end.isShort}<span class="short" role="img" aria-label="less than asked">✗</span
            >&nbsp;{/if}{end.text}</span
        >
      {/each}
    </div>
  {:else}<p class="none" class:quiet={!row.bar} data-none>{row.text}</p>{/if}
  {#if row.bar}
    {@const { spans, brackets, here, asked } = row.bar}
    <div class="track">
      <BarTrack {spoken} {spans} {brackets} {here} typed>
        {#each asked as { from, to, isOutside } (from)}
          <span
            class="asked"
            class:outside={isOutside}
            data-asked={isOutside ? 'outside' : 'inside'}
            style:left="{from}%"
            style:width="{to - from}%"
          ></span>
        {/each}
      </BarTrack>
    </div>
    <div class="line by">
      {#each SIDES as side, k (side)}
        {@const by = row.ends ? row.ends[k].by : row.fails[k]}
        <span
          >{#if by}<LimitName words={limitOf(by)} {side} />{/if}</span
        >
      {/each}
    </div>
  {:else if row.fails.length}
    <p class="fails" title="These requirements fail at every value that was tried.">
      {#each row.fails.map(limitOf) as words, k (k)}{k ? ', ' : ''}{#if words.reason}<LimitName
            {words}
            side="high"
          />{:else}{words.name}{/if}{/each}
    </p>
  {/if}
</div>

<style>
  .works {
    --removed: var(--tint);
    --bracket: var(--ink);
    min-width: 0;
  }
  /* Half the diamond, so it is whole at both ends. */
  .track {
    padding: 0 0.5rem;
  }
  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--s-2);
  }
  .ends {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .ends .open,
  .quiet,
  .fails {
    color: var(--muted);
  }
  .short {
    color: var(--fail);
  }
  .by,
  .fails {
    position: relative;
    font: var(--t-note);
  }
  /* What a name opens stands below the whole line. A reason is wider than the column, so it opens to the
     left and stays in the panel. */
  .works :global(.lim) {
    position: static;
  }
  .works :global(.lim .reason) {
    left: auto;
    right: 0;
  }
  .by > :last-child {
    text-align: right;
  }
  /* The line leaves the edges of the bar visible. */
  .asked {
    position: absolute;
    top: calc(50% - 0.09375rem);
    height: 0.1875rem;
    background: var(--ink);
  }
  .outside {
    background: var(--fail);
  }
  .none,
  .fails {
    margin: 0;
    text-align: center;
  }
  .none {
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  /* Under the name of the column, the bar takes the whole width. */
  @container (width < 36rem) {
    .wide {
      flex-basis: 100%;
    }
    .works:not(.wide) > p {
      text-align: right;
    }
  }
</style>
