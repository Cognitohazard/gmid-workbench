<script module lang="ts">
  /** A requirement that ends a range, as the screen names it. */
  export interface LimitWords {
    readonly name: string;
    /** What the requirement compares, and where it fails first. */
    readonly title: string;
    /** Opens the requirement in the Design tab, where it has a row or a card there. */
    readonly open?: (e: MouseEvent) => void;
    /** Why there is no answer beyond the end, where that ends the range and no requirement does. */
    readonly reason?: readonly string[];
  }
</script>

<script lang="ts">
  // The name of the requirement that ends a range. Pointing at it says what it compares and where it
  // fails first, and a click opens it. A device without a pointer shows no tooltip, so there the first
  // tap opens these words, and a tap on them opens the requirement. Where no requirement ends the range,
  // a click opens the reason under the name.
  let { words, side }: { words: LimitWords; side: 'low' | 'high' } = $props();

  let isOpen = $state(false);
  let root = $state<HTMLElement>();
  const isTouch = (): boolean => matchMedia('(hover: none)').matches;
</script>

<svelte:window
  onpointerdown={(e) => {
    if (!root?.contains(e.target as Node | null)) isOpen = false;
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') isOpen = false;
  }}
/>

<span class="lim {side}" data-limit={side} bind:this={root}
  >{#if words.reason || words.open}<button
      type="button"
      class:why={words.reason}
      title={words.title}
      aria-expanded={words.reason || isOpen ? isOpen : undefined}
      onclick={(e) => {
        if (words.reason || isTouch()) isOpen = !isOpen;
        else words.open?.(e);
      }}>{words.name}</button
    >{:else}<span title={words.title}>{words.name}</span>{/if}{#if isOpen && words.reason}<span
      class="tip reason"
      data-limit-words
      >{#each [words.title, ...words.reason] as line, k (k)}<span>{line}</span>{/each}</span
    >{:else if isOpen}<button type="button" class="tip" data-limit-words onclick={words.open}
      >{words.title}</button
    >{/if}</span
>

<style>
  .lim {
    position: relative;
  }
  .lim button {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    text-align: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .lim button:hover {
    text-decoration: underline;
  }
  .lim button.why {
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  .lim > span:not(.tip) {
    color: var(--muted);
  }
  .lim .tip {
    position: absolute;
    z-index: 2;
    top: 100%;
    left: 0;
    width: max-content;
    max-width: 16rem;
    padding: var(--s-1) var(--s-2);
    border: 1px solid var(--rule);
    border-radius: var(--r-field);
    background: var(--bg);
    box-shadow: 0 2px 8px var(--shadow);
    text-align: left;
  }
  .lim .reason {
    max-width: min(26rem, 100vw - 3rem);
  }
  .reason > span {
    display: block;
  }
  .lim.high .tip {
    left: auto;
    right: 0;
  }
</style>
