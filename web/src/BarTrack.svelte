<script lang="ts">
  // The marks that the bars of a range share: the feasible range of a choice (FeasibleBar) and how far
  // a value from outside can go (WorksOver). A span is a part of the bar, a bracket is a limit whose
  // open side is allowed, and the diamond is a value: filled where the app found it, open where the
  // designer typed it. Each place is in percent, so each bar keeps its own scale.
  //
  // The bar around it can set --bar, the height of a span, --removed, its colour where nothing is
  // allowed, and --bracket, the colour of a limit.
  import type { Snippet } from 'svelte';
  import type { BarSpan } from './choicerange';
  let {
    spoken,
    spans,
    brackets,
    here,
    typed = false,
    isNear = false,
    width = $bindable(0),
    children,
  }: {
    /** The bar in words, for a reader who does not see it. */
    spoken: string;
    spans: readonly BarSpan[];
    brackets: readonly { x: number; opens: 'left' | 'right' }[];
    here?: number;
    typed?: boolean;
    /** Whether the design with that value is borderline. */
    isNear?: boolean;
    width?: number;
    /** Marks of one bar only, under the brackets. */
    children?: Snippet;
  } = $props();
</script>

<div class="track" bind:clientWidth={width} role="img" aria-label={spoken}>
  {#each spans as s, k (k)}
    <span
      class="span {s.kind}"
      data-span={s.kind}
      style:left="{s.from}%"
      style:width="{s.to - s.from}%"
    ></span>
  {/each}
  {@render children?.()}
  {#each brackets as b, k (k)}
    <span class="br {b.opens}" style:left="{b.x}%"></span>
  {/each}
  {#if here !== undefined}
    <span
      class="here"
      class:typed
      class:near={isNear}
      data-found-mark={typed ? undefined : ''}
      style:left="{here}%"
    ></span>
  {/if}
</div>

<style>
  .track {
    position: relative;
    height: 1rem;
  }
  .track > span {
    position: absolute;
    box-sizing: border-box;
  }
  .span {
    top: calc(50% - var(--bar, 0.375rem) / 2);
    height: var(--bar, 0.375rem);
  }
  .removed {
    background: var(--removed, var(--field-edge));
  }
  .allowed {
    background: var(--field);
    border: 1px solid var(--field-edge);
  }
  /* Hatched: no value exists here, because this part was not tried or not calculated. */
  .open {
    border: 1px solid var(--field-edge);
    background: repeating-linear-gradient(135deg, var(--field) 0 2px, var(--field-edge) 2px 3px);
  }
  .gap {
    border: 1px dashed var(--ink);
    border-width: 1px 0;
  }
  .br {
    top: 0;
    height: 100%;
    width: 0.3125rem;
    border: 2px solid var(--bracket, var(--muted));
  }
  .br.left {
    border-left: 0;
    transform: translateX(-100%);
  }
  .br.right {
    border-right: 0;
  }
  .here {
    top: 50%;
    width: 0.625rem;
    height: 0.625rem;
    background: var(--ink);
    outline: 1px solid var(--bg);
    transform: translate(-50%, -50%) rotate(45deg);
  }
  .here.typed {
    background: var(--bg);
    border: 1.5px solid var(--ink);
    outline: 0;
  }
  .here.near {
    background: var(--near);
  }
  .here.typed.near {
    background: var(--bg);
    border-color: var(--near);
  }
</style>
