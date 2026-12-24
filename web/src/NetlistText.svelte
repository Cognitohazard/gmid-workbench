<script lang="ts">
  // The text of a netlist. What the reader does not use is grey, and the lines of some parts can light up.
  import type { Snippet } from 'svelte';

  let {
    heading,
    text,
    unused,
    lit = [],
  }: {
    /** What stands above the text. It is told whether some of the text is grey. */
    heading: Snippet<[boolean]>;
    text: string;
    /** The first line of each statement that describes no circuit, from 1. */
    unused: readonly number[];
    /** The first line of each part that lights up. */
    lit?: readonly number[];
  } = $props();

  /** The parameters that a layout or an extraction adds to a transistor. No size depends on them. */
  const LAYOUT =
    /(\s(?:ad|as|pd|ps|nrd|nrs|sa|sb|sd|sca|scb|scc)\s*=\s*(?:'[^']*'|"[^"]*"|\{[^}]*\}|\S+))/i;

  const lines = $derived.by(() => {
    const grey = new Set(unused);
    let first = 0;
    return text
      .trimEnd()
      .split(/\r\n|\r|\n/)
      .map((line, i) => {
        const isComment = /^\s*(\*|$)/.test(line);
        // A line that starts with a plus sign goes on with the statement before it.
        if (!isComment && !/^\s*\+/.test(line)) first = i + 1;
        const isGrey = isComment || grey.has(first);
        // Every second piece is a parameter of the layout.
        const pieces = isGrey ? [line] : line.split(LAYOUT);
        return { first: isComment ? 0 : first, isGrey, pieces };
      });
  });
  const hasGrey = $derived(
    lines.some(({ isGrey, pieces }) => pieces.length > 1 || (isGrey && pieces[0].trim() !== '')),
  );
</script>

{@render heading(hasGrey)}
<div class="netlist" data-netlist-text>
  {#each lines as { first, isGrey, pieces }, i (i)}<div
      class:grey={isGrey}
      class:lit={lit.includes(first)}
    >
      {#each pieces as piece, k (k)}{#if k % 2}<span class="grey">{piece}</span>{:else}{piece ||
            '\u00a0'}{/if}{/each}
    </div>{/each}
</div>

<style>
  .netlist {
    max-height: min(70vh, 48rem);
    overflow: auto;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    background: var(--sunk);
    font: var(--t-value);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  @media (width < 760px) {
    .netlist {
      max-height: 40vh;
    }
  }
  .grey {
    color: var(--faint);
  }
  .lit {
    background: var(--accent-tint);
  }
</style>
