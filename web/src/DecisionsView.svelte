<script lang="ts">
  // How each result of a sheet moves with each choice of the designer: one row per named result,
  // one column per choice, and in each cell the relative change of
  // the row for a 1 % larger knob (SheetSensitivityResult.relPerPct). Every cell is a difference of
  // full evaluations of the design, sized and solved again. A cell with no number opens its reason
  // on a click, so the reason is reachable by keyboard and by touch, not only under a pointer. Rows
  // and columns are named as the sheet panel names them; a click shows the scripting names.
  import {
    addressOf,
    paramLabelOf,
    sheetFile,
    type LinedSheet,
    type SheetDoc,
    type SheetSensitivity,
  } from '@gmid/mostab-core';
  import { isRatioZero, qLabel, rowLabels, signedRatio } from './labels';
  import Why from './Why.svelte';

  let {
    rows,
    doc,
    outdated = false,
  }: {
    rows: readonly SheetSensitivity[];
    doc?: SheetDoc | LinedSheet;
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

  /** A pure number with its sign. */
  const signed = signedRatio;

  function resultCell(
    k: SheetSensitivity,
    name: string,
  ): { text: string; why: string; zero?: boolean } {
    const r = k.results.find((x) => x.name === name);
    if (r?.relPerPct !== undefined)
      return {
        text: signed(r.relPerPct),
        why: `${resultName(name)} moves ${signed(r.relPerPct)}\u00a0% for 1\u00a0% of ${knobName(k.param)}.`,
        zero: isRatioZero(r.relPerPct),
      };
    return {
      text: '',
      why: r?.why ?? k.error ?? `${resultName(name)} has no value against ${knobName(k.param)}.`,
    };
  }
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
        <thead>
          <tr>
            <th></th>
            {#each rows as k}
              {@const label = knobLabel(k.param)}
              <th data-knob={addressOf(k.param)}
                >{#if showNames}<code>{knobName(k.param)}</code>{:else if label}<span class="words"
                    >{label}</span
                  >{:else}<span class="words">{@html qLabel(k.param)}</span>{/if}{#if k.error}<Why
                    text={k.error}
                    about="is {knobName(k.param)} not probed"
                  />{/if}</th
              >
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each results as name}
            <tr>
              <th data-result={name}
                >{#if showNames}<code>{resultName(name)}</code>{:else}<span class="words"
                    >{@html rowNames.get(name)?.html ?? qLabel(name)}</span
                  >{/if}</th
              >
              {#each rows as k}
                {@const c = resultCell(k, name)}
                {#if c.text}
                  <td class:zero={c.zero} title={c.why}>{c.text}</td>
                {:else}
                  <td class="none" data-empty-cell
                    ><Why
                      text={c.why}
                      about="is {resultName(name)} empty for {knobName(k.param)}"
                    /></td
                  >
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
