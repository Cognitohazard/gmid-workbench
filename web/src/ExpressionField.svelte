<script lang="ts" module>
  /** A name that the typed expression can read, as the list shows it. */
  export interface TypedName {
    readonly name: string;
    /** What it is, in words. */
    readonly meaning?: string;
    /** The meaning as safe markup, where it has a symbol in place of words. */
    readonly meaningHtml?: string;
    /** Whether it is a function, whose bracket the list opens. */
    readonly call?: boolean;
    /** What stands at the right of its line, such as its unit or its value. */
    readonly detail?: string;
    /** Whether the design has no value for it yet, so its place is hatched. */
    readonly isOpen?: boolean;
    /** Why it can't be read here. The list leaves it out, and a line that reads it says this. */
    readonly unavailable?: string;
  }
</script>

<script lang="ts">
  // One line in which the designer types an expression, or a line of a sheet that holds one. A list
  // completes the name at the cursor. When the line is finished, `onAccept` takes it or gives the words
  // for what is wrong with it. The text then stays, the mistake is underlined, and the message under the
  // field has its correction as a button.
  import { completionsAt, type Completions, type TextSpan } from '@gmid/mostab-core';
  import { onDestroy, untrack } from 'svelte';
  import { escapeHtml, qLabel } from './labels';
  import OfferList, { type Offer } from './OfferList.svelte';
  import type { LineFix, MistakeWords } from './typingwords';
  import { holdLine } from './typedline';

  let {
    value,
    names,
    check,
    label,
    title,
    onAccept,
    onEmpty,
    onLeave,
    grabFocus = false,
    line,
  }: {
    value: string;
    names: readonly TypedName[];
    /** What is wrong with a text, or undefined. */
    check: (text: string) => MistakeWords | undefined;
    label: string;
    title?: string;
    /** Takes the text, or gives the words for why it can't be here. */
    onAccept: (text: string) => MistakeWords | undefined;
    /** Takes the Enter key in an empty field. Without it, an empty field gets its old text back, as it
     *  does without the key. */
    onEmpty?: () => void;
    /** The text is accepted or given back, with the Enter key or without it. */
    onLeave?: (byEnter: boolean) => void;
    /** Whether the field takes the focus when it appears. Its text is then selected, and that of a line
     *  has the cursor at its end. */
    grabFocus?: boolean;
    /** Set for a line of a sheet: the place in the file, an example of a line for an empty field, and
     *  how many characters at the start are the name that the line defines. The file keeps a line with a
     *  mistake, so its message shows from the start. A name on the screen goes into the line with a
     *  click. */
    line?: {
      readonly id?: string;
      readonly example?: string;
      readonly nameEnd?: (text: string) => number;
    };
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
  /** The text that was read last, so that leaving the field reads only a text that changed since then. */
  let settled = '';

  const readable = $derived(names.filter((n) => n.unavailable === undefined));
  const readableNames = $derived(readable.map((n) => n.name));
  const nameEnd = $derived(line?.nameEnd?.(text) ?? 0);
  const byName = $derived(new Map(names.map((n) => [n.name, n])));

  // A value that changes elsewhere replaces what was typed.
  $effect(() => {
    text = settled = value;
    wrong = untrack(standing);
    offer = undefined;
  });

  // Another table or another sheet can read other names, so a message that stands is read again on it.
  $effect(() => {
    void names;
    untrack(() => {
      if (wrong) wrong = check(text);
    });
  });

  function offerOf(name: string): Offer {
    const { meaning, meaningHtml, detail, isOpen } = byName.get(name) ?? {};
    return {
      key: name,
      nameHtml: escapeHtml(name),
      meaningHtml: meaning ? escapeHtml(meaning) : (meaningHtml ?? qLabel(name)),
      detail,
      isOpen,
    };
  }

  /** What is wrong with the line that the file has. */
  const standing = (): MistakeWords | undefined => (line && value ? check(value) : undefined);

  /** Accepts the text, or says what is wrong with it. An empty field gets its old text back. */
  function accept(byEnter: boolean): void {
    offer = undefined;
    settled = text;
    const typed = text.trim();
    const old = value.trim();
    if (typed === '' && old !== '' && byEnter && onEmpty) return onEmpty();
    if (typed === '') wrong = standing();
    else wrong = typed === old ? check(typed) : onAccept(typed);
    if (wrong && typed !== '') return;
    // The field shows what stands now.
    text = settled = value;
    onLeave?.(byEnter);
  }

  function onInput(): void {
    const caret = input?.selectionStart ?? text.length;
    offer = completionsAt(text, caret, readableNames);
    // The name that a line defines is new, so a list of names is no help there.
    if (offer && offer.span.to <= nameEnd) offer = undefined;
    chosen = 0;
    // The message stays while its mistake does. A new one waits until the line is finished.
    if (wrong) {
      const now = check(text);
      wrong = now?.kind === wrong.kind ? now : undefined;
    }
  }

  /** Puts `line` into the field, with the cursor at `caret`. */
  function write(typed: string, caret = typed.length): void {
    text = typed;
    if (!input) return;
    input.value = typed;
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

  /** Puts a name of the screen in place of the selection. After a dot, the list opens. */
  function insert(name: string): void {
    const [from, to] = [input?.selectionStart ?? text.length, input?.selectionEnd ?? text.length];
    write(text.slice(0, from) + name + text.slice(to), from + name.length);
    onInput();
  }

  function correct(fix: LineFix): void {
    if (fix.take) {
      wrong = undefined;
      text = settled = value;
      fix.take();
      onLeave?.(true);
      return;
    }
    write(fix.line);
    accept(true);
  }

  function onKey(e: KeyboardEvent): void {
    const open = offer;
    // The key can move the focus to a button, which must not take the same key as a click.
    if (e.key === 'Enter') e.preventDefault();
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
        if (e.key === 'Enter') accept(true);
      } else {
        e.preventDefault();
        complete(name);
      }
    } else if (e.key === 'Enter') {
      accept(true);
    } else if (e.key === 'Escape') {
      if (open) offer = undefined;
      else {
        write(value);
        settled = value;
        wrong = standing();
        if (!wrong) onLeave?.(false);
      }
      e.stopPropagation();
    } else if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
      offer = undefined;
    }
  }

  /** The text cut at the ends of its name and of its marked parts, for what is drawn behind the field. */
  function parts(
    typed: string,
    at: readonly TextSpan[],
  ): { text: string; marked: boolean; named: boolean }[] {
    const cuts = [0, nameEnd, ...at.flatMap((s) => [s.from, s.to]), typed.length];
    const ends = [...new Set(cuts)].filter((c) => c <= typed.length).sort((a, b) => a - b);
    return ends.slice(1).map((to, i) => ({
      text: typed.slice(ends[i], to),
      marked: at.some((s) => s.from <= ends[i] && to <= s.to),
      named: to <= nameEnd,
    }));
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
    if (line) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
  }

  let release: (() => void) | undefined;
  function onFocus(): void {
    if (line) release = holdLine(insert);
  }
  onDestroy(() => release?.());
  function onBlur(): void {
    release?.();
    if (text !== settled) accept(false);
    else if (!wrong) onLeave?.(false);
  }
</script>

<span class="exprfield" class:line class:named={nameEnd > 0}>
  <input
    type="text"
    role="combobox"
    aria-label={label}
    aria-autocomplete="list"
    aria-expanded={!!offer}
    aria-controls="{id}-names"
    aria-activedescendant={offer ? `${id}-names-${chosen}` : undefined}
    aria-invalid={wrong ? 'true' : undefined}
    aria-describedby={wrong ? `${id}-wrong` : undefined}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    placeholder={line?.example}
    data-field={line?.id}
    {title}
    bind:this={input}
    bind:value={text}
    use:focusFirst
    oninput={onInput}
    onkeydown={onKey}
    onfocus={onFocus}
    onblur={onBlur}
    onpointerdown={() => (offer = undefined)}
    onscroll={follow}
  />
  <!-- The same text over the field: the underline of a mistake, and the name of a line in bold. -->
  <span class="marks" aria-hidden="true" bind:this={marks}
    >{#each parts(text, wrong?.at ?? []) as p, i (i)}<span
        class:mark={p.marked}
        class:name={p.named}>{p.text}</span
      >{/each}</span
  >
  {#if offer}
    <OfferList
      id="{id}-names"
      label="names"
      offers={offer.names.map(offerOf)}
      {chosen}
      bind:list
      onPick={complete}
    />
  {/if}
</span>
{#if wrong}
  <span class="wrong" id="{id}-wrong" role="alert">
    {wrong.text}
    {#each wrong.fixes as fix, i (i)}
      <!-- A press keeps the focus in the field, so the line is not read again before the click. -->
      <button
        type="button"
        class="btn"
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => correct(fix)}>{fix.say}</button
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
  /* A line of a sheet takes the whole row. */
  .line {
    flex-basis: 100%;
    max-width: none;
  }
  .line input:placeholder-shown:not(:focus) {
    border: 1px solid var(--rule);
  }
  .line input::placeholder {
    color: var(--faint);
    opacity: 1;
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
  /* A field can't have a part of its text in bold. So the text over the field has the ink. */
  .named input {
    color: transparent;
    caret-color: var(--ink);
  }
  .named .marks {
    color: var(--ink);
  }
  .name {
    font-weight: 650;
  }
  .mark {
    text-decoration: underline wavy var(--fail) 1px;
    text-underline-offset: 2px;
    text-decoration-skip-ink: none;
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
  .line + .wrong {
    margin-block: var(--s-1);
  }
</style>
