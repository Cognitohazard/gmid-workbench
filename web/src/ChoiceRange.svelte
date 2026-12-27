<script lang="ts" module>
  /** What a bar takes from the chart that it stands under. */
  export interface UnderChart {
    /** Where the plot starts and ends across, in CSS px. */
    readonly from: number;
    readonly to: number;
    /** The place of a value along the plot, in percent. */
    readonly along: (v: number) => number;
    /** What the words under the bar start with. */
    readonly lead: string;
  }
</script>

<script lang="ts">
  // The feasible range of one choice, as the Sensitivity tab of the sheet has it: the bar, and under it the
  // range between the names of its two limits. Under a chart the bar follows the axis of the chart, and the
  // words stand in one line that starts with what they are about.
  import { addressOf, feasibleText, paramLabelOf, type LinedSheet } from '@gmid/mostab-core';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { spokenRange } from './choicerange';
  import FeasibleBar from './FeasibleBar.svelte';
  import RangeLimit, { type LimitOpeners } from './RangeLimit.svelte';

  let {
    choices,
    doc,
    name,
    value,
    typed,
    limitOf,
    endOf,
    under,
  }: {
    choices: ChoiceHost;
    doc: LinedSheet;
    /** The choice, by its name in the lines. */
    name: string;
    /** The present value. */
    value: number;
    /** Whether the designer typed it, and not a search. */
    typed: boolean;
    under?: UnderChart;
  } & LimitOpeners = $props();

  const label = $derived(paramLabelOf(doc, name));
  const range = $derived(choices.range(name));
  const hasNone = $derived(choices.searched?.has(name) === false);
  const text = $derived.by((): string => {
    const p = doc.params.find((q) => q.name === name);
    return range && p ? feasibleText(range, p) : hasNone ? 'no range given' : '';
  });
</script>

<div
  class="reach"
  class:under
  data-reach={addressOf(name)}
  style:--from="{under?.from ?? 0}px"
  style:--width={under ? `${under.to - under.from}px` : '100%'}
>
  <FeasibleBar
    spoken={spokenRange(label, text, range, (l) => limitOf(l).name)}
    {value}
    {typed}
    searched={choices.searched?.get(name)}
    {range}
    along={under?.along}
    ask={choices.ready && !range && !hasNone && !choices.isAsked(name)
      ? `find the range of ${label}`
      : undefined}
    onAsk={() => choices.find([name])}
  />
  <div class="ends">
    {#if under}<b>{under.lead}</b>{/if}
    <span><RangeLimit {choices} {name} side="low" {limitOf} {endOf} /></span>
    <span class="between" data-range={addressOf(name)}
      >{#if choices.isAsked(name)}finding…
        <button type="button" class="stop" onclick={choices.stop}>stop</button
        >{:else}{text}{/if}</span
    >
    <span><RangeLimit {choices} {name} side="high" {limitOf} {endOf} /></span>
  </div>
</div>

<style>
  /* A mark at an end of the bar is half outside. */
  .reach > :global(.fbar) {
    width: calc(var(--width) + 1rem);
    margin: 0 0 0 calc(var(--from) - 0.5rem);
  }
  .ends {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    column-gap: var(--s-1);
    min-height: 1rem;
  }
  .ends > :last-child {
    text-align: right;
  }
  .under .ends {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--s-4);
    margin-left: var(--from);
  }
  .under .between {
    font: var(--t-value);
  }
  .under .ends > :empty {
    display: none;
  }
  @media (max-width: 600px) {
    .under .ends {
      margin-left: 0;
    }
  }
  .stop {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
</style>
