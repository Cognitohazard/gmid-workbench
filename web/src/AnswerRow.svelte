<script lang="ts">
  // One question about a netlist with its answers beside it, of which one can be picked.
  import type { Snippet } from 'svelte';

  let {
    question,
    options,
    value,
    note,
    onPick,
    ...rest
  }: {
    question: Snippet;
    options: readonly { readonly value: string; readonly label: string }[];
    /** The answer that is picked. */
    value: string | undefined;
    /** Where the answer comes from, if the designer did not pick it. */
    note?: string;
    onPick: (value: string) => void;
    [attribute: `data-${string}`]: string | undefined;
  } = $props();

  const id = $props.id();
</script>

<div class="q" {...rest}>
  <span {id}>{@render question()}</span>
  <span class="seg" role="group" aria-labelledby={id}>
    {#each options as o (o.value)}<button
        type="button"
        aria-pressed={value === o.value}
        onclick={() => onPick(o.value)}
        data-answer={o.value}>{o.label}</button
      >{/each}
  </span>
  {#if note}<span class="note">{note}</span>{/if}
</div>

<style>
  .q {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  .note {
    color: var(--muted);
  }
</style>
