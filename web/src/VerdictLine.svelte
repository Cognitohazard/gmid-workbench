<script lang="ts">
  // The row under the title of a sheet panel, which stands in the Viewer too: the verdict with where it holds, and then
  // what the design misses, or, where it misses nothing, its tightest requirement and its least headroom. Where no value
  // decides the verdict, the row gives the reason. Each number has its name above it. What the row says is in
  // verdictWords.svelte.ts.

  import { IGNORED_HERE, SEPARATED_TEXT, simplifiedHint, lineText } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import FieldRow from './FieldRow.svelte';
  import { group, named, type RowAction, type RowField } from './fieldrow';
  import { whyList } from './finding';
  import { NOT_YET } from './help';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import OperatingPoints from './OperatingPoints.svelte';
  import SearchedBar from './SearchedBar.svelte';
  import { marksIn, type ResultWords } from './resultWords.svelte';
  import { lookOf, wordOf } from './verdict';
  import { wordsAction } from './verdictfields';
  import type { VerdictWords } from './verdictWords.svelte';
  import { capital } from './words';

  let {
    calculation,
    words,
    verdict,
    links,
    onField,
    onRow,
    onExample,
    onReach,
    onFeedback,
    onSimplified,
    onIgnore,
    onSimulate,
    onLoad,
    onBind,
    onType,
    warnings,
  }: {
    calculation: Calculation;
    words: ResultWords;
    verdict: VerdictWords;
    links: ItemLinks;
    /** Opens a field, as a click in it does. */
    onField: (to: string) => void;
    /** Shows a field or a row, with the cursor in it. */
    onRow: (to: string) => void;
    /** Takes the numbers of the example, where the design has none and the sheet has an example. */
    onExample?: () => void;
    /** Shows where the tool finds how far a value from outside the circuit can go. */
    onReach: () => void;
    /** Opens the field that states a feedback loop around a node. */
    onFeedback: (node: string) => void;
    /** Shows the section of the simplified circuit. */
    onSimplified: () => void;
    /** Ignores the drain effects in the whole sheet. */
    onIgnore: () => void;
    /** Opens the netlist of the design. The button gets the cursor back. */
    onSimulate: (from: HTMLElement) => void;
    /** Opens the dialog that loads a table. */
    onLoad: () => void;
    /** Binds the transistors at these paths to one device. */
    onBind: (paths: readonly string[], binding: string) => void;
    /** Types a number for a value of the design, by its name. The change removes the button `from`. */
    onType: (name: string, value: number, from: HTMLElement) => void;
    /** How many warnings there are, at the end of the row. */
    warnings: Snippet;
  } = $props();

  const { waiting, firstRun, openItems, isUnanswered, search } = $derived(calculation);
  const { sheetVerdict, isComparing, badgeVerdict, shownVerdict } = $derived(calculation);
  const { lineAt } = $derived(words);
  const { points, byValues, lineReasons, noPointAt, mayGiveOne, canFindReach } = $derived(verdict);
  const { verdictPlace, verdictParts, isUpdating, finding } = $derived(verdict);

  /** The word of the verdict, with where it holds above it. */
  const word = $derived.by((): RowField => {
    const look = isComparing ? 'calc' : lookOf(sheetVerdict).word;
    const [html, place] = firstRun
      ? [`<span class="sbusy">${NOT_YET}</span>`, '']
      : waiting
        ? ['<b class="vw calc">Calculating</b>', '']
        : [
            `<b class="vw ${look}">${capital(wordOf(badgeVerdict))}</b>`,
            isUnanswered ? '' : verdictPlace.trim(),
          ];
    return named(place || 'verdict', {
      value: [{ html }],
      ...(place ? {} : { isNameHidden: true }),
    });
  });
  const fields = $derived.by((): RowField[] => {
    if (firstRun || isUnanswered) return [word];
    if (waiting) return [word, ...group(verdict.waitingFields)];
    const example = wordsAction("Use the example's numbers", { do: 'example' }, true);
    return [
      word,
      ...verdict.reason.fields,
      ...(openItems && onExample ? [example] : []),
      ...verdict.outdatedFields,
    ];
  });

  function act(action: RowAction, from: HTMLElement): void {
    switch (action.do) {
      case 'load':
        return onLoad();
      case 'simulate':
        return onSimulate(from);
      case 'points':
        verdict.isPointsOpen = !verdict.isPointsOpen;
        return;
      case 'find':
        return search.again();
      case 'example':
        return onExample?.();
      case 'feedback':
        return onFeedback(action.node);
      case 'type':
        return onType(action.name, action.value, from);
      case 'check':
        return links.openCheck(action.id)?.();
      case 'bind':
        return onBind(action.paths, action.binding);
    }
  }
</script>

<div class="sverdict" data-verdict-sentence>
  <div class:old={isUpdating} role={waiting && !firstRun ? 'status' : undefined}>
    <FieldRow
      {fields}
      {links}
      onAction={act}
      onGo={openItems ? onField : onRow}
      listOf={() => finding?.text.why && whyList(finding.text.why, links)}
      labelOf={() => (finding?.text.why ? `why ${lineText(finding.text.why.name)}` : 'why')}
      tail={firstRun || isUnanswered || waiting ? undefined : warnings}
    />
  </div>
  {#if !firstRun && !isUnanswered && !waiting}
    {@const { lead, rest } = verdictParts}
    {#if finding?.text.searched}
      <SearchedBar
        searched={finding.text.searched}
        spoken={lineText(finding.text.why!.sentence)}
        {links}
      />
    {/if}
    {#if points.several && verdict.isPointsOpen}
      {@const { at, text } = points.several}
      <OperatingPoints {text} where={lineAt(at)} {links} />
    {/if}
    {#each [...(byValues ? lineReasons : []), ...lead.flatMap(marksIn)] as mark, k (k)}<ErrorReason
        {mark}
      />{/each}
    {#if mayGiveOne && !finding?.text.fix}
      <p class="shint" data-may-give-one>
        <ItemLine line={mayGiveOne} {links} />
        {#if canFindReach}<button type="button" class="lact" onclick={onReach}
            >Find how far each can go</button
          >
          looks for {noPointAt?.isOfSizes ? 'such a voltage' : 'it'}.{/if}
      </p>
    {/if}
    {#if shownVerdict?.circuit}
      {@const [before, after] = simplifiedHint(shownVerdict)
        .map(lineText)
        .join(' ')
        .split(IGNORED_HERE)}
      <p class="shint" data-simplified-hint>
        {before}<button type="button" class="lact" onclick={onSimplified}>{IGNORED_HERE}</button
        >{after}
      </p>
    {/if}
    <!-- Everything past the lead, such as the search steps, is one click away, so the verdict stays a few
       lines and the controls follow it. -->
    {@const reasons = rest.filter((l) => lineText(l) !== SEPARATED_TEXT)}
    {#if rest.length}
      <details class="swhy srest" data-why>
        <summary>{finding ? 'more' : 'why'}</summary>
        {#each reasons as l, k (k)}<p><ItemLine line={l} {links} /></p>
          {#each marksIn(l) as mark, i (i)}<ErrorReason {mark} />{/each}{/each}
        {#if reasons.length < rest.length}
          <p data-separate>
            {SEPARATED_TEXT}
            <button type="button" class="lact" onclick={onIgnore}>Ignore drain effects</button>
          </p>
        {/if}
      </details>
    {/if}
  {/if}
</div>

<style>
  .sverdict {
    margin: var(--s-1) 0 var(--s-1);
  }
  /* The row of a result that is older than the values on the screen. It keeps its words, and its marks are grey too. */
  .sverdict .old :global(*) {
    color: var(--muted);
  }
  .shint {
    margin: var(--s-1) 0 0;
    color: var(--muted);
  }
  .srest {
    margin-top: var(--s-1);
    color: var(--muted);
  }
  .srest p {
    margin: 0;
  }
  .sverdict :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
</style>
