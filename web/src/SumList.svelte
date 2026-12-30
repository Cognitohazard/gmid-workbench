<script lang="ts" module>
  /** Closes the list that is open, because only one is at a time. */
  let closeOpen: (() => void) | undefined;
</script>

<script lang="ts">
  // A small list that opens under a name or a number: what it is about with its number, the equations behind
  // the number, one row for each part, and sentences such as what a number marked ≈ rests on. It stands
  // in the top layer, so no panel cuts it off. Escape and a press outside it close it.
  import Equation from './Equation.svelte';
  import { placeUnder } from './popover';
  import type { SumLink, SumList, SumName } from './sumlist';

  let {
    list,
    anchor,
    label,
    onClose,
    onEnter,
    onLeave,
  }: {
    list: SumList;
    /** The word or the number that it opens under. */
    anchor: HTMLElement;
    label: string;
    onClose: () => void;
    /** The pointer comes onto the list, or leaves it. */
    onEnter?: () => void;
    onLeave?: () => void;
  } = $props();

  let box = $state<HTMLElement>();

  /** Puts the text of the list under the word, so the two start at one place. */
  function place(): void {
    if (!box) return;
    const at = anchor.getBoundingClientRect();
    const isSeen = anchor.isConnected && at.bottom > 0 && at.top < window.innerHeight;
    if (isSeen) placeUnder(box, anchor, at.left - parseFloat(getComputedStyle(box).paddingLeft));
    else onClose();
  }

  $effect(() => {
    const close = (): void => onClose();
    closeOpen?.();
    closeOpen = close;
    box?.showPopover();
    return () => {
      if (closeOpen === close) closeOpen = undefined;
    };
  });
  // A new number can change the size of the list, and so does its equation when it takes several lines.
  // The list moves in the next frame, because a change of size inside the observer's callback is reported
  // as an error of the page.
  $effect(() => {
    if (!box) return;
    place();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    });
    observer.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    // The focus goes back to the number from a link of the list.
    if (box?.contains(document.activeElement)) anchor.focus();
    onClose();
  }
  function onDown({ target }: PointerEvent): void {
    if (!box?.contains(target as Node) && !anchor.contains(target as Node)) onClose();
  }
  function go(e: MouseEvent, { open }: SumLink): void {
    onClose();
    open(e);
  }
</script>

<svelte:window
  onkeydowncapture={onKey}
  onpointerdowncapture={onDown}
  onscrollcapture={place}
  onresize={place}
/>

{#snippet named(html: string, wordsHtml: string | undefined)}{@html html}{#if wordsHtml}<span
      class="words">{@html ` ${wordsHtml}`}</span
    >{/if}{/snippet}
{#snippet words(
  cell: string | SumLink | SumName,
)}{#if typeof cell === 'string'}{@html cell}{:else if 'wordsHtml' in cell}{@render named(
      cell.html,
      cell.wordsHtml,
    )}{:else}{@const { beforeHtml, restHtml } = cell}{#if beforeHtml}{@html beforeHtml}{/if}<button
      type="button"
      class="link"
      onclick={(e) => go(e, cell)}>{@html cell.html}</button
    >{#if restHtml}{#if beforeHtml === undefined}&nbsp;{/if}{@html restHtml}{/if}{#if cell.next}{@render words(
        cell.next,
      )}{/if}{/if}{/snippet}

<!-- What the list stands in can open on a click, and a click on the list is not for it. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div
  class="box"
  class:wide={list.headsHtml}
  popover="manual"
  role="group"
  aria-label={label}
  bind:this={box}
  onclick={(e) => e.stopPropagation()}
  onpointerenter={onEnter}
  onpointerleave={onLeave}
>
  <table class="head">
    <tbody>
      <tr>
        <th scope="col">{@render named(list.nameHtml, list.wordsHtml)}</th>
        {#if list.totalHtml !== undefined}<td class="number">{@html list.totalHtml}</td>{/if}
      </tr>
    </tbody>
  </table>
  {#if list.sentenceHtml !== undefined}<p class="sentence">{@html list.sentenceHtml}</p>{/if}
  {#if list.equations?.length}
    <div class="equations">
      {#each list.equations as expr (expr)}<div><Equation {expr} title="" /></div>{/each}
    </div>
  {/if}
  {#if list.isWaiting}
    <div class="waits" role="status" aria-label="calculating">
      {#each { length: 3 }, i (i)}<span class="hatch"></span>{/each}
    </div>
  {/if}
  {#if list.rows.length}
    <table class="parts" class:headed={list.headsHtml}>
      {#if list.headsHtml}
        <thead>
          <tr
            >{#each list.headsHtml as html, k (k)}{#if html}<th scope="col">{@html html}</th
                >{:else}<td></td>{/if}{/each}</tr
          >
        </thead>
      {/if}
      <tbody>
        {#each list.rows as cells, i (i)}
          <tr class:under={list.under?.has(i)}>
            {#each list.columns as column, k (k)}
              {#if column === 'name'}<th scope="row">{@render words(cells[k])}</th>
              {:else}<td class={column}>{@render words(cells[k])}</td>{/if}
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {#each list.notes as { html, isNear } (html)}<p class:near={isNear}>{@html html}</p>{/each}
  {#if list.link}<p>{@render words(list.link)}</p>{/if}
</div>

<style>
  /* `inset: auto` takes the place of the margins that center a popover in the window. The width follows from the
     text alone, because it would otherwise depend on where the list stands. */
  .box {
    position: fixed;
    inset: auto;
    box-sizing: border-box;
    width: max-content;
    max-width: min(32rem, 100vw - var(--s-2));
    max-height: calc(100dvh - var(--s-2));
    margin: 0;
    padding: var(--s-1) var(--s-3) var(--s-2);
    overflow: hidden auto;
    font: var(--t-row);
    text-align: left;
    white-space: normal;
    cursor: auto;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 16px var(--shadow);
  }
  .box.wide {
    max-width: min(44rem, 100vw - var(--s-2));
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  .head {
    border-bottom: 1px solid var(--ink);
  }
  tr + tr:not(.under),
  .equations + .parts,
  .sentence + :is(.equations, .parts),
  p {
    border-top: 1px solid var(--rule);
  }
  .head + p {
    border-top: 0;
  }
  .equations {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-5);
    padding: var(--s-1) 0;
    /* A tall equation scrolls here, so that the rows below it stay on the screen. */
    max-height: 14rem;
    overflow-y: auto;
  }
  .equations > div {
    min-width: 0;
    max-width: 100%;
  }
  .waits {
    display: grid;
    gap: var(--s-2);
    padding: var(--s-2) 0 var(--s-1);
  }
  .waits .hatch {
    width: 100%;
  }
  th,
  td {
    padding: var(--s-1) var(--s-4) var(--s-1) 0;
    text-align: left;
    vertical-align: baseline;
  }
  th {
    font-weight: 600;
  }
  .words {
    margin-left: var(--s-1);
    font-weight: 400;
    color: var(--muted);
  }
  /* The names and the sums keep their width, and the words take several lines. */
  .parts th,
  td.sum {
    white-space: nowrap;
  }
  .parts th:not(:last-child) {
    width: 1px;
  }
  .number {
    padding-right: 0;
    font: var(--t-value);
    text-align: right;
    white-space: nowrap;
  }
  /* With heads, the numbers keep the width of their columns, and a long name takes several lines. */
  .headed tbody th:not(:last-child) {
    width: auto;
    padding-right: 0;
    white-space: normal;
  }
  .headed thead th {
    padding: var(--s-1) 0 0 var(--s-3);
    font-size: var(--head);
    font-weight: 400;
    text-align: right;
    color: var(--muted);
  }
  .headed .number {
    padding-left: var(--s-3);
  }
  .under > * {
    color: var(--muted);
  }
  .under th {
    padding-left: var(--s-3);
    font-weight: 400;
  }
  p {
    margin: 0;
    padding: var(--s-1) 0;
    color: var(--muted);
  }
  .sentence {
    color: var(--ink);
  }
  p.near,
  td :global(.near) {
    color: var(--near);
  }
  .link {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 0.3em;
  }
  @media (max-width: 600px) {
    .headed thead th {
      white-space: normal;
    }
  }
</style>
