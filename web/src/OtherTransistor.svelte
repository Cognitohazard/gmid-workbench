<!-- Another transistor that would do in the place of the one that is used. Its cells stand in the columns of the row over
     it, which FileDesign.svelte lays out. -->
<script lang="ts">
  import AlsoFits from './AlsoFits.svelte';
  import { saidValue, type AlsoFits as AlsoFitsList } from './alsofits';
  import { GM_ID } from './dashboard';
  import { qLabel } from './labels';
  import type { OtherFit } from './otherfits';

  let {
    other,
    list,
    isUnderGmId,
    shown,
    onTake,
  }: {
    other: OtherFit;
    /** The list that compares it with each other one. Only the first row under a transistor has it. */
    list?: AlsoFitsList;
    /** Whether the row over it has the gm/ID in the same column. */
    isUnderGmId: boolean;
    /** The quantities with a column. */
    shown: readonly string[];
    onTake: () => void;
  } = $props();

  const textOf = (q: string): string => saidValue(q, other.valueOf(q) ?? NaN);
</script>

<span class="who"
  >{#if list}<AlsoFits fits={list} />{/if}</span
>
<span class="take"
  >{#if other.limit}<button type="button" onclick={onTake}>use this one</button>{/if}</span
>
<span class="setby"
  ><span class="name" class:unseen={isUnderGmId}>{@html qLabel(GM_ID)}</span>
  <span class="number">{textOf(GM_ID)}</span></span
>
{#each shown as q (q)}<span class="value {q}"
    ><span class="narrow">{@html qLabel(q)}</span>
    <span class="number">{textOf(q)}</span></span
  >{/each}

<style>
  span {
    color: var(--muted);
  }
  :global(.fingered) .take {
    grid-column: span 2;
  }
  .setby {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  button {
    padding: 0 var(--s-1);
    font: inherit;
    color: var(--ink);
    white-space: nowrap;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 3px;
    cursor: pointer;
  }
  .value {
    text-align: right;
  }
  .narrow {
    display: none;
  }
  /* The number stands under that of the field, so its name is not needed. It keeps the place of the button with the
     name, whose edge, padding and arrow take 22 px, and of the edge and the padding of the field. */
  .unseen {
    margin-right: 29px;
    visibility: hidden;
  }
  @container (width < 36rem) {
    :global(.fingered) .setby {
      grid-column: 2 / -1;
    }
    .narrow {
      display: inline;
    }
    .value {
      order: 1;
      text-align: left;
    }
    .W {
      grid-column: 2;
    }
    .vgs,
    .vds {
      display: none;
    }
  }
</style>
