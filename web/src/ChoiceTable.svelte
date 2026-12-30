<script lang="ts">
  // The choices of the designer, one per row: the value, the feasible range with the requirement that
  // sets each end, and how many percent each requirement moves for 1 % more and for 1 % less. The lengths
  // have a group of rows of their own, where L goes to the next longer and the next shorter length in the
  // table. The rows of each group are ranked by one requirement, at first the one that the line under the
  // title names. A narrow table gives each choice three lines, with the changes of the ranked requirement
  // only.
  import {
    addressOf,
    feasibleText,
    finds,
    lengthText,
    nearText,
    paramLabelOf,
    SIDES,
    WITHHELD_NAME,
    type LinedSheet,
    type SheetVar,
    type sheetFile,
  } from '@gmid/mostab-core';
  import ChangeNumber from './ChangeNumber.svelte';
  import {
    changeIn,
    checkIn,
    IF_MOVES,
    inGroups,
    spokenChange,
    stepOf,
    type Group,
  } from './changes';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { spokenRange } from './choicerange';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import FeasibleBar from './FeasibleBar.svelte';
  import NearRange from './NearRange.svelte';
  import FileMessage from './FileMessage.svelte';
  import type { Message } from './filefields';
  import { MARKS } from './filerows';
  import RangeLimit, { type LimitOpeners } from './RangeLimit.svelte';
  import ValueField from './ValueField.svelte';
  import type { CheckMark } from './verdict';
  import Why from './Why.svelte';

  let {
    doc,
    choices,
    isLength,
    host,
    checks,
    several,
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
    /** The requirements that have a column, the one to rank by at the front. */
    checks: readonly Column[];
    /** Whether the sheet is checked at several conditions. */
    several: boolean;
    /** The value of a choice in the design on the screen, found or typed. */
    valueOf: (p: SheetVar) => number;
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
  } & LimitOpeners = $props();

  interface Column {
    /** The key of its changes. */
    readonly id: string;
    readonly name: string;
    /** Its name with the place where it is read. */
    readonly title: string;
    /** The condition where it is read, where there are several. */
    readonly corner?: string;
    /** The mark of a requirement that is missed there. */
    readonly miss?: CheckMark;
  }

  let picked = $state<string>();
  const rankedBy = $derived(checks.find((c) => c.id === picked) ?? checks[0]);
  const ranked = $derived(rankedBy?.id);

  const rows = $derived(new Map((host.rows ?? []).map((r) => [r.param, r])));
  const recordOf = (name: string, id: string) => checkIn(rows.get(name), id);
  /** Whether nothing gives a range for a choice. */
  const noRange = (name: string): boolean => host.searched?.has(name) === false;
  /** The choices whose range can still be calculated. */
  const left = $derived(
    choices.map((p) => p.name).filter((n) => !noRange(n) && host.range(n) === undefined),
  );

  /** The groups of rows, each by the larger change of the ranked requirement. When the design
   *  fails and every range is known, the choices that can repair it alone come first, then those where
   *  two limits cross, because the gap shows how close they come. Without a requirement no change
   *  stands here, and there is one group. */
  const groups = $derived.by((): Group<SheetVar>[] => {
    const size = (name: string, kind: Group<SheetVar>['kind']): number => {
      const record = ranked === undefined ? undefined : recordOf(name, ranked);
      return Math.max(...SIDES.map((side) => changeIn(record?.[side], kind)?.size ?? -1));
    };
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
</script>

<!-- What the changes of a group of rows are for. A narrow table shows one change, so it names its
  requirement. -->
{#snippet movesHead(kind: Group<SheetVar>['kind'])}
  <span class="head"
    ><b>{IF_MOVES[kind]}</b>
    <span class="wide"
      >each result{several ? ' at its worst corner' : ''} changes by, in&nbsp;%</span
    ><span class="narrow"
      >the {rankedBy?.name}{rankedBy?.corner ? ` at ${rankedBy.corner}` : ''} changes by, in&nbsp;%</span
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
          {#if checks.length}<th colspan={checks.length + 1} class="l changes" scope="colgroup"
              ><select
                aria-label="the requirement to rank by"
                value={ranked}
                onchange={(e) => (picked = e.currentTarget.value)}
                >{#each checks as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select
              >{@render movesHead(groups[0]?.kind ?? 'step')}</th
            >{/if}
        </tr>
        <tr class="heads">
          <th class="l" scope="col">Choice</th>
          <th scope="col">Value</th>
          <td colspan="4"></td>
          {#if checks.length}<td></td>{/if}
          {#each checks as c (c.id)}
            <th
              class="n"
              class:on={c.id === ranked}
              class:wraps={c.corner}
              scope="col"
              data-column={c.id}
              ><button
                type="button"
                title={c.title}
                aria-pressed={c.id === ranked}
                onclick={() => (picked = c.id)}
                >{#if c.miss && c.miss !== 'na'}{@const [look, glyph, said] = MARKS[c.miss]}<span
                    class="g {look}"
                    role="img"
                    aria-label={said}>{glyph}</span
                  >{/if}{c.name}</button
              >{#if c.corner}<span class="corner" data-corner>{c.corner}</span>{/if}</th
            >
          {/each}
        </tr>
      </thead>
      {#each groups as { kind, of }, g (kind)}
        <tbody class:outdated={host.outdated} data-group={kind}>
          {#if g > 0}<tr class="top between"
              ><td colspan="6"></td><th
                colspan={checks.length + 1}
                class="l changes"
                scope="rowgroup">{@render movesHead(kind)}</th
              ></tr
            >{/if}
          {#each of as p (p.name)}
            {@const { name } = p}
            {@const label = paramLabelOf(doc, name)}
            {@const range = host.range(name)}
            {@const found = finds(p)}
            {@const value = valueOf(p)}
            {@const text = range
              ? feasibleText(range, p)
              : noRange(name)
                ? 'no range given'
                : undecided
                  ? WITHHELD_NAME
                  : ''}
            {@const near = range ? nearText(range, p) : ''}
            {@const note = noteOf(name)}
            {@const row = rows.get(name)}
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
              <td class="low"><RangeLimit choices={host} {name} side="low" {limitOf} {endOf} /></td>
              <td class="track"
                ><FeasibleBar
                  spoken={spokenRange(label, { text, near }, range, (l) => limitOf(l).name)}
                  {value}
                  typed={!found}
                  isNear={host.isNear}
                  searched={host.searched?.get(name)}
                  {range}
                  ask={host.ready && left.includes(name) ? `find the range of ${label}` : undefined}
                  onAsk={() => host.find([name])}
                /></td
              >
              <td class="high"
                ><RangeLimit choices={host} {name} side="high" {limitOf} {endOf} /></td
              >
              <td
                class="m range"
                class:quiet={!range?.ends && range?.none?.why !== 'conflict'}
                title={range?.none?.why === 'never' || range?.none?.why === 'no-answer'
                  ? 'fails at every value tried'
                  : undefined}
                data-range={addressOf(name)}
                >{text}{#if near}<span class="beside"><NearRange text={near} /></span>{/if}</td
              >
              {#if checks.length}<td class="m steps" data-steps
                  >{#if !row?.error}{#each SIDES as side (side)}{@const step = stepOf(
                        row,
                        side,
                        kind,
                      )}<span class="line" class:words={step.isNone} data-side={side}
                        >{step.text}</span
                      >{/each}{/if}</td
                >{/if}
              {#each checks as c (c.id)}
                {@const record = recordOf(name, c.id)}
                <td class="m n" class:on={c.id === ranked} data-change={c.id}
                  >{#if row?.error}<Why
                      text={whyText(row.error)}
                      about="is {c.name} empty for {label}"
                    />{:else if row}{#each SIDES as side (side)}{@const step = stepOf(
                        row,
                        side,
                        kind,
                      )}{@const change = changeIn(record?.[side], kind)}<span
                        class="line"
                        class:zero={change?.size === 0}
                        data-side={side}
                        >{#if change}<ChangeNumber
                            text={change.text}
                            asked={{ param: name, side, of: { check: c.id } }}
                            label={spokenChange(c.name, change, label, {
                              side,
                              kind,
                              step: step.text,
                            })}
                            line="{name} {side}"
                            column={c.id}
                            isMarked={c.id === ranked}
                            isNext={c.id !== ranked ||
                              (side === 'less' && !!changeIn(record?.more, kind))}
                          />{:else if !step.isNone}<Why
                            text={whyText(record?.[side].why ?? 'No change was calculated.')}
                            about="is {c.name} empty for {step.text} of {label}"
                          />{/if}</span
                      >{/each}{/if}</td
                >
              {/each}
            </tr>
            {#if note}<tr class="note"
                ><td class="l" colspan={checks.length ? 7 + checks.length : 6}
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
  /* The two sides of a choice, one line each. */
  .line {
    display: block;
    height: 1.3em;
    line-height: 1.3;
    white-space: nowrap;
  }
  .steps {
    padding-inline: var(--s-3) var(--s-1);
  }
  /* Where a choice has no step on a side, its words run over the empty cells of the line. */
  .line.words {
    width: 0;
    font: var(--t-row);
    font-size: var(--head);
    line-height: calc(1.3 * var(--row));
    text-align: left;
  }
  .heads > * {
    padding: var(--s-1) 0;
    border-bottom: 1px solid var(--ink);
    font-size: var(--head);
    color: var(--muted);
    white-space: nowrap;
    vertical-align: bottom;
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
  /* Over its corner, the name of a requirement can take two lines. */
  .wraps button {
    line-height: 1.25;
    text-align: right;
    white-space: normal;
  }
  .corner {
    display: block;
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
    min-width: calc(8rem * var(--text-scale));
    padding-right: var(--s-2);
    text-align: left;
    line-height: 1.3;
  }
  .range.quiet {
    color: var(--muted);
  }
  .beside {
    display: block;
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
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s-1);
      min-width: 0;
      padding: 0;
    }
    /* Beside the select, the words take the rest of the width, on more lines where the text is large. */
    .top th.changes {
      flex-wrap: nowrap;
      white-space: normal;
    }
    .top .btn {
      margin-left: var(--s-1);
    }
    .top select {
      display: inline-block;
      flex: none;
      max-width: 9rem;
      height: var(--h-field);
      font: inherit;
      color: var(--ink);
    }
    tbody tr:not(.top) {
      display: grid;
      grid-template:
        'name name value steps change' auto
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
    .steps {
      grid-area: steps;
      font: var(--t-row);
      font-size: var(--head);
      color: var(--muted);
    }
    /* The line of the changes is empty beside them, so they take its width too. */
    .line.words {
      width: auto;
      margin-right: calc(-3.25rem - var(--s-2));
      text-align: right;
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
