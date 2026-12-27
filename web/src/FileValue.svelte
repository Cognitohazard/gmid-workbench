<script lang="ts">
  // A number of the design of a sheet file, with its table error. A press on it opens the list of how it was
  // calculated (Listed.svelte). Until there is a number, a hatched cell stands there, and its list says what
  // it waits for.
  import ErrorMark from './ErrorMark.svelte';
  import { hasList, markOf, noValueWords, type ShownValue } from './filerows';
  import { htmlPlain } from './labels';
  import Listed from './Listed.svelte';
  import { waitingList, type SumList } from './sumlist';

  let {
    value,
    what,
    onOpen,
    isNext = false,
    isInText = false,
  }: {
    value: ShownValue | undefined;
    /** What the number is, as safe HTML, such as "V(out)". */
    what: string;
    /** Opens a field in its place, for a number that the designer can type instead. */
    onOpen?: () => void;
    /** Whether the row has a number with a list before this one. The Tab key goes to the first one, and the
     *  arrow keys go on from there. */
    isNext?: boolean;
    /** Whether it stands in a sentence, in the letters of that sentence. */
    isInText?: boolean;
  } = $props();

  const number = $derived(value && 'html' in value ? value : undefined);
  const name = $derived(htmlPlain(what));
  /** The number in words, or what it waits for. */
  const words = $derived(number ? htmlPlain(number.html) : noValueWords(value));

  function list(): SumList {
    const own =
      number?.list?.() ??
      (number
        ? { nameHtml: what, totalHtml: number.html, columns: [], rows: [], notes: [] }
        : waitingList(what, words));
    return onOpen ? { ...own, link: { html: 'type a value', open: onOpen } } : own;
  }

  function onKey(e: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const from = e.currentTarget as HTMLElement;
    if (step === undefined) return;
    const row = from.closest('[data-row], [data-op-point]');
    const all = [...(row?.querySelectorAll<HTMLElement>('[data-number]') ?? [])];
    const to = all[all.indexOf(from) + step];
    if (!to) return;
    e.preventDefault();
    to.focus();
  }
</script>

{#snippet shown()}{#if number}<span class="number" class:in-text={isInText}
      >{@html number.html}</span
    >{:else}<span class="hatch"></span>{/if}{/snippet}

{#if hasList(value) || onOpen}
  <Listed
    listOf={list}
    labelOf={() => (number ? `how ${name} was calculated` : `why ${name} has no number`)}
    ><button
      type="button"
      data-number
      data-list-of={name}
      aria-label="{name} {words}"
      aria-expanded="false"
      tabindex={isNext ? -1 : undefined}
      onkeydown={onKey}>{@render shown()}</button
    ></Listed
  >
{:else}{@render shown()}{/if}<ErrorMark mark={markOf(value)} about={name} />

<style>
  button {
    padding: 0;
    font: inherit;
    color: inherit;
    text-align: inherit;
    background: none;
    border: 0;
    border-radius: var(--r-field);
    cursor: pointer;
  }
  .number {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
  .number.in-text {
    font: inherit;
  }
  /* A row of numbers has no lines under them. One shows only under the pointer, with the focus, and while
     the list is open. */
  button:is(:hover, :focus-visible) .number,
  button:global([aria-expanded='true']) .number {
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  button:global([aria-expanded='true']) {
    background: var(--accent-tint);
  }
</style>
