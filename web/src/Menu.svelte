<script lang="ts">
  // A button with a menu below it. The arrow keys, Home and End move in it. Escape, a press outside it and a move
  // of the focus out of it close it. The button shows its tooltip only while the menu is closed, because it would
  // cover the entries. Its entries are buttons with the class `entry` and the role `menuitem`, in
  // blocks with the class `group`.
  import { tick, type Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  let {
    label,
    name,
    title,
    onOpen,
    button,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'children' | 'name'> & {
    /** What the button says, where `button` doesn't draw it. */
    label?: string;
    /** The name of the menu for a screen reader. */
    name: string;
    onOpen?: () => void;
    button?: Snippet;
    children: Snippet;
  } = $props();

  const id = $props.id();
  let isOpen = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  const entries = (within = ''): HTMLElement[] => [
    ...(menu?.querySelectorAll<HTMLElement>(`${within} [role="menuitem"]`) ?? []),
  ];
  /** Puts the focus on the first entry, or on the first one in the block that `within` selects. */
  export async function focus(within = ''): Promise<void> {
    await tick();
    entries(within)[0]?.focus();
  }
  export function open(within = ''): void {
    isOpen = true;
    onOpen?.();
    void focus(within);
  }
  /** Puts the focus on the button of the menu. */
  export const focusButton = (): void => trigger?.focus();
  export function close(): void {
    isOpen = false;
    focusButton();
  }

  function onKey(e: KeyboardEvent): void {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to: Partial<Record<string, number>> = {
      ArrowDown: at + 1,
      ArrowUp: at < 0 ? -1 : at - 1,
      Home: 0,
      End: -1,
    };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    all.at(next % all.length)?.focus();
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (isOpen && !root?.contains(e.target as Node)) isOpen = false;
  }}
/>

<!-- The menu closes when the focus leaves it, as with the Tab key. -->
<div
  class="root"
  bind:this={root}
  onkeydown={onKey}
  role="presentation"
  onfocusout={(e) => {
    if (e.relatedTarget && !root?.contains(e.relatedTarget as Node)) isOpen = false;
  }}
>
  <button
    type="button"
    class="btn"
    {...rest}
    title={isOpen ? undefined : title}
    aria-haspopup="menu"
    aria-expanded={isOpen}
    aria-controls={isOpen ? id : undefined}
    bind:this={trigger}
    onclick={() => (isOpen ? close() : open())}
    >{#if button}{@render button()}{:else}{label}{/if}</button
  >
  {#if isOpen}
    <div class="menu" {id} role="menu" aria-label={name} bind:this={menu}>{@render children()}</div>
  {/if}
</div>

<style>
  .root {
    position: relative;
  }
  .menu {
    position: absolute;
    top: calc(100% + var(--s-0));
    right: 0;
    z-index: 20;
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100vw - 1.5rem);
    max-height: min(32rem, calc(100dvh - 9rem));
    overflow-y: auto;
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    background: var(--bg);
    box-shadow: 0 4px 14px var(--shadow);
    font: var(--t-row);
  }
  .menu :global {
    .group {
      padding: var(--s-1) 0;
    }
    .group + .group {
      border-top: 1px solid var(--rule);
    }
    .heading {
      padding: var(--s-0) var(--s-3);
      color: var(--muted);
    }
    .entry {
      display: block;
      width: 100%;
      padding: var(--s-1) var(--s-3);
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .entry:hover {
      background: var(--tint);
    }
    .entry:focus-visible {
      outline: none;
      background: var(--accent-tint);
    }
  }
</style>
