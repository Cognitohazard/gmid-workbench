<script lang="ts">
  // How each result of a sheet moves with each decision of the designer: one row per named result,
  // one column per knob, and in each cell the relative change of
  // the row for a 1 % larger knob (SheetSensitivityResult.relPerPct). Every cell is a difference of
  // full evaluations of the design, sized and solved again. A cell with no number opens its reason
  // on a click, so the reason is reachable by keyboard and by touch, not only under a pointer. Rows
  // and columns are named as the sheet panel names them; a click shows the scripting names.
  import { andList, paramLabelOf, type SheetDoc, type SheetSensitivity } from '@gmid/mostab-core';
  import { CONTROL_HELP } from './help';
  import { isRatioZero, qLabel, rowLabels, signedRatio } from './labels';
  import Why from './Why.svelte';

  let { rows, doc }: { rows: SheetSensitivity[]; doc?: SheetDoc } = $props();

  /** The scripting names, shown in place of the sheet's labels on a click. */
  let showNames = $state(false);
  /** A knob as the sheet names it in the designer's words, or by the name a script reads. */
  const knobName = (name: string): string => (showNames ? name : paramLabelOf(doc, name));
  /** A result as its row names it, in plain text (a title or an accessible name takes no markup). */
  const resultName = (name: string): string =>
    showNames ? name : (rowNames.get(name)?.plain ?? name);
  /** A knob's own label, where the sheet gives it one: shown in words, as the sheet panel shows it;
   *  a knob without one is named by its symbol. */
  const knobLabel = (name: string): string | undefined =>
    doc?.params.find((p) => p.name === name)?.label;

  /** The knobs that were probed, and the row names in the order the sheet writes them. */
  // The requirements' own rows are the sensitivity table's (SensitivityView); this view keeps the
  // named results.
  const knobs = $derived(rows.filter((r) => r.results.length));
  /** The knobs with no column here: the sensitivity table above gives each one's reason. */
  const dropped = $derived(rows.filter((r) => !r.results.length).map((r) => knobName(r.param)));
  const results = $derived(knobs[0]?.results.map((r) => r.name) ?? []);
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
      why: r?.why ?? k.error ?? `${name} has no value against ${knobName(k.param)}.`,
    };
  }
</script>

{#if knobs.length && results.length}
  <div class="sview" data-decisions-view>
    <div class="shead">
      <span class="glabel" title={CONTROL_HELP.decisionsView}>results by decision</span>
      <span class="seg"
        ><button
          type="button"
          aria-pressed={showNames}
          data-show-names
          onclick={() => (showNames = !showNames)}>scripting names</button
        ></span
      >
    </div>
    <p class="scap">
      Each cell gives how many percent a result moves when the decision above it is 1&nbsp;% larger.
      The design is sized and solved again for every cell.
      {#if dropped.length}<span data-dropped
          >There is no column for {andList(dropped)}. The sensitivity table gives the reason.</span
        >{/if}
    </p>
    <div class="stable">
      <table>
        <thead>
          <tr>
            <th></th>
            {#each knobs as k}
              {@const label = knobLabel(k.param)}
              <th data-knob={k.param}
                >{#if showNames}<code>{k.param}</code>{:else if label}<span class="words"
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
                >{#if showNames}<code>{name}</code>{:else}<span class="words"
                    >{@html rowNames.get(name)?.html ?? qLabel(name)}</span
                  >{/if}</th
              >
              {#each knobs as k}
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
    justify-content: space-between;
    gap: 0.5rem;
  }
  .glabel {
    font-size: calc(0.66rem * var(--text-scale));
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
  }
  .scap {
    margin: 0;
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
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
  /* Names in words read in the text face; a scripting name stays in the code face. */
  .words {
    font-family: var(--sans);
  }
</style>
