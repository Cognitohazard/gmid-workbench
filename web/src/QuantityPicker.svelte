<script lang="ts">
  // A dropdown that renders quantity symbols/equations (native <select> can't show subscripts or
  // fractions). Trigger shows the selected quantity's rendered symbol; the open menu lists every
  // option with its rendered definition. Closes on select, Escape, or an outside pointerdown.
  import { htmlPlain, qLabel } from './labels';
  import { equationHtml } from './mathml';

  interface Option {
    value: string;
    label: string;
    formula?: string;
    /** Words beside the symbol, for a list that shows no formulas. */
    meaning?: string;
    /** Why the quantity can't be picked. It is listed with the reason, and disabled. */
    unavailableHtml?: string;
    /** What stands in place of the symbol, for an entry that is not a quantity. */
    nameHtml?: string;
    /** What stands at the right of its line. */
    detailHtml?: string;
    /** Whether a line separates it from the entry before it. */
    isApart?: boolean;
    /** Whether it does something, and is no value to pick. */
    isAction?: boolean;
    /** The name of the group that starts with it. */
    group?: string;
  }

  let {
    value,
    options,
    title,
    heading,
    hasCustom = true,
    placeholder,
    shownHtml,
    isWide = false,
    isInHead = false,
    hasFilter = false,
    isLink = false,
    name,
    id,
    onPick,
  }: {
    value: string;
    /** A function is called when the list opens, for options that take a calculation. */
    options: readonly Option[] | (() => readonly Option[]);
    title?: string;
    /** The first line of the list, which names what is picked. */
    heading?: string;
    /** Whether the list ends with an entry for a typed expression. */
    hasCustom?: boolean;
    /** What the closed list shows while nothing is picked. */
    placeholder?: string;
    /** What the closed list shows, where `options` is a function. */
    shownHtml?: string;
    /** Whether the list takes the width of its place, with the detail of the picked entry. Its label
     *  stands beside it, so the open list has no heading. */
    isWide?: boolean;
    /** Whether it stands in the head row of a panel. Its label stands beside it there too. On a phone the
     *  open list is as wide as that row, which must be positioned. */
    isInHead?: boolean;
    /** Whether typed letters shorten the list, for one that is too long to read. */
    hasFilter?: boolean;
    /** Whether the closed list is only words, as `+ quantity` is. The open one is as wide as its place. */
    isLink?: boolean;
    /** What the list is about, for a list of signs, whose symbols say little to a screen reader. */
    name?: string;
    /** The id that a link to the closed list has (`data-field`). */
    id?: string;
    onPick: (v: string) => void; // receives an option value, or '__custom__' for the escape hatch
  } = $props();

  let open = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLUListElement>();
  const all = $derived(typeof options !== 'function' ? options : open ? options() : []);
  let filter = $state('');
  const listed = $derived.by(() => {
    const words = filter.trim().toLowerCase();
    if (!open || !words) return all;
    // The name comes first, so `gm` leads to gm and not to a meaning that has these letters.
    const isIn = (text = ''): boolean => text.toLowerCase().includes(words);
    const nameOf = (o: Option): string => htmlPlain(o.nameHtml ?? qLabel(o.value));
    const named = all.filter((o) => isIn(nameOf(o)) || isIn(o.value));
    return [...named, ...all.filter((o) => !named.includes(o) && isIn(o.meaning))];
  });
  const picked = $derived(listed.find((o) => o.value === value));
  const isListed = $derived(typeof options === 'function' || picked !== undefined);

  function pick(v: string): void {
    open = false;
    onPick(v);
    trigger?.focus(); // return focus to the trigger after a pick (keyboard or mouse)
  }
  // While open, dismiss on an outside pointerdown — the one interaction that genuinely
  // needs a window listener (capture phase so it beats the trigger's own toggle).
  // Keyboard handling lives on the component itself (onKey below), where bubbling
  // already scopes it to the picker; focusout (on the root) closes on Tab-out.
  $effect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  });
  /** The letters that were typed, and when the last one was. */
  let typed = '';
  let typedAt = -Infinity;
  /** Letters that are typed without a pause move the focus to the next entry that starts with them. */
  function goTo(e: KeyboardEvent, items: readonly HTMLButtonElement[], from: number): void {
    const isNew = e.timeStamp - typedAt > 1000;
    // A space alone picks the entry.
    if (isNew && e.key === ' ') return;
    e.preventDefault();
    typed = (isNew ? '' : typed) + e.key.toLowerCase();
    typedAt = e.timeStamp;
    const start = Math.max(0, isNew ? from + 1 : from);
    [...items.slice(start), ...items.slice(0, start)]
      .find((item) => item.textContent?.trim().toLowerCase().startsWith(typed))
      ?.focus();
  }
  // Keyboard model while open: Escape closes (returning focus to the trigger); the
  // arrows and Home/End rove focus through the option buttons, wrapping; and letters go to the
  // entry that starts with them. Attached to the trigger and the listbox — focus is always on
  // one of them while open.
  function onKey(e: KeyboardEvent): void {
    if (!open) return;
    const isInFilter = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') {
      // What is around the list, such as a panel, stays open.
      e.preventDefault();
      open = false;
      trigger?.focus();
      return;
    }
    if (!menu) return;
    // An entry the table cannot compute still takes focus, so its reason is read out with it.
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!hasFilter) goTo(e, items, i);
      else if (e.key !== ' ') menu.querySelector('input')?.focus();
      return;
    }
    if (isInFilter && e.key === 'Enter') {
      e.preventDefault();
      items[0]?.click();
      return;
    }
    const keys = ['ArrowDown', 'ArrowUp', ...(isInFilter ? [] : ['Home', 'End'])];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    if (items.length === 0) return;
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : e.key === 'ArrowDown'
            ? i < 0
              ? 0
              : (i + 1) % items.length
            : i <= 0
              ? items.length - 1
              : i - 1;
    items[next].focus();
  }
  // On open, move focus into the listbox — the selected option, or the first — so the arrow keys
  // have a starting point and the listbox is announced.
  $effect(() => {
    if (!open || !menu) return;
    filter = '';
    if (hasFilter) {
      menu.querySelector('input')?.focus();
      return;
    }
    const sel = menu.querySelector<HTMLButtonElement>('.qopt.sel');
    (sel ?? menu.querySelector<HTMLButtonElement>('button'))?.focus();
  });
</script>

<span
  class="qpick"
  class:wide={isWide}
  class:inline={isLink}
  class:head={isInHead}
  class:signs={name !== undefined}
  bind:this={root}
  data-value={value}
  onfocusout={(e) => {
    // Close when focus leaves the picker (e.g. Tab out), per the listbox pattern —
    // a stale-open menu would otherwise keep capturing arrow keys.
    if (root && !root.contains(e.relatedTarget as Node)) open = false;
  }}
>
  <button
    type="button"
    class="qtrigger"
    class:link={isLink}
    {title}
    aria-label={name}
    data-field={id}
    aria-haspopup="listbox"
    aria-expanded={open}
    bind:this={trigger}
    onclick={() => (open = !open)}
    onkeydown={onKey}
  >
    <span class="qsym"
      >{@html picked?.nameHtml ??
        shownHtml ??
        (isListed
          ? qLabel(value)
          : value || (placeholder ?? ''))}{#if picked?.detailHtml && !isInHead}<span class="qdetail"
          >{@html ` · ${picked.detailHtml}`}</span
        >{/if}</span
    >
    {#if !isLink}<span class="qcar" aria-hidden="true">▾</span>{/if}
  </button>
  {#if open}
    <ul
      class="qmenu"
      role="listbox"
      aria-label={heading ?? name}
      bind:this={menu}
      onkeydown={onKey}
    >
      {#if heading && !isWide && !isInHead}<li class="qhead" role="presentation">{heading}</li>{/if}
      {#if hasFilter}<li class="qfilter" role="presentation">
          <input
            type="text"
            aria-label="Find a quantity"
            placeholder="find"
            spellcheck="false"
            bind:value={filter}
          />
        </li>{/if}
      {#each listed as o}
        {#if o.group}<li class="qgroup" role="presentation">{o.group}</li>{/if}
        <!-- role=presentation: the exposed a11y tree must be listbox → option, without
             listitem wrappers in between. -->
        <li role="presentation" class:apart={o.isApart}>
          <button
            type="button"
            class="qopt"
            role="option"
            aria-selected={o.value === value}
            data-value={o.value}
            title={o.unavailableHtml === undefined ? o.label : htmlPlain(o.unavailableHtml)}
            class:sel={o.value === value}
            aria-disabled={o.unavailableHtml !== undefined}
            data-unavailable={o.unavailableHtml && htmlPlain(o.unavailableHtml)}
            onclick={() => {
              if (o.unavailableHtml === undefined) pick(o.value);
            }}
          >
            <span class="qsym">{@html o.nameHtml ?? qLabel(o.value)}</span>
            {#if o.unavailableHtml}<span class="qwhy">{@html o.unavailableHtml}</span>
            {:else if o.detailHtml}<span class="qdetail">{@html o.detailHtml}</span>
            {:else if o.meaning}<span class="qmeaning" class:action={o.isAction}>{o.meaning}</span>
            {:else if o.formula}<span class="qeq">= {@html equationHtml(o.formula)}</span>{/if}
          </button>
        </li>
      {/each}
      {#if hasCustom}
        <li role="presentation">
          <button
            type="button"
            class="qopt qcustom"
            role="option"
            aria-selected={false}
            onclick={() => pick('__custom__')}>ƒx custom…</button
          >
        </li>
      {/if}
    </ul>
  {/if}
</span>

<style>
  .qpick {
    position: relative;
    display: inline-flex;
  }
  .qtrigger {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--field-edge);
    border-radius: 4px;
    padding: 0.05rem 0.4rem;
    cursor: pointer;
    max-width: 11rem;
  }
  .qtrigger.link {
    border-color: transparent;
    padding: 0;
    color: var(--accent);
  }
  .qtrigger.link:hover {
    text-decoration: underline;
  }
  .qfilter {
    position: sticky;
    top: -0.15rem;
    padding: 0.15rem 0.35rem;
    background: var(--bg);
  }
  .qfilter input {
    width: 100%;
  }
  .qtrigger .qsym {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .qcar {
    color: var(--faint);
    font-size: 0.7em;
  }
  .qmenu {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: 20;
    margin: 0;
    padding: 0.15rem;
    list-style: none;
    max-height: 16rem;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 5px;
    box-shadow: 0 4px 14px var(--shadow);
    min-width: max-content;
  }
  .qopt {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    width: 100%;
    text-align: left;
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    border-radius: 3px;
    padding: 0.15rem 0.5rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .qopt:hover:not([aria-disabled='true']) {
    background: var(--tint);
  }
  .qopt:focus-visible {
    background: var(--tint);
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .qopt[aria-disabled='true'] {
    cursor: default;
    color: var(--muted);
  }
  .qhead,
  .qgroup {
    padding: 0.15rem 0.5rem;
    font: var(--t-note);
    color: var(--muted);
  }
  /* The meanings stand below one another. */
  .qhead ~ li .qsym {
    min-width: 2.5rem;
  }
  .qopt .qmeaning {
    font-weight: 400;
    color: var(--muted);
  }
  .signs .qmenu .qsym {
    min-width: 1rem;
  }
  .signs .qmeaning {
    color: inherit;
  }
  .qopt .qmeaning.action {
    color: var(--accent);
  }
  .qopt .qwhy {
    color: var(--muted);
    font-size: 0.85em;
    margin-left: 0.5rem;
  }
  .qhead ~ li .qwhy {
    margin-left: 0;
    font-size: inherit;
  }
  .qopt.sel {
    background: var(--tint);
    font-weight: 600;
  }
  .qopt .qeq {
    color: var(--faint);
    font-size: 0.9em;
  }
  /* faint ink is too light on the tinted row; the muted ink keeps 4.5:1 there */
  .qopt:hover .qeq,
  .qopt:focus-visible .qeq,
  .qopt.sel .qeq {
    color: var(--muted);
  }
  .qcustom {
    color: var(--muted);
    font-style: italic;
  }
  .apart {
    margin-top: 0.15rem;
    padding-top: 0.15rem;
    border-top: 1px solid var(--rule);
  }
  .qdetail {
    margin-left: auto;
    font-weight: 400;
    color: var(--muted);
  }
  .qopt .qdetail {
    padding-left: calc(var(--s-3) - 0.4rem);
  }
  .wide {
    flex: 1 1 0;
    min-width: 0;
  }
  .wide .qtrigger {
    justify-content: space-between;
    width: 100%;
    max-width: none;
    min-height: var(--h-field);
    text-align: left;
    background: var(--field);
    border-bottom-width: 2px;
  }
  .inline {
    display: flex;
  }
  .wide .qmenu,
  .inline .qmenu {
    right: 0;
    min-width: 0;
  }
  /* A long list of choices goes on below its name. */
  .wide .qopt {
    flex-wrap: wrap;
    justify-content: space-between;
    white-space: normal;
  }
  .inline .qopt {
    flex-wrap: wrap;
    white-space: normal;
  }
  .head,
  .head .qtrigger {
    max-width: 100%;
  }
  .head .qtrigger {
    min-height: var(--h-field);
  }
  @media (max-width: 640px) {
    .head {
      position: static;
    }
    /* The list stands below its button, from one side of the row to the other. */
    .head .qmenu {
      right: 0;
      top: auto;
      min-width: 0;
      margin-top: calc(var(--h-field) + 2px);
    }
    .head .qopt {
      flex-wrap: wrap;
      white-space: normal;
    }
  }
</style>
