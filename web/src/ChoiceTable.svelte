<script lang="ts">
  // The choices of the designer, one per row: the value, the feasible range with the requirement that
  // sets each end, and how many percent each requirement moves for 1 % more. The lengths have a group of
  // rows of their own, where L rises to the next length in the table. The rows of each group are ranked by
  // one requirement, at first the one that the line under the title names. A narrow table gives each
  // choice three lines, with the change of the ranked requirement only.
  import {
    addressOf,
    feasibleText,
    finds,
    lengthText,
    paramLabelOf,
    WITHHELD_NAME,
    type FeasibleRange,
    type Limit,
    type LinedSheet,
    type SheetVar,
    type sheetFile,
  } from '@gmid/mostab-core';
  import { changeIn, IF_RISES, inGroups, nextText, type Group } from './changes';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { END_WORDS, limitsOf, spokenRange } from './choicerange';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import FeasibleBar from './FeasibleBar.svelte';
  import FileMessage from './FileMessage.svelte';
  import type { Message } from './filefields';
  import LimitName, { type LimitWords } from './LimitName.svelte';
  import ValueField from './ValueField.svelte';
  import Why from './Why.svelte';

  let {
    doc,
    choices,
    isLength,
    host,
    checks,
    valueOf,
    limitOf,
    endOf,
    whyText,
    notReady,
    undecided,
    onSet,
    noteOf,
    onMake,
  }: {
    doc: LinedSheet;
    choices: readonly SheetVar[];
    /** Whether a transistor has the choice of that name as its length. */
    isLength: (name: string) => boolean;
    host: ChoiceHost;
    /** The requirements that have a column, the one to rank by at the front: the key of its changes,
     *  its name, and its name with the place where it is read. */
    checks: readonly { readonly id: string; readonly name: string; readonly title: string }[];
    /** The value of a choice in the design on the screen, found or typed. */
    valueOf: (p: SheetVar) => number;
    /** A requirement that ends a range, in words. `next` is the length beyond that end, where the choice
     *  is a length. */
    limitOf: (l: Limit, next?: number) => LimitWords;
    /** Goes to the field of an end of the range that the designer typed, where it has one. */
    endOf?: (name: string, end: 'min' | 'max') => (() => void) | undefined;
    /** Why a choice gives no change, in the words of the sheet. */
    whyText: (why: string) => string;
    /** Why no range can be calculated now. */
    notReady: string;
    /** Whether that is because the verdict is not decided. */
    undecided: boolean;
    onSet: (name: string, value: number) => void;
    /** What the designer should know about the typed value of a choice, with what the buttons change. */
    noteOf: (name: string) => Message | undefined;
    onMake: (change: sheetFile.Change) => void;
  } = $props();

  let picked = $state<string>();
  const rankedBy = $derived(checks.find((c) => c.id === picked) ?? checks[0]);
  const ranked = $derived(rankedBy?.id);

  const rows = $derived(new Map((host.rows ?? []).map((r) => [r.param, r])));
  const recordOf = (name: string, id: string) => rows.get(name)?.checks.find((c) => c.id === id);
  /** Whether nothing gives a range for a choice. */
  const noRange = (name: string): boolean => host.searched?.has(name) === false;
  /** The choices whose range can still be calculated. */
  const left = $derived(
    choices.map((p) => p.name).filter((n) => !noRange(n) && host.range(n) === undefined),
  );

  /** The groups of rows, each by the size of the change of the ranked requirement. When the design
   *  fails and every range is known, the choices that can repair it alone come first, then those where
   *  two limits cross, because the gap shows how close they come. Without a requirement no change
   *  stands here, and there is one group. */
  const groups = $derived.by((): Group<SheetVar>[] => {
    const size = (name: string, kind: Group<SheetVar>['kind']): number =>
      (ranked === undefined ? undefined : changeIn(recordOf(name, ranked), kind))?.size ?? -1;
    const fails = !left.length && choices.some((p) => host.range(p.name)?.none);
    const group = (name: string): number => {
      const r = host.range(name);
      return !fails || r?.ends ? 0 : r?.none?.why === 'conflict' ? 1 : r?.none ? 2 : 3;
    };
    return inGroups(choices, (p) => checks.length > 0 && isLength(p.name)).map(({ kind, of }) => ({
      kind,
      of: of.toSorted(
        (a, b) => group(a.name) - group(b.name) || size(b.name, kind) - size(a.name, kind),
      ),
    }));
  });
  const order = $derived(groups.flatMap((g) => g.of));
  /** Whether a column names the next length. */
  const hasNext = $derived(groups.some((g) => g.kind === 'length'));
</script>

{#snippet limit(
  name: string,
  side: 'low' | 'high',
  l: Limit | undefined,
  range: FeasibleRange | undefined,
)}
  {@const k = side === 'low' ? 0 : 1}
  {@const next = range?.searched?.lengths && range.ends?.[k].fails}
  {@const isEnd = range?.ends && host.searched?.get(name)?.ends[k] === 'range'}
  {@const open = isEnd ? endOf?.(name, k ? 'max' : 'min') : undefined}
  {#if l}<LimitName words={limitOf(l, next)} {side} />{:else if open}<LimitName
      words={{ name: END_WORDS.range, title: 'Change this end of the range', open }}
      {side}
    />{/if}
{/snippet}

<!-- What the changes of a group of rows are for. A narrow table shows one change, so it names its
  requirement. -->
{#snippet riseHead(kind: Group<SheetVar>['kind'])}
  <span class="head"
    ><b>{IF_RISES[kind]}</b>
    <span class="wide">each result changes by, in&nbsp;%</span><span class="narrow"
      >the {rankedBy?.name} changes by, in&nbsp;%</span
    ></span
  >
{/snippet}

<div class="choices" data-choices>
  <div class="scroll">
    <table>
      <thead>
        <tr class="top">
          <td colspan="2"></td>
          <th colspan="4" class="l" scope="colgroup"
            ><span class="head"
              ><b>Feasible range</b> <span>the other choices stay fixed</span></span
            >{#if host.finding || left.length}<button
                type="button"
                class="btn"
                data-find-ranges
                title={CONTROL_HELP.findRanges}
                use:disabledWhy={{ reason: host.ready ? null : notReady, inline: true }}
                onclick={() =>
                  host.finding
                    ? host.stop()
                    : host.find(order.map((p) => p.name).filter((n) => left.includes(n)))}
                >{host.finding ? 'Stop' : 'Find how far each can go'}</button
              >{/if}</th
          >
          {#if hasNext}<td></td>{/if}
          {#if checks.length}<th colspan={checks.length} class="l changes" scope="colgroup"
              ><select
                aria-label="the requirement to rank by"
                value={ranked}
                onchange={(e) => (picked = e.currentTarget.value)}
                >{#each checks as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select
              >{@render riseHead(groups[0]?.kind ?? 'step')}</th
            >{/if}
        </tr>
        <tr class="heads">
          <th class="l" scope="col">Choice</th>
          <th scope="col">Value</th>
          <td colspan="4"></td>
          {#if groups[0]?.kind === 'length'}<th class="next" scope="col">next L</th
            >{:else if hasNext}<td></td>{/if}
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
      {#each groups as { kind, of }, g (kind)}
        <tbody class:outdated={host.outdated} data-group={kind}>
          {#if g > 0}<tr class="top between"
              ><td colspan="6"></td><th class="next" scope="col">next L</th><th
                colspan={checks.length}
                class="l changes"
                scope="rowgroup">{@render riseHead(kind)}</th
              ></tr
            >{/if}
          {#each of as p (p.name)}
            {@const { name } = p}
            {@const label = paramLabelOf(doc, name)}
            {@const range = host.range(name)}
            {@const { low, high } = limitsOf(range)}
            {@const found = finds(p)}
            {@const value = valueOf(p)}
            {@const text = range
              ? feasibleText(range, p)
              : noRange(name)
                ? 'no range given'
                : undecided
                  ? WITHHELD_NAME
                  : ''}
            {@const note = noteOf(name)}
            {@const next = rows.get(name)?.next}
            <tr data-choice={addressOf(name)} class:noted={note}>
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
              <td class="low">{@render limit(name, 'low', low, range)}</td>
              <td class="track"
                ><FeasibleBar
                  spoken={spokenRange(label, text, range, (l) => limitOf(l).name)}
                  {value}
                  typed={!found}
                  searched={host.searched?.get(name)}
                  {range}
                  ask={host.ready && left.includes(name) ? `find the range of ${label}` : undefined}
                  onAsk={() => host.find([name])}
                /></td
              >
              <td class="high">{@render limit(name, 'high', high, range)}</td>
              <td
                class="m range"
                class:short={hasNext}
                class:quiet={!range?.ends && range?.none?.why !== 'conflict'}
                title={range?.none?.why === 'never' || range?.none?.why === 'no-answer'
                  ? 'fails at every value tried'
                  : undefined}
                data-range={addressOf(name)}>{text}</td
              >
              {#if hasNext}<td class="next" class:m={typeof next === 'number'} data-next-length
                  >{#if next !== undefined}{#if typeof next === 'number'}<span class="narrow"
                        >at&nbsp;</span
                      >{/if}{nextText(next)}{/if}</td
                >{/if}
              {#each checks as c (c.id)}
                {@const record = recordOf(name, c.id)}
                {@const change = changeIn(record, kind)}
                <td
                  class="m n"
                  class:on={c.id === ranked}
                  class:zero={change?.size === 0}
                  data-change={c.id}
                  >{#if change}{change.text}{:else if rows.has(name) && typeof next !== 'string'}<Why
                      text={whyText(
                        record?.why ?? rows.get(name)?.error ?? 'No change was calculated.',
                      )}
                      about="is {c.name} empty for {label}"
                    />{/if}</td
                >
              {/each}
            </tr>
            {#if note}<tr class="note"
                ><td class="l" colspan={(hasNext ? 7 : 6) + checks.length}
                  ><FileMessage message={note} isNote {onMake} /></td
                ></tr
              >{/if}
          {/each}
        </tbody>
      {/each}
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
  .head {
    display: inline-block;
  }
  .head b {
    display: block;
    font-weight: 600;
    color: var(--ink);
  }
  .narrow {
    display: none;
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
  /* The heading between the two groups stands closer to the rows below it. */
  .top.between > * {
    padding-top: var(--s-4);
    border-bottom: 0;
    vertical-align: bottom;
  }
  .next,
  .top .next,
  .heads .next {
    padding-right: var(--s-1);
    font-size: var(--head);
    color: var(--muted);
  }
  /* The words where no length follows take two lines. */
  td.next {
    min-width: 4.25rem;
    line-height: 1.25;
  }
  td.next.m {
    min-width: 0;
    font-size: var(--row);
    color: var(--ink);
    white-space: nowrap;
  }
  .heads > * {
    padding: var(--s-1) 0;
    border-bottom: 1px solid var(--ink);
    font-size: var(--head);
    color: var(--muted);
    white-space: nowrap;
  }
  .heads button {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .heads button:hover {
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
  /* A note belongs to the row above it. */
  .noted > *,
  .note > td {
    border-bottom: 0;
  }
  .note > td {
    height: auto;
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
  /* The next length stands beside it. */
  .range.short {
    min-width: 8rem;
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
    .top > .next,
    .wide,
    .n:not(.on),
    td.next:empty {
      display: none;
    }
    .narrow {
      display: inline;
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
    tbody tr:not(.top) {
      display: grid;
      grid-template:
        'name name value next change' auto
        'bar bar bar bar bar' auto
        'low range range high high' minmax(1.25rem, auto) /
        minmax(0, 1fr) minmax(0, 1fr) auto minmax(4.25rem, auto) minmax(3.25rem, auto);
      align-items: center;
      gap: var(--s-0) var(--s-2);
      padding: var(--s-2) 0;
      border-bottom: 1px solid var(--rule);
    }
    tbody tr:not(.top) > * {
      height: auto;
      width: auto;
      min-width: 0;
      padding: 0 !important;
      border: 0;
    }
    tbody tr.noted {
      padding-bottom: 0;
      border-bottom: 0;
    }
    tbody tr.note {
      display: block;
      padding-top: 0;
    }
    .note > td {
      display: block;
      border-bottom: 0;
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
    td.next,
    td.next.m {
      grid-area: next;
      font: var(--t-row);
      font-size: var(--head);
      color: var(--muted);
    }
    /* Where no length follows, there is no change beside the words. */
    td.next:not(.m) {
      grid-column-end: change-end;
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
