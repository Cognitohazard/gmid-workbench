<script lang="ts">
  // A dialog over the app: a head with the title and Close, a body that scrolls, and a foot. It
  // takes focus when it opens and keeps it. Escape, Close and a click beside it close it, and the
  // component that opened it gives focus back to the control that it came from.
  import type { Snippet } from 'svelte';

  let {
    title,
    width = 760,
    isColumn = false,
    head,
    children,
    foot,
    onclose,
    ...rest
  }: {
    title: string;
    /** The most that the dialog takes, in CSS pixels. */
    width?: number;
    /** Whether the parts of the body share its height, so that one that can shrink scrolls by itself. */
    isColumn?: boolean;
    /** What stands beside the title. */
    head?: Snippet;
    children: Snippet;
    foot?: Snippet;
    onclose: () => void;
    /** Attributes of the dialog element, for a test to find it by. */
    [attribute: `data-${string}`]: string | undefined;
  } = $props();

  const id = $props.id();
  let box: HTMLElement | undefined = $state();

  function onkey(e: KeyboardEvent): void {
    if (e.key === 'Escape') onclose();
    else if (e.key === 'Tab' && box) {
      // Keep focus inside the dialog: Tab from the last control returns to the first.
      const all = [
        ...box.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled], [tabindex="-1"]), select, textarea, [tabindex="0"]',
        ),
      ];
      if (!all.length) return;
      const [first, last] = [all[0], all[all.length - 1]];
      const at = document.activeElement;
      // A control that goes away when it is used leaves the focus outside.
      const outside = !box.contains(at);
      if (e.shiftKey && (outside || at === first || at === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (outside || at === last)) {
        e.preventDefault();
        first.focus();
      }
    }
  }
  /** The dialog takes focus when it opens, so Escape and Tab start inside it. */
  function grab(node: HTMLElement): void {
    node.focus();
  }
</script>

<svelte:window onkeydown={onkey} />
<div class="behind" role="presentation" onclick={onclose}></div>
<div
  class="dialog"
  style:--dialog-width="{width}px"
  role="dialog"
  aria-modal="true"
  aria-labelledby={id}
  tabindex="-1"
  bind:this={box}
  use:grab
  {...rest}
>
  <div class="dh">
    <h2 {id}>{title}</h2>
    {@render head?.()}
    <button class="btn quiet close" onclick={onclose} aria-label="Close" data-dialog-close>✕</button
    >
  </div>
  <div class="db" class:column={isColumn}>{@render children()}</div>
  {#if foot}<div class="df">{@render foot()}</div>{/if}
</div>

<style>
  .behind {
    position: fixed;
    inset: 0;
    z-index: 49;
    background: color-mix(in srgb, var(--ink) 18%, transparent);
  }
  .dialog {
    position: fixed;
    z-index: 50;
    top: 6vh;
    left: 50%;
    transform: translateX(-50%);
    width: min(var(--dialog-width), calc(100vw - 2rem));
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 8px;
    box-shadow: 0 8px 32px var(--shadow);
    font: var(--t-row);
  }
  .dh,
  .df {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
  }
  .dh {
    border-bottom: 1px solid var(--rule);
  }
  .df {
    border-top: 1px solid var(--rule);
  }
  h2 {
    margin: 0;
    font: 650 0.9375rem/1.3 var(--sans);
    overflow-wrap: anywhere;
  }
  .close {
    margin-left: auto;
  }
  .db {
    padding: var(--s-2) var(--s-3);
    overflow: auto;
    min-height: 0;
  }
  .column {
    display: flex;
    flex-direction: column;
  }
</style>
