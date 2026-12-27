<script lang="ts">
  // An expression in typeset form, made to fit its place: it breaks before a sign, then the terms
  // under a root and the arguments of a function stand one below the other, then it scrolls
  // sideways in its own box.
  import { sheetFile } from '@gmid/mostab-core';
  import { flushSync } from 'svelte';
  import { equationHtml } from './mathml';

  let {
    expr,
    title = sheetFile.withDots(expr),
    hasList,
  }: {
    expr: string;
    /** What stands in the tooltip: the expression as a sheet writes it. */
    title?: string;
    /** Whether a name opens a list (Listed.svelte). It then has a dotted underline. */
    hasList?: (name: string) => boolean;
  } = $props();

  let box = $state<HTMLElement>();
  let stack = $state(0);
  // Whether the equation is too long for one line of its first place. The row around it can then
  // give it a line of its own (`.long`).
  let long = $state(false);
  let scrolls = $state(false);
  const drawn = (level: number): string => equationHtml(expr, level, hasList);
  const html = $derived(drawn(stack));

  // Both boxes are watched: the place can grow while the equation keeps its width, and the text
  // size can change while the place keeps its own. The fit waits for the next frame, because a
  // change of size inside the observer's callback is reported as an error of the page.
  $effect(() => {
    void expr;
    const el = box;
    const place = placeOf(el);
    if (!el || !place) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fit(el));
    });
    observer.observe(el);
    observer.observe(place);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  /** The box around an element. One with `display: contents` has no size of its own. */
  function placeOf(el: Element | undefined): Element | undefined {
    const parent = el?.parentElement ?? undefined;
    return parent && getComputedStyle(parent).display === 'contents' ? placeOf(parent) : parent;
  }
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
  tabindex={scrolls ? 0 : undefined}>{@html html}</span
>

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
