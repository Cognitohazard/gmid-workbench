<script lang="ts">
  // An expression in typeset form, made to fit its place: it breaks before a sign, then the terms
  // under a root and the arguments of a function stand one below the other, then it scrolls
  // sideways in its own box.
  //
  // A name with a list (`listOf`) has a dotted underline. The focus opens its list, and so does the
  // pointer after a moment on the name. It closes when they leave. A click or a tap keeps it open until
  // the next press or Escape.
  import { sheetFile } from '@gmid/mostab-core';
  import { flushSync } from 'svelte';
  import type { ListOf } from './filevalues';
  import { equationHtml } from './mathml';
  import SumList from './SumList.svelte';

  let {
    expr,
    title = sheetFile.withDots(expr),
    listOf,
  }: {
    expr: string;
    /** What stands in the tooltip: the expression as a sheet writes it. */
    title?: string;
    /** What adds up to the number of a name, for a name that opens it. */
    listOf?: ListOf;
  } = $props();

  let box = $state<HTMLElement>();
  let stack = $state(0);
  // Whether the equation is too long for one line of its first place. The row around it can then
  // give it a line of its own (`.long`).
  let long = $state(false);
  let scrolls = $state(false);
  const drawn = (level: number): string =>
    equationHtml(expr, level, (name) => listOf?.(name) !== undefined);
  const html = $derived(drawn(stack));

  /** The list that is open, with what opened it. */
  let open = $state.raw<{ name: string; at: HTMLElement; by: 'pointer' | 'focus' | 'click' }>();
  const list = $derived(open && listOf?.(open.name));
  /** What the pointer does next: opens a list, or closes the one that is open. */
  let next: ReturnType<typeof setTimeout> | undefined;
  /** How long the pointer rests on a name before its list opens, so the list stays closed while the
   *  pointer only crosses the name. The pointer has the same time from the name to its list [ms]. */
  const PAUSE = 150;

  const nameAt = ({ target }: Event): HTMLElement | undefined =>
    (target as Element).closest<HTMLElement>('[data-list-of]') ?? undefined;
  function show(at: HTMLElement, by: NonNullable<typeof open>['by']): void {
    clearTimeout(next);
    open = { name: at.dataset.listOf!, at, by };
  }
  function leave(): void {
    clearTimeout(next);
    if (open?.by === 'pointer') next = setTimeout(() => (open = undefined), PAUSE);
  }
  function onPointerOver(e: PointerEvent): void {
    const at = nameAt(e);
    if (e.pointerType !== 'mouse' || !at) return;
    clearTimeout(next);
    if (open?.at !== at) next = setTimeout(() => show(at, 'pointer'), PAUSE);
  }
  function onClick(e: MouseEvent): void {
    const at = nameAt(e);
    if (!at) return;
    // The press is for the name, and not for the equation around it.
    e.stopPropagation();
    // The first click on a name under the pointer keeps the list that the pointer opened.
    if (open?.at === at && open.by !== 'pointer') open = undefined;
    else show(at, 'click');
  }
  function onFocusIn(e: FocusEvent): void {
    const at = nameAt(e);
    if (at?.matches(':focus-visible')) show(at, 'focus');
  }
  /** The list closes when the focus goes to another field. A press on the list takes the focus from the
   *  name and gives it to nothing. */
  function onFocusOut({ relatedTarget }: FocusEvent): void {
    if (relatedTarget) open = undefined;
  }

  // A new form of the equation has new names in it.
  $effect(() => {
    void html;
    if (open && !open.at.isConnected) open = undefined;
  });
  $effect(() => {
    const at = open?.at;
    at?.setAttribute('aria-expanded', 'true');
    return () => at?.setAttribute('aria-expanded', 'false');
  });
  $effect(() => () => clearTimeout(next));

  // Both boxes are watched: the place can grow while the equation keeps its width, and the text
  // size can change while the place keeps its own. The fit waits for the next frame, because a
  // change of size inside the observer's callback is reported as an error of the page.
  $effect(() => {
    void expr;
    const el = box;
    if (!el?.parentElement) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fit(el));
    });
    observer.observe(el);
    observer.observe(el.parentElement);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  /** First finds whether one line of the first place is enough. Then takes the fewest stacked levels at which the equation fits, or as many as change it. */
  function fit(el: HTMLElement): void {
    const overflows = (): boolean => {
      el.style.width = '';
      if (el.scrollWidth <= el.clientWidth) return false;
      // Chromium leaves too little room for some tall brackets, so ask for the width that is drawn.
      // The box still stays inside its place.
      el.style.width = `${el.scrollWidth}px`;
      return el.scrollWidth > el.clientWidth;
    };
    const stackTo = (level: number, toLong = long): void => {
      stack = level;
      long = toLong;
      flushSync();
    };
    stackTo(0, false);
    const cut = overflows();
    let line = 0;
    for (const part of el.querySelectorAll('.eqn > *')) line += part.getBoundingClientRect().width;
    if (cut || line > el.clientWidth + 1) stackTo(0, true);
    while (overflows() && drawn(stack + 1) !== html) stackTo(stack + 1);
    scrolls = overflows();
  }
</script>

<!-- The box takes the focus only while it scrolls, so that the arrow keys can scroll it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<span
  class="eqbox"
  class:long
  {title}
  bind:this={box}
  role={scrolls ? 'group' : undefined}
  aria-label={scrolls ? 'equation' : undefined}
  tabindex={scrolls ? 0 : undefined}
  onpointerover={onPointerOver}
  onpointerout={leave}
  onclick={onClick}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}>{@html html}</span
>
{#if open && list}
  <SumList
    {list}
    anchor={open.at}
    label="parts of {open.name}"
    onClose={() => (open = undefined)}
    onEnter={() => clearTimeout(next)}
    onLeave={leave}
  />
{/if}

<style>
  /* A flex box and not an inline block, because an inline block that scrolls loses its baseline. */
  .eqbox {
    display: inline-flex;
    max-width: 100%;
    min-width: 0;
    overflow: auto hidden;
    /* Room for the parts that reach past the line: a tall bracket, the foot of a fraction. */
    padding-block: 1px;
  }
</style>
