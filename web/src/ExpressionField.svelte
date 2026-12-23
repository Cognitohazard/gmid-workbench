<script lang="ts" module>
  /** A name that the typed expression can read, as the list shows it. */
  export interface TypedName {
    readonly name: string;
    /** What it is, in words. */
    readonly meaning?: string;
    /** Whether it is a function, whose bracket the list opens. */
    readonly call?: boolean;
    /** What stands at the right of its line, such as its unit or its value. */
    readonly detail?: string;
    /** Why it can't be read here. The list leaves it out, and a line that reads it says this. */
    readonly unavailable?: string;
  }
</script>

<script lang="ts">
  // One line in which the designer types an expression. A list completes the name at the cursor. A
  // line with a mistake is not accepted: the text stays, the mistake is underlined, and the message
  // under the field has its correction as a button. The value in force changes only with a line that
  // can be read.
  import { completionsAt, mistakeIn, type Completions, type TextSpan } from '@gmid/mostab-core';
  import { untrack } from 'svelte';
  import { qLabel } from './labels';
  import { mistakeWords, sentence, type MistakeWords } from './typingwords';

  let {
    value,
    names,
    unitOf,
    refuse,
    label,
    title,
    onAccept,
    grabFocus = false,
  }: {
    value: string;
    names: readonly TypedName[];
    /** The unit of a name, or undefined where it is not known. */
    unitOf?: (name: string) => string | undefined;
    /** Why a line without a mistake can't be used here, or undefined. */
    refuse?: (text: string) => string | undefined;
    label: string;
    title?: string;
    onAccept: (text: string) => void;
    /** Whether the field takes the focus, with its text selected, when it appears. */
    grabFocus?: boolean;
  } = $props();

  /** The room between the list and the edge of the window, in px. */
  const EDGE = 8;

  const id = $props.id();
  let input = $state<HTMLInputElement>();
  let marks = $state<HTMLElement>();
  let list = $state<HTMLUListElement>();
  // svelte-ignore state_referenced_locally
  let text = $state(value);
  let offer = $state.raw<Completions>();
  let chosen = $state(0);
  let wrong = $state.raw<MistakeWords>();

  const readable = $derived(names.filter((n) => n.unavailable === undefined));
  const readableNames = $derived(readable.map((n) => n.name));
  const quantities = $derived(readable.filter((n) => !n.call).map((n) => n.name));
  const byName = $derived(new Map(names.map((n) => [n.name, n])));

  // A value that changes elsewhere replaces what was typed.
  $effect(() => {
    text = value;
    wrong = undefined;
    offer = undefined;
  });

  // Another table can read other names, so a message that stands is read again on it.
  $effect(() => {
    void names;
    untrack(() => {
      if (wrong) wrong = check(text);
    });
  });

  function check(line: string): MistakeWords | undefined {
    const m = mistakeIn(line, quantities, unitOf);
    if (m) {
      const why = m.kind === 'unknown-name' ? byName.get(m.word)?.unavailable : undefined;
      return why ? { kind: m.kind, at: m.at, text: sentence(why), fixes: [] } : mistakeWords(m);
    }
    const why = refuse?.(line);
    return why ? { kind: 'refused', at: [], text: sentence(why), fixes: [] } : undefined;
  }

  /** Accepts the line, or says what is wrong with it. An empty line gives the old text back. */
  function accept(): void {
    offer = undefined;
    const line = text.trim();
    if (line === '') text = value;
    wrong = line === '' ? undefined : check(line);
    if (line !== '' && !wrong && line !== value) onAccept(line);
  }

  function onInput(): void {
    const caret = input?.selectionStart ?? text.length;
    offer = completionsAt(text, caret, readableNames);
    chosen = 0;
    // The message stays while its mistake does. A new one waits until the line is finished.
    if (wrong) {
      const now = check(text);
      wrong = now?.kind === wrong.kind ? now : undefined;
    }
  }

  /** Puts `line` into the field, with the cursor at `caret`. */
  function write(line: string, caret = line.length): void {
    text = line;
    if (!input) return;
    input.value = line;
    input.focus();
    input.setSelectionRange(caret, caret);
  }

  function complete(name: string): void {
    if (!offer) return;
    const { from, to } = offer.span;
    const rest = text.slice(to);
    const put = byName.get(name)?.call && !rest.startsWith('(') ? `${name}(` : name;
    write(text.slice(0, from) + put + rest, from + put.length);
    offer = undefined;
  }

  function correct(line: string): void {
    write(line);
    accept();
  }

  function onKey(e: KeyboardEvent): void {
    const open = offer;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = open.names.length;
      chosen = (chosen + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      list?.children[chosen]?.scrollIntoView({ block: 'nearest' });
    } else if (open && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      const name = open.names[chosen];
      // A quantity that is typed in full needs no completion, so the key does what it does without a
      // list.
      if (name === text.slice(open.span.from, open.span.to) && !byName.get(name)?.call) {
        offer = undefined;
        if (e.key === 'Enter') accept();
      } else {
        e.preventDefault();
        complete(name);
      }
    } else if (e.key === 'Enter') {
      accept();
    } else if (e.key === 'Escape') {
      if (open) offer = undefined;
      else {
        write(value);
        wrong = undefined;
      }
      e.stopPropagation();
    } else if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
      offer = undefined;
    }
  }

  /** The line cut at the marked parts, for the underline behind the field. */
  function parts(line: string, at: readonly TextSpan[]): { text: string; marked: boolean }[] {
    const out: { text: string; marked: boolean }[] = [];
    let end = 0;
    for (const s of at) {
      out.push({ text: line.slice(end, s.from), marked: false });
      out.push({ text: line.slice(s.from, s.to), marked: true });
      end = s.to;
    }
    out.push({ text: line.slice(end), marked: false });
    return out;
  }

  /** Keeps the marks at the place of the text when a long line scrolls in the field. */
  function follow(): void {
    if (marks && input) marks.scrollLeft = input.scrollLeft;
  }

  // Puts the list under the start of the word, or as near to it as the window allows.
  $effect(() => {
    if (!offer || !list || !input) return;
    const field = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    const pen = document.createElement('canvas').getContext('2d');
    if (pen) pen.font = style.font;
    const before = pen?.measureText(text.slice(0, offer.span.from)).width ?? 0;
    const word = field.left + parseFloat(style.paddingLeft) + before - input.scrollLeft;
    const room = document.documentElement.clientWidth - list.offsetWidth - EDGE;
    list.style.left = `${Math.max(EDGE, Math.min(word, room)) - field.left}px`;
  });

  function focusFirst(el: HTMLInputElement): void {
    if (!grabFocus) return;
    el.focus();
    el.select();
  }
</script>

<span class="exprfield">
  <input
    type="text"
    role="combobox"
    aria-label={label}
    aria-autocomplete="list"
    aria-expanded={!!offer}
    aria-controls="{id}-names"
    aria-activedescendant={offer ? `${id}-${chosen}` : undefined}
    aria-invalid={wrong ? 'true' : undefined}
    aria-describedby={wrong ? `${id}-wrong` : undefined}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    {title}
    bind:this={input}
    bind:value={text}
    use:focusFirst
    oninput={onInput}
    onkeydown={onKey}
    onblur={accept}
    onpointerdown={() => (offer = undefined)}
    onscroll={follow}
  />
  <!-- The same text over the field, with no ink but the underline of a mistake. -->
  <span class="marks" aria-hidden="true" bind:this={marks}
    >{#each parts(text, wrong?.at ?? []) as p}{#if p.marked}<span class="mark">{p.text}</span
        >{:else}{p.text}{/if}{/each}</span
  >
  {#if offer}
    <ul class="names" id="{id}-names" role="listbox" aria-label="names" bind:this={list}>
      {#each offer.names as name, i (name)}
        {@const n = byName.get(name)}
        <!-- The focus stays in the field, whose keys move through the list, so an entry takes only
             the pointer. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id="{id}-{i}"
          role="option"
          aria-selected={i === chosen}
          onpointerdown={(e) => e.preventDefault()}
          onclick={() => complete(name)}
        >
          <span class="name">{name}</span>
          <span class="meaning"
            >{#if n?.meaning}{n.meaning}{:else}{@html qLabel(name)}{/if}</span
          >
          <span class="detail">{n?.detail ?? ''}</span>
        </li>
      {/each}
    </ul>
  {/if}
</span>
{#if wrong}
  <span class="wrong" id="{id}-wrong" role="alert">
    {wrong.text}
    {#each wrong.fixes as fix (fix.line)}
      <!-- A press keeps the focus in the field, so the line is not read again before the click. -->
      <button
        type="button"
        class="btn"
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => correct(fix.line)}>{fix.say}</button
      >
    {/each}
  </span>
{/if}

<style>
  .exprfield {
    position: relative;
    display: inline-flex;
    flex: 1 1 9rem;
    min-width: 0;
    max-width: 28rem;
    font: var(--t-value);
    font-size: inherit;
  }
  /* The field and its marks hold the same text at the same place. */
  input,
  .marks {
    font: inherit;
    line-height: 1.6;
    padding: 0 0.3rem;
  }
  input {
    width: 100%;
    min-width: 0;
  }
  .marks {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border: 1px solid transparent;
    white-space: pre;
    color: transparent;
    pointer-events: none;
  }
  .mark {
    text-decoration: underline wavy var(--fail) 1px;
    text-underline-offset: 2px;
    text-decoration-skip-ink: none;
  }
  .names {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: 20;
    display: grid;
    grid-template-columns: max-content auto max-content;
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100vw - 1rem);
    max-height: 16rem;
    margin: 0;
    padding: var(--s-1) 0;
    overflow-y: auto;
    list-style: none;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 14px var(--shadow);
  }
  li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    column-gap: var(--s-3);
    align-items: baseline;
    padding: var(--s-1) var(--s-3);
    cursor: pointer;
  }
  li:hover {
    background: var(--tint);
  }
  li[aria-selected='true'] {
    background: var(--accent-tint);
  }
  .meaning {
    font: var(--t-row);
    font-size: inherit;
    color: var(--muted);
  }
  .detail {
    text-align: right;
  }
  /* The message has a line of its own under the controls of the row. */
  .wrong {
    order: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    flex-basis: 100%;
    font: var(--t-row);
    color: var(--fail);
  }
</style>
