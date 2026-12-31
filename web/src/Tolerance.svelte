<script lang="ts">
  // The ± of a requirement with =. The pointer, the focus or a tap on it opens which results pass (Listed.svelte).
  import type { Snippet } from 'svelte';
  import { htmlPlain } from './labels';
  import Listed from './Listed.svelte';
  import type { SumList } from './sumlist';

  let {
    list,
    text = '±',
    children,
  }: {
    /** What it opens. Absent for a limit of 0, which has no tolerance. */
    list: SumList | undefined;
    text?: string;
    /** The field for the tolerance. */
    children?: Snippet;
  } = $props();

  let root = $state<HTMLElement>();
  const name = $derived(list && `${list.nameHtml} ${htmlPlain(list.wordsHtml ?? '')}`);
  /** A mistake in the field states no tolerance. */
  const listNow = () => (root?.querySelector('[aria-invalid]') ? undefined : list);
</script>

<span class="tolerance" bind:this={root}
  >{#if list}<Listed listOf={listNow} labelOf={() => name!} isOnPointing
      ><button
        type="button"
        class="opens"
        data-list-of="tolerance"
        aria-label="{name}, {list.totalHtml}"
        aria-expanded="false">{text}</button
      ></Listed
    >{:else}<span class="sign">{text}</span>{/if}{@render children?.()}</span
>

<style>
  .tolerance {
    display: inline-flex;
    align-items: center;
    --field-width: 3.5rem;
  }
  /* As large as a finger needs. */
  .opens,
  .sign {
    min-width: 1.5rem;
    height: var(--h-field);
    line-height: var(--h-field);
    text-align: center;
    color: var(--ink);
  }
  .tolerance:has(:global([aria-invalid])) .opens {
    text-decoration: none;
    cursor: default;
  }
</style>
