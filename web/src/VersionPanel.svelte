<script lang="ts">
  // Two versions of the equations and the connections that a design is calculated with, side by side: those
  // that it has now, and those of the other version. A line below them says how the verdict changes with the
  // other version. The buttons that take or decline it stand at the end.
  import type { Snippet } from 'svelte';
  import { verdictClause, type ConditionRun, type DesignVerdict } from '@gmid/mostab-core';
  import { calculatedDesign, missedIn, whyNot } from './designresults';
  import Differences from './Differences.svelte';
  import type { Bench } from './families';
  import { countText, openEntries, type CountedFile, type FileRows } from './filerows';
  import { versionGroups, type Moved } from './newerversion';
  import { otherDesign } from './otherDesign.svelte';
  import { LOOK, wordClass } from './verdict';

  let {
    name,
    heads,
    notes = ['', ''],
    counted,
    rows,
    runs,
    isCalculating,
    moved,
    version,
    taker,
    subject,
    bench,
    onGo,
    children,
  }: {
    /** What the two versions are of. */
    name: string;
    heads: readonly [string, string];
    /** What stands below each head. */
    notes?: readonly [string, string];
    /** The present design: its sheet, its rows, and the runs that its verdict comes from. */
    counted: CountedFile;
    rows: FileRows;
    runs: readonly ConditionRun[];
    isCalculating: boolean;
    /** The design with the other version. */
    moved: Moved;
    /** The other version in a sentence, such as `the newer version`. */
    version: string;
    /** What takes out a number that finds no place there, at the start of a sentence. */
    taker: string;
    /** What the verdict is of. */
    subject: string;
    bench: Bench;
    /** Brings a field into view. */
    onGo: (field: string) => void;
    /** The buttons. */
    children: Snippet;
  } = $props();

  const groups = $derived(versionGroups(counted.pair, moved.pair));
  const other = otherDesign({
    pair: () => moved.pair,
    primary: () => bench.primary,
    corners: () => bench.corners,
    bench: () => bench,
  });
  /** The verdict of the present design on the screen. */
  const verdict = $derived(
    calculatedDesign({ counted, rows }, runs, bench.primary, bench.isClosed).verdict,
  );
  const next = $derived(other.design?.verdict);
  /** What says why the design with the other version has its verdict. It is what the sheet leaves open, the
   *  requirements that it misses, or the first point without an answer. */
  const open = $derived(other.design && openEntries(other.design.rows));
  const missed = $derived(
    other.design && (next === 'non-compliant' || next === 'borderline')
      ? missedIn(other.design)
      : [],
  );
  const why = $derived(
    other.design && !open && !missed.length ? whyNot(other.design, bench.primary) : undefined,
  );
  /** How the verdict reads with the other version, up to its reason. */
  const changeWith = (v: DesignVerdict): string => {
    const { verb, word } = verdictClause(v);
    return `With ${version}, ${subject} ${verb} ${word}`;
  };
  /** The field of a requirement in the present sheet, which the name leads to. */
  const fieldOf = (nameHtml: string): string | undefined =>
    rows.requirements.find((row) => row.nameHtml === nameHtml)?.field.id;
</script>

<div class="versions" data-version-panel>
  <div class="table" role="table" aria-label="{name}: {heads[0]} and {heads[1]}">
    <div class="heads" role="row">
      <span class="name" role="columnheader">{name}</span>
      {#each heads as head, i (i)}<span role="columnheader"
          >{head}{#if notes[i]}<br />{notes[i]}{/if}</span
        >{/each}
    </div>
    <Differences {groups} {heads} hasDifference={false} />
  </div>
  {#if moved.takenOutHtml}
    <p data-taken-out>{taker} takes out {@html moved.takenOutHtml}.</p>
  {/if}
  {#if isCalculating || other.isCalculating || verdict === 'calculating' || next === 'calculating'}
    <p class="none" role="status">calculating {subject}</p>
  {:else if next && next !== 'not-calculated' && verdict !== 'not-calculated' && next !== verdict}
    <p data-verdict-change>
      <span class="g {wordClass(next)}" aria-hidden="true">{LOOK[next].glyph}</span>
      {changeWith(next)}{#if open}: {countText(open)}{:else if why}{why.at === undefined
          ? ''
          : ` at ${why.at}`}: {why.text}{/if}{#each missed as { nameHtml }, i (nameHtml)}{@const field =
          fieldOf(nameHtml)}{i ? ', ' : ': '}{#if field}<button
            type="button"
            class="link"
            onclick={() => onGo(field)}>{@html nameHtml}</button
          >{:else}{@html nameHtml}{/if}{/each}
    </p>
  {/if}
  <div class="acts">{@render children()}</div>
</div>

<style>
  .versions {
    container-type: inline-size;
    /* The head row stays at the top of the sheet, so a long list scrolls in here. */
    max-height: 70dvh;
    overflow-y: auto;
    padding: var(--s-3);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    box-shadow: 0 4px 14px var(--shadow);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .table {
    --two-columns: minmax(0, 1fr) minmax(0, 11rem) minmax(0, 11rem);
    --two-gap: var(--s-2);
  }
  .heads {
    display: grid;
    grid-template-columns: var(--two-columns);
    column-gap: var(--two-gap);
    padding-bottom: var(--s-1);
    border-bottom: 1px solid var(--rule);
  }
  .heads span {
    font: var(--t-note);
    color: var(--muted);
    text-align: right;
    overflow-wrap: anywhere;
  }
  .heads .name {
    font: var(--t-row);
    font-weight: 650;
    color: var(--ink);
    text-align: left;
  }
  p {
    margin: var(--s-2) 0 0;
  }
  .none {
    color: var(--muted);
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
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: var(--s-3);
  }
  /* On a phone the three columns have one width. */
  @container (width < 26rem) {
    .table {
      --two-columns: repeat(3, minmax(0, 1fr));
      --two-gap: var(--s-1);
    }
  }
</style>
