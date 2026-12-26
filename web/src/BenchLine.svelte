<script lang="ts">
  // A line under the header about the tables of the bench: what it says, its buttons, and what opens below it.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    children,
    acts,
    below,
    isWide = false,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    children: Snippet;
    acts?: Snippet;
    below?: Snippet;
    /** The buttons stand at the end of the line, so they stay in place while the text changes. */
    isWide?: boolean;
  } = $props();
</script>

<div class="line" {...rest}>
  <div class="row">
    <div class="text" class:isWide>{@render children()}</div>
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
  .isWide {
    flex: 1;
  }
  .line :global {
    /* A part of the text that opens a list below the line. */
    .opener {
      border: 0;
      padding: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-decoration: underline;
      cursor: pointer;
    }
    ul {
      margin: 4px 0;
      padding-left: 18px;
    }
  }
</style>
