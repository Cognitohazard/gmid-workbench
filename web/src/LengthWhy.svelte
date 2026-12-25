<script lang="ts">
  // Why a length was found, or why none was: the limits on a large bar, what the result claims, what
  // each requirement allows, and the two things the designer can set here. Those are the order of
  // several searches, with the length each other one has meanwhile, and the range of lengths that the
  // designer accepts.
  import {
    allowedRows,
    foundLines,
    lengthText,
    ordinal,
    paramLabel,
    paramLabelOf,
    PREFERRED,
    type FindWords,
    type LengthFound,
    type Line,
    type SheetVar,
  } from '@gmid/mostab-core';
  import { commitEng, fieldText } from './eng';
  import LengthBar from './LengthBar.svelte';
  let {
    param,
    sharedBy,
    found,
    value,
    busy,
    explained,
    order,
    authored,
    words,
    onRange,
    onPlace,
    onStart,
  }: {
    param: SheetVar;
    /** The devices whose length this is. */
    sharedBy: readonly string[];
    /** What the search found; undefined while it runs, or before the reasons were asked for. */
    found: LengthFound | undefined;
    value: number | undefined;
    /** What runs now for this length, where something does. */
    busy: string | undefined;
    /** Whether the reasons are complete. */
    explained: boolean;
    order: readonly string[];
    /** The params as the sheet holds them, with the typed value of each length. */
    authored: readonly SheetVar[];
    words: FindWords;
    onRange: (range: { min?: number; max?: number }) => void;
    onPlace: (at: number) => void;
    onStart: (name: string, value: number) => void;
  } = $props();

  const label = $derived(paramLabel(param));
  const rows = $derived(found ? allowedRows(found, words) : []);
  const place = $derived(order.indexOf(param.name));
  /** The lengths found after this one: they have their typed value while it is searched. */
  const later = $derived(
    order.slice(place + 1).flatMap((n) => authored.find((p) => p.name === n) ?? []),
  );
  const table = $derived(found?.range?.table);
  /** The shortest and the longest length that were tried. */
  const ends = $derived([0, -1].map((i) => lengthText(found?.range?.stored.at(i) ?? 0)));
  const field = (v: number | undefined): string => (v === undefined ? '' : fieldText(v, 'm'));
  const setEnd = (end: 'min' | 'max', v: number | null): void => {
    const { [end]: _was, ...rest } = param.range ?? {};
    onRange(v === null ? rest : { ...rest, [end]: v });
  };
</script>

{#snippet words_(l: Line)}
  {#each l as s, k (k)}{s.text}{/each}
{/snippet}

<div class="lwhy" data-length-why={param.name}>
  <p class="head">
    <b>{label}</b> · {PREFERRED[param.prefer ?? 'min']} preferred{sharedBy.length > 1
      ? ` · shared by ${sharedBy.slice(0, -1).join(', ')} and ${sharedBy[sharedBy.length - 1]}`
      : ''}
  </p>
  {#if found}
    {#if found.range}
      <LengthBar
        name={label}
        prefer={param.prefer ?? 'min'}
        {found}
        {value}
        range={undefined}
        {words}
        large
      />
    {/if}
    <div data-found-lines>
      {#each foundLines(found, words) as l, k (k)}<p>{@render words_(l)}</p>{/each}
    </div>
    {#if found.tried.length}
      <p class="note">✓ and ✗ mark the lengths of the table that were tried.</p>
    {/if}
    {#if rows.length}
      <table>
        <thead>
          <tr
            ><th>requirement</th><th>allows</th><th class="n">margin at {ends[0]}</th><th class="n"
              >at {ends[1]}</th
            ></tr
          >
        </thead>
        <tbody>
          {#each rows as r, k (k)}
            <tr data-allowed-row
              ><td>{@render words_(r.name)} <span class="at">{@render words_(r.place)}</span></td
              ><td>{r.allows}</td><td class="n m">{r.margins[0]}</td><td class="n m"
                >{r.margins[1]}</td
              ></tr
            >
          {/each}
        </tbody>
      </table>
    {/if}
  {/if}
  {#if busy}
    <p class="note" data-length-busy>{busy}</p>
  {:else if found && !explained}
    <p class="note" data-length-busy>The other limits are being calculated.</p>
  {/if}
  {#if order.length > 1}
    <div class="set">
      <label
        >Found
        <select
          data-find-place
          value={String(place)}
          onchange={(e) => onPlace(Number(e.currentTarget.value))}
        >
          {#each order as n, i (n)}<option value={String(i)}>{ordinal(i + 1)}</option>{/each}
        </select>
        of {order.length}</label
      >
      {#each later as p (p.name)}
        <label class="fld"
          >with {paramLabel(p)} at
          <input
            type="text"
            spellcheck="false"
            value={field(p.value)}
            data-find-start={p.name}
            onchange={(e) =>
              commitEng(
                e.currentTarget,
                p.value,
                (v) => v != null && onStart(p.name, v),
                false,
                'm',
              )}
          /> m</label
        >
      {/each}
      {#if later.length}
        <span class="note"
          >{paramLabelOf(words.doc, later[0].name)} is found next, with {label} at the length found here.</span
        >
      {/if}
    </div>
  {/if}
  <div class="set">
    <label class="fld"
      >Range from
      <input
        type="text"
        spellcheck="false"
        value={field(param.range?.min)}
        placeholder={field(table?.[0])}
        data-range-end="min"
        onchange={(e) =>
          commitEng(e.currentTarget, param.range?.min, (v) => setEnd('min', v), true, 'm')}
      /></label
    >
    <label class="fld"
      >to
      <input
        type="text"
        spellcheck="false"
        value={field(param.range?.max)}
        placeholder={field(table?.[1])}
        data-range-end="max"
        onchange={(e) =>
          commitEng(e.currentTarget, param.range?.max, (v) => setEnd('max', v), true, 'm')}
      /> m</label
    >
    {#if param.range?.min === undefined && param.range?.max === undefined}
      <span class="note">Until you type a limit, the lengths of the table are the range.</span>
    {/if}
  </div>
</div>

<style>
  .lwhy {
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    background: var(--bg);
    padding: var(--s-2) var(--s-3);
    margin: var(--s-1) 0 var(--s-2);
    font-size: var(--row);
    line-height: 1.5;
  }
  p {
    margin: 0;
  }
  .head {
    font-size: var(--head);
    font-weight: 600;
    color: var(--muted);
    margin-bottom: var(--s-1);
  }
  .head b {
    color: var(--ink);
  }
  .note {
    font-size: var(--note);
    color: var(--faint);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: var(--s-1) 0;
  }
  th {
    text-align: left;
    font-size: var(--head);
    color: var(--muted);
    border-bottom: 1px solid var(--ink);
  }
  td {
    border-bottom: 1px solid var(--rule);
    padding: var(--s-0) var(--s-2) var(--s-0) 0;
    vertical-align: baseline;
  }
  .n {
    text-align: right;
    padding: var(--s-0) 0 var(--s-0) var(--s-2);
    white-space: nowrap;
  }
  th.n {
    white-space: normal;
  }
  .m {
    font-family: var(--mono);
  }
  .at {
    font-size: var(--note);
    color: var(--muted);
  }
  .set {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin-top: var(--s-1);
  }
  .set input::placeholder {
    color: var(--faint);
    opacity: 1;
  }
</style>
