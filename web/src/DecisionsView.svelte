<script lang="ts">
  // How each result of a sheet moves with each choice of the designer: one row for each named result,
  // two columns for each choice, and in each cell the relative change of the row for 1 % more and for 1 %
  // less of the choice (SheetSensitivityResult). The lengths stand after the other choices, with the
  // changes at the next longer and the next shorter length of the table. Every cell is a difference of
  // full evaluations of the design, sized and solved again. A press on a number opens what moves the
  // result (Sensitivity.svelte). A cell with no number opens its reason
  // on a click, so the reason is reachable by keyboard and by touch, not only under a pointer. Rows
  // and columns are named as the sheet panel names them; a click shows the scripting names.
  import {
    addressOf,
    paramLabelOf,
    SIDES,
    sheetFile,
    type LinedSheet,
    type SheetSensitivity,
  } from '@gmid/mostab-core';
  import ChangeNumber from './ChangeNumber.svelte';
  import { changeIn, IF_MOVES, inGroups, spokenChange, stepOf } from './changes';
  import { qLabel, rowLabels } from './labels';
  import Why from './Why.svelte';

  let {
    rows,
    doc,
    isLength,
    at,
    outdated = false,
  }: {
    rows: readonly SheetSensitivity[];
    doc?: LinedSheet;
    /** Whether a transistor has the choice of that name as its length. */
    isLength: (name: string) => boolean;
    /** The condition that the results are read at, where the sheet is checked at several. */
    at?: string;
    /** The rows are of the sheet before its last change, so they show in grey. */
    outdated?: boolean;
  } = $props();

  const { withDots } = sheetFile;
  /** The scripting names, shown in place of the sheet's labels on a click. A sheet writes `M1.gm`. */
  let showNames = $state(false);
  /** A knob as the sheet names it in the designer's words, or by the name a script reads. */
  const knobName = (name: string): string => (showNames ? withDots(name) : paramLabelOf(doc, name));
  /** A result as its row names it, in plain text (a title or an accessible name takes no markup). */
  const resultName = (name: string): string =>
    showNames ? withDots(name) : (rowNames.get(name)?.plain ?? name);
  /** A knob's own label, where the sheet gives it one: shown in words, as the sheet panel shows it;
   *  a knob without one is named by its symbol. */
  const knobLabel = (name: string): string | undefined =>
    doc?.params.find((p) => p.name === name)?.label;

  /** The names of the results in the order that the sheet writes them. A choice that could not be
   *  moved has none, and each of its cells gives the reason. The requirements are in the table of the
   *  choices (ChoiceTable). */
  const results = $derived(rows.find((r) => r.results.length)?.results.map((r) => r.name) ?? []);
  /** Each row's readable name, no two alike: a block's value reads as the quantity of that block. */
  const rowNames = $derived(rowLabels(results));

  /** The choices, by how each of them moves. */
  const groups = $derived(inGroups(rows, (k) => isLength(k.param)));

  /** The columns: the two sides of each choice. A choice that could not be moved has one empty column. */
  const columns = $derived(
    groups.flatMap(({ kind, of }) =>
      of.map((row) => ({
        ...{ row, kind },
        steps: SIDES.map((side) => ({ side, ...stepOf(row, side, kind) })),
      })),
    ),
  );

  /** The changes of a result with a choice, one for each side. */
  const cellsOf = ({ row, kind, steps }: (typeof columns)[number], name: string) =>
    steps.map(({ side, text: step, isNone }) => {
      const record = row.results.find((r) => r.name === name)?.[side];
      const change = changeIn(record, kind);
      const choice = knobName(row.param);
      return {
        ...{ side, step, isNone, change },
        words: change
          ? spokenChange(resultName(name), change, choice, { side, kind, step })
          : (record?.why ?? `${resultName(name)} has no value for ${step} of ${choice}.`),
      };
    });
  /** The first number of a row, which Tab goes to. */
  const firstOf = (name: string): string | undefined => {
    const all = columns.flatMap((c) => cellsOf(c, name).map((x) => ({ ...x, of: c.row.param })));
    const first = all.find((x) => x.change);
    return first && `${first.of} ${first.side}`;
  };
</script>

{#if results.length}
  <div class="sview" class:outdated data-decisions-view>
    <div class="shead">
      <span class="seg"
        ><button
          type="button"
          aria-pressed={showNames}
          data-show-names
          onclick={() => (showNames = !showNames)}>scripting names</button
        ></span
      >
    </div>
    <div class="stable">
      <table>
        <colgroup></colgroup>
        {#each groups as { kind, of } (kind)}<colgroup class="group" span={2 * of.length}
          ></colgroup>{/each}
        <thead>
          <tr class="groups">
            <th></th>
            {#each groups as { kind, of } (kind)}
              <th colspan={2 * of.length} scope="colgroup"
                ><b>{IF_MOVES[kind]}</b><br />each result{at ? ` at ${at}` : ''} changes by, in&nbsp;%</th
              >
            {/each}
          </tr>
          <tr>
            <th></th>
            {#each groups.flatMap((g) => g.of) as k}
              {@const label = knobLabel(k.param)}
              <th colspan="2" data-knob={addressOf(k.param)}
                >{#if showNames}<code>{knobName(k.param)}</code>{:else if label}<span class="words"
                    >{label}</span
                  >{:else}<span class="words">{@html qLabel(k.param)}</span>{/if}{#if k.error}<Why
                    text={k.error}
                    about="is {knobName(k.param)} not probed"
                  />{/if}</th
              >
            {/each}
          </tr>
          <tr class="steps"
            ><td></td>
            {#each columns as { row, steps }}
              {#if row.error}<td colspan="2"
                ></td>{:else}{#each steps as { side, text, isNone } (side)}<td
                    class:words={isNone}
                    data-side={side}>{text}</td
                  >{/each}{/if}
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each results as name}
            {@const first = firstOf(name)}
            <tr>
              <th data-result={name}
                >{#if showNames}<code>{resultName(name)}</code>{:else}<span class="words"
                    >{@html rowNames.get(name)?.html ?? qLabel(name)}</span
                  >{/if}</th
              >
              {#each columns as c}
                {#if c.row.error}
                  <td colspan="2" class="none" data-empty-cell
                    ><Why
                      text={c.row.error}
                      about="is {resultName(name)} empty for {knobName(c.row.param)}"
                    /></td
                  >
                {:else}
                  {#each cellsOf(c, name) as { side, step, isNone, change, words } (side)}
                    {#if change}
                      <td class:zero={change.size === 0} title={words} data-side={side}
                        ><ChangeNumber
                          text={change.text}
                          asked={{ param: c.row.param, side, of: { result: name } }}
                          label={words}
                          line={name}
                          column="{c.row.param} {side}"
                          isNext={first !== `${c.row.param} ${side}`}
                        /></td
                      >
                    {:else if isNone}
                      <td class="none" data-side={side}></td>
                    {:else}
                      <td class="none" data-empty-cell data-side={side}
                        ><Why
                          text={words}
                          about="is {resultName(name)} empty for {step} of {knobName(c.row.param)}"
                        /></td
                      >
                    {/if}
                  {/each}
                {/if}
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
{/if}

<style>
  .sview {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.25rem 0.45rem;
    border: 1px solid var(--rule);
    border-radius: 4px;
    min-width: 0;
  }
  .shead {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  .stable {
    overflow-x: auto;
    max-width: 100%;
  }
  table {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: calc(0.72rem * var(--text-scale));
  }
  th,
  td {
    padding: 0.08rem 0.4rem;
    text-align: right;
    white-space: nowrap;
    border-bottom: 1px solid var(--rule);
  }
  tbody th {
    text-align: left;
    font-weight: normal;
  }
  thead th {
    font-weight: 600;
  }
  .group + .group {
    border-left: 1px solid var(--ink);
  }
  .groups th {
    font: var(--t-note);
    color: var(--muted);
    text-align: left;
    vertical-align: bottom;
  }
  .groups b {
    font-weight: 600;
    color: var(--ink);
  }
  /* Why a choice has no step on a side, over an empty column. */
  .steps .words {
    min-width: 4.5rem;
    white-space: normal;
  }
  td.none {
    background: var(--sunk);
  }
  /* A change that is nothing at the column's precision reads faint, so a knob that does nothing is
     visibly one that does nothing. */
  td.zero {
    color: var(--faint);
  }
  .outdated td {
    font-style: italic;
    color: var(--muted);
  }
  /* Names in words read in the text face; a scripting name stays in the code face. */
  .words {
    font-family: var(--sans);
  }
</style>
