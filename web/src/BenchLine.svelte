<script lang="ts">
  // A line under the header about the tables of the bench: what it says, its buttons, and what opens below it.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    children,
    acts,
    below,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    children: Snippet;
    acts?: Snippet;
    below?: Snippet;
  } = $props();
</script>

<div class="line" {...rest}>
  <div class="row">
    <div class="text">{@render children()}</div>
    {@render acts?.()}
  </div>
  {@render below?.()}
</div>

<style>
  .line {
    position: relative;
    padding: 0.3rem 0.75rem;
    background: var(--sunk);
    border-bottom: 1px solid var(--rule);
    font-size: 0.92em;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .text {
    min-width: 0;
  }
</style>
