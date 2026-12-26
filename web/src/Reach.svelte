<!-- How far a value from outside the circuit can go with the sizes of the design. The button that finds the
     ranges stands at the first value that has none. -->
<script lang="ts">
  import type { Limit, LinedSheet, WorksOver as FoundRange } from '@gmid/mostab-core';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import type { LimitWords } from './LimitName.svelte';
  import type { RangeQueue } from './rangeQueue.svelte';
  import WorksOver from './WorksOver.svelte';
  import { worksOverRow } from './worksoverrow';

  let {
    param,
    word,
    reach,
    unreached,
    lines,
  }: {
    param: string;
    /** What the value is, such as "supply". */
    word: string;
    reach: {
      readonly ranges: RangeQueue<FoundRange>;
      /** A requirement that ends a range, in words. */
      readonly limitOf: (l: Limit) => LimitWords;
      /** Why no range can be calculated now. */
      readonly notReady: string;
    };
    /** The values whose range is not calculated yet, in the order of their rows. */
    unreached: readonly string[];
    lines: LinedSheet;
  } = $props();

  const ranges = $derived(reach.ranges);
  const range = $derived(ranges.range(param));
  const p = $derived(lines.params.find(({ name }) => name === param));
</script>

{#if range || param === unreached[0]}
  <span data-works-over={param} tabindex="-1">
    <span class="narrow">works over, with these sizes</span>
    {#if range && p}<WorksOver label={word} row={worksOverRow(range, p)} limitOf={reach.limitOf} />
    {:else}<button
        type="button"
        class="btn"
        title={CONTROL_HELP.findReach}
        data-find-reach
        use:disabledWhy={{ reason: ranges.ready ? null : reach.notReady, inline: true }}
        onclick={() => (ranges.finding ? ranges.stop() : ranges.find([...unreached]))}
        >{ranges.finding ? 'Stop' : 'Find how far each can go'}</button
      >{/if}
  </span>
{/if}

<style>
  [data-works-over] {
    text-align: center;
  }
  .narrow {
    display: none;
  }
  /* A narrow row stacks what stands beside it in a wide one, and each number has its label. */
  @container (width < 36rem) {
    [data-works-over] {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--s-1) var(--s-2);
    }
    .narrow {
      display: inline;
      color: var(--muted);
    }
  }
</style>
