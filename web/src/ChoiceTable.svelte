<script lang="ts">
  // The choices of the designer, one per row: the value, the feasible range with the requirement that
  // sets each end, and how many percent each requirement moves for 1 % more. The rows are ranked by
  // one requirement, at first the one that the line under the title names. A narrow table gives each
  // choice three lines, with the change of the ranked requirement only.
  import {
    feasibleText,
    finds,
    lengthText,
    paramLabelOf,
    WITHHELD_NAME,
    type Limit,
    type LinedSheet,
    type SheetDoc,
    type SheetVar,
  } from '@gmid/mostab-core';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import FeasibleBar from './FeasibleBar.svelte';
  import { isRatioZero, signedRatio } from './labels';
  import ValueField from './ValueField.svelte';
  import Why from './Why.svelte';

  /** A limit as the table writes it. */
  interface LimitWords {
    readonly name: string;
    /** What the requirement compares, and where it fails first. */
    readonly title: string;
    /** Opens the requirement in the Design tab, where it has a row or a card there. */
    readonly open?: (e: MouseEvent) => void;
  }

  let {
    doc,
    choices,
    host,
    checks,
    valueOf,
    limitOf,
    whyText,
    notReady,
    undecided,
    onSet,
  }: {
    doc: SheetDoc | LinedSheet;
    choices: readonly SheetVar[];
    host: ChoiceHost;
    /** The requirements that have a column, the one to rank by at the front: the key of its changes,
     *  its name, and its name with the place where it is read. */
    checks: readonly { readonly id: string; readonly name: string; readonly title: string }[];
    /** The value of a choice in the design on the screen, found or typed. */
    valueOf: (p: SheetVar) => number;
    limitOf: (l: Limit) => LimitWords;
    /** Why a choice gives no change, in the words of the sheet. */
    whyText: (why: string) => string;
    /** Why no range can be calculated now. */
    notReady: string;
    /** Whether that is because the verdict is not decided. */
    undecided: boolean;
    onSet: (name: string, value: number) => void;
  } = $props();

  let picked = $state<string>();
  const ranked = $derived(checks.find((c) => c.id === picked)?.id ?? checks[0]?.id);

  const rows = $derived(new Map((host.rows ?? []).map((r) => [r.param, r])));
  const changeOf = (name: string, id: string) => rows.get(name)?.checks.find((c) => c.id === id);
  /** Whether nothing gives a range for a choice. */
  const noRange = (name: string): boolean => host.searched?.has(name) === false;
  /** The choices whose range can still be calculated. */
  const left = $derived(
    choices.map((p) => p.name).filter((n) => !noRange(n) && host.range(n) === undefined),
  );

  /** The rows by the size of the change of the ranked requirement. When the design fails and every
   *  range is known, the choices that can repair it alone come first, then those where two limits
   *  cross, because the gap shows how close they come. */
  const order = $derived.by(() => {
    const size = (name: string): number => {
      const v = ranked === undefined ? undefined : changeOf(name, ranked)?.relPerPct;
      return v === undefined ? -1 : isRatioZero(v) ? 0 : Math.abs(v);
    };
    const fails = !left.length && choices.some((p) => host.range(p.name)?.none);
    const group = (name: string): number => {
      const r = host.range(name);
      return !fails || r?.ends ? 0 : r?.none?.why === 'conflict' ? 1 : r?.none ? 2 : 3;
    };
    return [...choices].sort(
      (a, b) => group(a.name) - group(b.name) || size(b.name) - size(a.name),
    );
  });

  /** The limits of a range, on the side where each one stands. */
  function limitsOf(name: string): { low?: Limit; high?: Limit } {
    const { ends, none } = host.range(name) ?? {};
    if (ends) return { low: ends[0].by, high: ends[1].by };
    if (none?.why === 'conflict') return { low: none.far, high: none.near };
    return none && 'by' in none ? { low: none.by } : {};
  }

  /** The limit whose words a tap opened: a device without a pointer shows no tooltip. */
  let tapped = $state<string>();
  const isTouch = (): boolean => matchMedia('(hover: none)').matches;
</script>

<svelte:window
  onpointerdown={(e) => {
    if (!(e.target as Element | null)?.closest?.('[data-limit]')) tapped = undefined;
  }}
/>

{#snippet limit(name: string, side: 'low' | 'high', l: Limit | undefined)}
  {#if l}
    {@const words = limitOf(l)}
    {@const key = `${name}:${side}`}
    <span class="lim" data-limit={side}
      >{#if words.open}<button
          type="button"
          title={words.title}
          aria-expanded={tapped === key ? true : undefined}
          onclick={(e) => {
            if (isTouch()) tapped = tapped === key ? undefined : key;
            else words.open?.(e);
          }}>{words.name}</button
        >{:else}<span title={words.title}>{words.name}</span>{/if}{#if tapped === key}<button
          type="button"
          class="tip"
          data-limit-words
          onclick={words.open}>{words.title}</button
        >{/if}</span
    >
  {/if}
{/snippet}

<div class="choices" data-choices>
  <div class="scroll">
    <table>
      <thead>
        <tr class="top">
          <td colspan="2"></td>
          <th colspan="4" class="l" scope="colgroup"
            ><b>Feasible range</b> · others fixed{#if host.finding || left.length}<button
                type="button"
                class="btn"
                data-find-ranges
                title={CONTROL_HELP.findRanges}
                use:disabledWhy={{ reason: host.ready ? null : notReady, inline: true }}
                onclick={() =>
                  host.finding
                    ? host.stop()
                    : host.find(order.map((p) => p.name).filter((n) => left.includes(n)))}
                >{host.finding ? 'Stop' : 'Find ranges'}</button
              >{/if}</th
          >
          {#if checks.length}<th colspan={checks.length} class="l changes" scope="colgroup"
              ><b><span class="wide">Change in&nbsp;</span>% for +1&nbsp;%</b><select
                aria-label="the requirement to rank by"
                value={ranked}
                onchange={(e) => (picked = e.currentTarget.value)}
                >{#each checks as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select
              ></th
            >{/if}
        </tr>
        <tr class="heads">
          <th class="l" scope="col">Choice</th>
          <th scope="col">Value</th>
          <td colspan="4"></td>
          {#each checks as c (c.id)}
            <th class="n" class:on={c.id === ranked} scope="col" data-column={c.id}
              ><button
                type="button"
                title={c.title}
                aria-pressed={c.id === ranked}
                onclick={() => (picked = c.id)}>{c.name}</button
              ></th
            >
          {/each}
        </tr>
      </thead>
      <tbody class:outdated={host.outdated}>
        {#each order as p (p.name)}
          {@const { name } = p}
          {@const label = paramLabelOf(doc, name)}
          {@const range = host.range(name)}
          {@const { low, high } = limitsOf(name)}
          {@const found = finds(p)}
          {@const value = valueOf(p)}
          {@const text = range
            ? feasibleText(range, p)
            : noRange(name)
              ? 'no range given'
              : undecided
                ? WITHHELD_NAME
                : ''}
          <tr data-choice={name}>
            <th class="l name" scope="row">{label}</th>
            <td class="value"
              ><span class="fld" class:solved={found}
                ><ValueField
                  {value}
                  unit={p.unit}
                  display={p.displayUnit}
                  withUnit
                  text={found
                    ? Number.isFinite(value)
                      ? lengthText(value).replace(/\u00a0/g, ' ')
                      : '—'
                    : undefined}
                  readonly={found}
                  tabindex={found ? -1 : undefined}
                  title={found ? CONTROL_HELP.foundLength : undefined}
                  aria-label={label}
                  onSet={(v) => onSet(name, v)}
                /></span
              ></td
            >
            <td class="low">{@render limit(name, 'low', low)}</td>
            <td class="track"
              ><FeasibleBar
                spoken={[
                  label,
                  text.replace(/\u00a0/g, ' ') || `range ${WITHHELD_NAME}`,
                  ...(low ? [`${range?.ends ? 'from ' : ''}${limitOf(low).name}`] : []),
                  ...(high ? [`${range?.ends ? 'up to ' : ''}${limitOf(high).name}`] : []),
                ].join(', ')}
                {value}
                typed={!found}
                searched={host.searched?.get(name)}
                {range}
                ask={host.ready && left.includes(name) ? `find the range of ${label}` : undefined}
                onAsk={() => host.find([name])}
              /></td
            >
            <td class="high">{@render limit(name, 'high', high)}</td>
            <td
              class="m range"
              class:quiet={!range?.ends && range?.none?.why !== 'conflict'}
              title={range?.none?.why === 'never' || range?.none?.why === 'no-answer'
                ? 'fails at every value tried'
                : undefined}
              data-range={name}>{text}</td
            >
            {#each checks as c (c.id)}
              {@const change = changeOf(name, c.id)}
              {@const v = change?.relPerPct}
              <td
                class="m n"
                class:on={c.id === ranked}
                class:zero={v !== undefined && isRatioZero(v)}
                data-change={c.id}
                >{#if v !== undefined}{signedRatio(v)}{:else if rows.has(name)}<Why
                    text={whyText(
                      change?.why ?? rows.get(name)?.error ?? 'No change was calculated.',
                    )}
                    about="is {c.name} empty for {label}"
                  />{/if}</td
              >
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  .choices {
    container-type: inline-size;
    min-width: 0;
    font: var(--t-row);
    font-size: var(--row);
  }
  /* A table wider than its panel scrolls in its own box, so the page never scrolls sideways. */
  .scroll {
    overflow-x: auto;
    max-width: 100%;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 0;
    text-align: right;
    font-weight: 400;
  }
  .l {
    text-align: left;
  }
  .m {
    font: var(--t-value);
    font-size: var(--row);
  }
  .top th {
    padding: var(--s-1) var(--s-3) var(--s-1) 0;
    font-size: var(--head);
    color: var(--muted);
    white-space: nowrap;
  }
  .top b {
    font-weight: 600;
    color: var(--ink);
  }
  .top .btn {
    margin-left: var(--s-3);
  }
  .top select {
    display: none;
  }
  .top th.changes {
    padding-left: var(--s-3);
  }
  .heads > * {
    padding: var(--s-1) 0;
    border-bottom: 1px solid var(--ink);
    font-size: var(--head);
    color: var(--muted);
    white-space: nowrap;
  }
  .heads button,
  .lim button {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .heads button:hover,
  .lim button:hover {
    text-decoration: underline;
  }
  .heads .on button {
    font-weight: 600;
    color: var(--ink);
  }
  .n {
    padding-inline: var(--s-3) var(--s-2) !important;
    white-space: nowrap;
  }
  .on {
    background: var(--tint);
  }
  tbody tr > * {
    /* The height of two lines of a limit, so a row keeps its height when its range comes. */
    height: 2.5rem;
    border-bottom: 1px solid var(--rule);
  }
  .name {
    padding-right: var(--s-3);
    white-space: nowrap;
  }
  .value .fld :global(input) {
    width: 5.5rem;
    font-size: var(--row);
    text-align: right;
  }
  .low,
  .high {
    min-width: 7rem;
    padding: 0 var(--s-1) 0 var(--s-3);
    font-size: var(--head);
    line-height: 1.25;
  }
  .high {
    padding: 0 var(--s-3) 0 var(--s-1);
    text-align: left;
  }
  .lim {
    position: relative;
  }
  .lim button:not(.tip) {
    text-align: inherit;
  }
  .lim > span {
    color: var(--muted);
  }
  .lim .tip {
    position: absolute;
    z-index: 2;
    top: 100%;
    left: 0;
    width: max-content;
    max-width: 16rem;
    padding: var(--s-1) var(--s-2);
    border: 1px solid var(--rule);
    border-radius: var(--r-field);
    background: var(--bg);
    box-shadow: 0 2px 8px var(--shadow);
    text-align: left;
  }
  .high .lim .tip {
    left: auto;
    right: 0;
  }
  /* The bar takes what the other columns leave. */
  .track {
    width: 100%;
    min-width: 8rem;
  }
  .range {
    min-width: 11rem;
    padding-right: var(--s-2);
    text-align: left;
    line-height: 1.3;
  }
  .range.quiet {
    color: var(--muted);
  }
  .zero {
    color: var(--faint);
  }
  /* The changes of the design before the last edit, until the new ones are there. */
  .outdated .n {
    font-style: italic;
    color: var(--muted);
  }

  /* ---------- A narrow table: three lines for each choice */
  @container (max-width: 44rem) {
    table,
    thead,
    tbody {
      display: block;
    }
    .heads,
    .top > td,
    .wide,
    .n:not(.on) {
      display: none;
    }
    .top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--s-1) var(--s-2);
      padding: var(--s-1) 0;
      border-bottom: 1px solid var(--ink);
    }
    .top th,
    .top th.changes {
      display: flex;
      align-items: center;
      gap: var(--s-1);
      padding: 0;
    }
    .top .btn {
      margin-left: var(--s-1);
    }
    .top select {
      display: inline-block;
      max-width: 9rem;
      height: var(--h-field);
      font: inherit;
      color: var(--ink);
    }
    tbody tr {
      display: grid;
      grid-template:
        'name name value change' auto
        'bar bar bar bar' auto
        'low range range high' minmax(1.25rem, auto) / minmax(0, 1fr) auto auto minmax(0, 1fr);
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto minmax(3.5rem, auto);
      align-items: center;
      gap: var(--s-0) var(--s-2);
      padding: var(--s-2) 0;
      border-bottom: 1px solid var(--rule);
    }
    tbody tr > * {
      height: auto;
      width: auto;
      min-width: 0;
      padding: 0 !important;
      border: 0;
    }
    .name {
      grid-area: name;
    }
    .value {
      grid-area: value;
    }
    .n.on {
      grid-area: change;
      background: none;
    }
    .track {
      grid-area: bar;
      margin-inline: -0.25rem;
    }
    .low {
      grid-area: low;
      text-align: left;
    }
    .range {
      grid-area: range;
      text-align: center;
    }
    .high {
      grid-area: high;
      text-align: right;
    }
  }
</style>
