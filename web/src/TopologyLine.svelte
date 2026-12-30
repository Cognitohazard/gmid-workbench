<script lang="ts">
  // The line under the tabs on the side of the topology: its verdict and where it holds, then the design that it
  // rests on or why no other values are known. After it stand the ranges that lack an end.
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import { NOT_YET } from './help';
  import OpenItems from './OpenItems.svelte';
  import type { TopologyHost } from './topologyHost.svelte';
  import { lookOf, wordOf } from './verdict';
  import type { VerdictWords } from './verdictWords.svelte';
  import { capital } from './words';

  let {
    calculation,
    verdict,
    topology,
    onGo,
    warnings,
  }: {
    calculation: Calculation;
    verdict: VerdictWords;
    topology: TopologyHost;
    /** Opens a field, on this side where it stands here too. */
    onGo: (to: string) => void;
    /** How many warnings there are, at the end of the line. */
    warnings: Snippet;
  } = $props();

  const { firstRun, waiting, isUnanswered } = $derived(calculation);
  const { open, endless, reasonHtml, place, isUpdating } = $derived(topology);
</script>

<p class="slead" class:old={isUpdating} class:swaiting={waiting} data-topology-line>
  {#if firstRun}<span class="sbusy">{NOT_YET}</span>
  {:else if waiting && topology.verdict === 'not-calculated'}{verdict.waitingText}
  {:else}
    <b class="vw {lookOf(topology.verdict).word}">{capital(wordOf(topology.verdict))}</b
    >{#if topology.verdict !== 'not-calculated' || !isUnanswered}{place}{#if open.stops}<OpenItems
          {...open.stops}
          {onGo}
        />{:else if topology.verdict !== 'calculating' && topology.verdict !== 'not-calculated'}<span
          >{@html ` · ${reasonHtml}`}</span
        >{/if}{/if}{#if endless.length}<OpenItems
        items={endless}
        kind="without an end"
        {onGo}
      />{/if}{#if !waiting}{@render warnings()}{/if}
  {/if}
</p>

<style>
  .slead {
    margin: var(--s-1) 0;
  }
</style>
