<script module lang="ts">
  /** A requirement that ends a range, as the screen names it. */
  export interface LimitWords {
    readonly name: string;
    /** What the requirement compares, and where it fails first. */
    readonly title: string;
    /** Opens the requirement in the Design tab, where it has a row or a card there. */
    readonly open?: (e: MouseEvent) => void;
  }
</script>

<script lang="ts">
  // The name of the requirement that ends a range. Pointing at it says what it compares and where it
  // fails first, and a click opens it. A device without a pointer shows no tooltip, so there the first
  // tap opens these words, and a tap on them opens the requirement.
  let { words, side }: { words: LimitWords; side: 'low' | 'high' } = $props();

  let isOpen = $state(false);
  let root = $state<HTMLElement>();
  const isTouch = (): boolean => matchMedia('(hover: none)').matches;
</script>

<svelte:window
  onpointerdown={(e) => {
    if (!root?.contains(e.target as Node | null)) isOpen = false;
  }}
/>

<span class="lim {side}" data-limit={side} bind:this={root}
  >{#if words.open}<button
      type="button"
      title={words.title}
      aria-expanded={isOpen ? true : undefined}
      onclick={(e) => {
        if (isTouch()) isOpen = !isOpen;
        else words.open?.(e);
      }}>{words.name}</button
    >{:else}<span title={words.title}>{words.name}</span>{/if}{#if isOpen}<button
      type="button"
      class="tip"
      data-limit-words
      onclick={words.open}>{words.title}</button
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
  .lim > span {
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
  .lim.high .tip {
    left: auto;
    right: 0;
  }
</style>
