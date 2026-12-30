<script lang="ts">
  // The line under the title of a sheet panel, which stands in the Viewer too: the verdict word and where it
  // holds, then what the design misses, or, where it misses nothing, its tightest requirement and its least
  // headroom. Where no value decides the verdict, the line gives the reason. What the line says is in
  // verdictWords.svelte.ts.

  import {
    looseNodeText,
    movedText,
    IGNORED_HERE,
    SEPARATED_TEXT,
    simplifiedHint,
    VERDICT_WORDS,
    PATH_SEP,
    millivoltText,
    checkLabelOf,
    checkMarginText,
    paramLabelOf,
    lineText,
    LOAD_TABLE,
  } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import CheckName from './CheckName.svelte';
  import type { CheckMarks } from './errorHost.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import { describeBinding } from './families';
  import type { FileHost } from './fileHost.svelte';
  import { aroundLoad, clauseOf } from './finding';
  import FindingWhy from './FindingWhy.svelte';
  import { MARKS } from './filerows';
  import { CONTROL_HELP, NOT_YET } from './help';
  import { FEEDBACK_LINK } from './hints';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import { escapeHtml } from './labels';
  import BriefValues from './BriefValues.svelte';
  import OpenItems from './OpenItems.svelte';
  import OperatingPoints from './OperatingPoints.svelte';
  import SearchedBar from './SearchedBar.svelte';
  import { marksIn, itemKey, keyOf, type ResultWords } from './resultWords.svelte';
  import { partWords, type SheetTables } from './sheetTables.svelte';
  import { lookOf, wordOf } from './verdict';
  import type { VerdictWords } from './verdictWords.svelte';
  import { capital } from './words';

  let {
    calculation,
    files,
    tables,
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
    warnings,
  }: {
    calculation: Calculation;
    /** The open sheet. */
    files: FileHost;
    tables: SheetTables;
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
    /** How many warnings there are, at the end of the line. */
    warnings: Snippet;
  } = $props();

  const { waiting, shownSheet, several, firstRun } = $derived(calculation);
  const { openItems, isClosed, isUnanswered } = $derived(calculation);
  const { sheetVerdict, isComparing, badgeVerdict, shownVerdict } = $derived(calculation);
  const { missingDevices, missingTypes, unchosenTypes, toCorrect } = $derived(tables);
  const { lineAt, atPoint, worstAt, withinAt, ofWidth, briefOfMiss } = $derived(words);
  const { missed } = $derived(words);
  /** Where the line gives a miss of another operating point, with the voltage that names it. */
  const otherAt = $derived(verdict.byValues && missed[0]?.otherPoint ? lineAt(missed[0].at) : null);
  const { lineMarks, points, byValues, lineReasons } = $derived(verdict);
  const { noPointAt, nodeToLoop, mayGiveOne, canFindReach, nearProof, nearHint, verdictPlace } =
    $derived(verdict);
  const { isStopped, noPoint, noValueFor, verdictParts, tightest, leastHeadroom } =
    $derived(verdict);
  const { limitHint } = $derived(verdict);
  const { kind } = $derived(verdict.reason);
  const { waitingText, outdatedText, isUpdating, finding } = $derived(verdict);

  /** The node that only output resistances hold, where the missing loop is the reason for the verdict. No voltage was
   *  found for it, or its voltage has moved where the first miss of the line stands. */
  const loose = $derived.by(() => {
    if (nodeToLoop !== undefined) return { node: nodeToLoop, line: looseNodeText(nodeToLoop) };
    if (!byValues) return undefined;
    const [first] = missed;
    const where = first && lineAt(first.at);
    const [node] = (where && calculation.errors.at(first.at)?.moved) || [];
    return node && { node: node.node, line: movedText(node, `at ${where}`) };
  });

  /** What stands between two parts of the line. */
  const SEP = ' · ';
</script>

<!-- After the verdict of a design at a length that is out of date: that it is, and which it is. -->
{#snippet outdated()}
  {#if outdatedText}<span class="sl" data-out-of-date>{outdatedText}</span>{/if}
{/snippet}

<!-- The typed values that lie outside their tables, each a link to its field, or to the card of the
     block that holds it. -->
{#snippet corrections()}
  <OpenItems
    items={toCorrect.map(({ path, param }) =>
      path.length
        ? {
            nameHtml: escapeHtml(`${param} in ${path.join(PATH_SEP)}`),
            to: files.rows.rowOf(path[0]) ?? '',
          }
        : {
            nameHtml: escapeHtml(paramLabelOf(files.counted.lines, param)),
            to: itemKey({ kind: 'value', path: [], name: param }),
          },
    )}
    kind="to correct"
    onGo={onRow}
  />
{/snippet}

<!-- The mark of a miss: ◐ where it is smaller than its table error. -->
{#snippet missGlyph({ within }: CheckMarks)}<span
    class="g {within ? 'near' : 'fail'}"
    aria-hidden="true">{within ? MARKS.borderline[1] : MARKS.fail[1]}</span
  >{/snippet}

<!-- What settles a borderline verdict. The design is simulated from its netlist. -->
{#snippet toSimulate(text: string, isDesign: boolean, verb: string)}
  {#if isDesign}{verb}
    <button type="button" class="nameref lab" onclick={(e) => onSimulate(e.currentTarget)}
      >the design</button
    > to find out{:else}{text}{/if}
{/snippet}

{#snippet hint()}
  {#if nearHint}<span class="lv" data-near-hint
      >{#if nearHint.choose}<ItemLine line={nearHint.choose} {links} />{:else}{@render toSimulate(
          nearHint.text,
          nearHint.isDesign,
          'simulate',
        )}{/if}</span
    >{/if}
{/snippet}

<!-- The finding that the verdict rests on: its values, what to change, and the list behind it. The bar shows the part
     of the range that the finding is about. -->
{#snippet foundValues(isMarked = true)}{#if finding?.text.brief}{@const [look, glyph] =
      finding.mark}{@const { with: part, ...brief } = finding.text.brief}
    <span class="lv" data-finding-values
      >{#if isMarked}<span class="g {look}" aria-hidden="true">{glyph}</span>{/if}
      <BriefValues
        brief={finding.text.searched || !part ? brief : { ...brief, with: part }}
        isProved={look === 'fail'}
        {words}
        {links}
      /></span
    >{/if}{/snippet}
{#snippet foundHint()}{#if finding?.text.fix && !nearHint}{@const hint = clauseOf(
      finding.text.fix,
    )}{@const around = aroundLoad(hint)}<span class="lv" data-finding-hint
      >{#if around}<ItemLine line={around[0]} {links} /><button
          type="button"
          class="lact"
          onclick={onLoad}
          data-load-further>{LOAD_TABLE}</button
        ><ItemLine line={around[1]} {links} />{:else}<ItemLine line={hint} {links} />{/if}</span
    >{/if}{/snippet}
{#snippet foundWhy()}{#if finding?.text.why}<span class="lv" data-finding-why
      ><FindingWhy why={finding.text.why} {links} /></span
    >{/if}{/snippet}

{#snippet lineValues()}
  {#if missed.length}
    {@const [first, second] = missed}
    <span class="lv" data-missed={keyOf(first.ref)}
      >{#if first.fails}{@render missGlyph(lineMarks(first))}{/if}
      <BriefValues
        brief={briefOfMiss(first, ofWidth(keyOf(first.ref)) ? undefined : lineAt(first.at))}
        check={keyOf(first.ref)}
        marks={lineMarks(first)}
        isAdvisory={!first.critical}
        {words}
        {links}
      /></span
    >
    {#if second}<span class="lv"
        ><button
          type="button"
          class="nameref lab"
          data-more-missed
          onclick={links.openCheck(keyOf(second.ref))}><code>{missed.length - 1} more</code></button
        ></span
      >{/if}
  {:else}
    {#if tightest}
      {@const at = lineAt(tightest)}
      {@const within = withinAt(tightest, tightest.id)}
      <span class="lv" data-tightest title={worstAt(tightest.key, tightest.rangeEnd)}
        >tightest <CheckName
          id={tightest.id}
          text={checkLabelOf(shownSheet, tightest.id)}
          {words}
          {links}
        />
        {within?.margin ?? checkMarginText(tightest)}{@render lineError(
          within,
          tightest.id,
        )}{#if several && at}{` at ${at}`}{/if}</span
      >
    {/if}
    {#if leastHeadroom?.worst && !points.leftAt}
      {@const { at: point, headroom } = leastHeadroom.worst}
      {@const at = lineAt(point)}
      {@const within = withinAt(point, leastHeadroom.id)}
      <span class="lv" data-least-headroom title={worstAt(point.key, point.rangeEnd)}
        >least headroom <CheckName
          id={leastHeadroom.id}
          text={leastHeadroom.device}
          {words}
          {links}
        />
        {within?.margin.replace('+', '') ?? millivoltText(headroom)}{@render lineError(
          within,
          leastHeadroom.id,
        )}{#if several && at}{` at ${at}`}{/if}</span
      >
    {/if}
  {/if}
{/snippet}

<!-- That the circuit leaves the operating point by itself, and the other points that it has. -->
{#snippet pointsTail()}
  {#if points.leftAt}<span class="lv" data-leaves-point
      >the circuit leaves this operating point{points.isSame ? '' : atPoint(points.leftAt)}</span
    >{/if}
  {#if points.several?.isShown}{@render pointsClause(points.several)}{/if}
{/snippet}

<!-- How many operating points there are, with a voltage of each unless the miss names one of them. The condition
     is left out where the miss has it. The count opens their list. -->
{#snippet pointsClause({ at, isShown, text }: NonNullable<typeof points.several>)}
  <span class="lv" data-operating-points
    >{isShown ? '' : '· '}<button
      type="button"
      class="nameref lab"
      aria-expanded={verdict.isPointsOpen}
      onclick={() => (verdict.isPointsOpen = !verdict.isPointsOpen)}
      >{text.count}{isShown ? ' more' : ''}{isShown && points.isSame
        ? ''
        : ` operating point${text.count === 1 ? '' : 's'}`}</button
    >{#if otherAt === null}<ItemLine line={text.rest} {links} />{/if}{isShown &&
    otherAt !== lineAt(at)
      ? atPoint(at)
      : ''}</span
  >
{/snippet}

{#snippet lineError(within: CheckMarks['within'], id: string)}
  {#if within}<span class="within" title={CONTROL_HELP.withinTableError} data-line-within={id}
      >{` ±\u00a0${within.error}`}</span
    >{/if}
{/snippet}

<!-- What stops the numbers of a sheet file where nothing is left to set, in the line under the title. -->
{#snippet stops()}
  {#snippet load(name: string, blocks: readonly string[])}<button
      type="button"
      class="nameref"
      title="Load a table for {partWords(blocks)}"
      onclick={onLoad}
      data-load-missing>{name}</button
    >{/snippet}
  {#if isClosed}{SEP}tables not open{/if}
  {#each missingDevices as m (m.name)}{SEP}no table for {@render load(m.name, m.blocks)}{/each}
  {#each missingTypes as m (m.name)}{SEP}no {@render load(`${m.type} table`, m.blocks)}{/each}
  {#each unchosenTypes as m (m.type)}<span data-bind-type
      >{` · choose the table of ${partWords(m.blocks)}: `}{#each m.candidates as b, k (b)}{k
          ? ', '
          : ''}<button
          type="button"
          class="nameref"
          data-bind-candidate={b}
          onclick={() => onBind(m.blocks, b)}>{describeBinding(b)}</button
        >{/each}</span
    >{/each}
  {#if files.rows.unsupported.length}<OpenItems
      items={files.rows.unsupported}
      kind="not supported"
      onGo={onField}
    />{/if}
{/snippet}

<!-- The verdict sentence comes first: the word of the badge and where it was asked, then the
 values that decide it, or why, in the core's words (verdictText, describe). -->
<div class="sverdict" data-verdict-sentence>
  {#if firstRun}
    <p class="slead"><span class="sbusy">{NOT_YET}</span></p>
  {:else if isUnanswered}
    <p class="slead">{capital(wordOf(badgeVerdict))}.</p>
  {:else if waiting}
    <p class="slead swaiting" role="status" data-finding>{waitingText}</p>
  {:else}
    {@const v = sheetVerdict}
    {@const { lead, rest } = verdictParts}
    <!-- The verdict word and where it was asked lead once; the values, or the engine's reason,
         follow. -->
    {#snippet leadLine()}
      <p class="slead" class:old={isUpdating}>
        {#snippet word()}<b class="vw {isComparing ? 'calc' : lookOf(v).word}"
            >{capital(wordOf(badgeVerdict))}</b
          >{verdictPlace}{/snippet}
        {#if openItems}{@render word()}<OpenItems
            {...openItems}
            onGo={onField}
          />{#if onExample}<button
              type="button"
              class="btn example"
              onclick={onExample}
              data-use-example>Use the example's numbers</button
            >{/if}{:else if kind === 'finding'}<span class="lv">{@render word()}</span>
          {@render foundValues()}{@render foundHint()}{@render hint()}{@render foundWhy()}{:else if noPoint && kind === 'no-point'}<span
            class="lv">{@render word()}</span
          >
          {#if points.several && !points.several.isShown}{@render pointsClause(
              points.several,
            )}{:else}<span class="lv" data-no-point><ItemLine line={noPoint} {links} /></span
            >{@render foundHint()}{@render foundWhy()}{/if}{:else if kind === 'no-value'}<span
            class="lv"
            >{@render word()}<OpenItems items={noValueFor} kind="not found" onGo={onRow} /></span
          >{#if finding?.text.because}<span class="lv" data-finding-because
              ><ItemLine line={finding.text.because} {links} /></span
            >{/if}{@render foundHint()}{@render foundWhy()}{:else if kind === 'stopped'}{@render word()}{@render stops()}{:else if kind === 'checks'}<span
            class="lv">{@render word()}</span
          >
          {@render lineValues()}{@render hint()}{@render pointsTail()}{#if isStopped}{@render stops()}{/if}{#if toCorrect.length}{@render corrections()}{/if}{:else if noPointAt && kind === 'no-point-at'}<span
            class="lv">{@render word()}</span
          >
          <span class="lv" data-no-operating-point
            ><span class="g fail" aria-hidden="true">{MARKS.fail[1]}</span>
            {#if noPointAt.text}<ItemLine line={noPointAt.text} {links} />{:else}{VERDICT_WORDS[
                'no-operating-point'
              ]}{/if}{atPoint(noPointAt.at)}</span
          >
          {@render foundValues(
            false,
          )}{@render foundHint()}{@render foundWhy()}{@render pointsTail()}{:else if nearProof && kind === 'near'}<span
            class="lv">{@render word()}</span
          >
          <span class="lv" data-near-proof
            ><span class="g near" aria-hidden="true">{MARKS.borderline[1]}</span>
            <ItemLine line={nearProof.text} {links} /></span
          >
          {@render hint()}{@render foundWhy()}{:else if finding && kind === 'sentence'}<span
            class="lv">{@render word()}</span
          >
          <span class="lv" data-open-reason
            ><ItemLine line={clauseOf(finding.text.why!.sentence)} {links} /></span
          >{@render foundHint()}{@render foundWhy()}{:else if kind === 'open'}<span class="lv"
            >{@render word()}</span
          >
          {#each lead as l, k (k)}<span class="lv" data-open-reason
              ><ItemLine line={l} {links} /></span
            >{/each}{:else}{@render word()}{#if toCorrect.length}{@render corrections()}{:else if lead.length}:
            {#each lead as l, k (k)}<span class="sl"><ItemLine line={l} {links} /></span
              >{/each}{:else}.{/if}{#if nearHint && !nearHint.choose}<span class="sl" data-near-hint
              >{@render toSimulate(capital(nearHint.text), nearHint.isDesign, 'Simulate')}.</span
            >{/if}{/if}
        {@render outdated()}{@render warnings()}
      </p>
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
      {#if loose}
        <p class="shint" data-loose>
          <ItemLine line={loose.line} {links} />
          <button type="button" class="lact" onclick={() => onFeedback(loose.node)}
            >{FEEDBACK_LINK}</button
          >.
        </p>
      {/if}
      {#if limitHint}
        <p class="shint" data-limit-hint><ItemLine line={limitHint} {links} /></p>
      {/if}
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
    {/snippet}
    {#if v && v !== 'compliant'}
      <div class="sreason" data-verdict-reason>{@render leadLine()}</div>
    {:else}
      {@render leadLine()}
    {/if}
  {/if}
</div>

<style>
  /* At 16/23, the verdict word in the colour of the badge. */
  .sverdict {
    margin: var(--s-1) 0 var(--s-1);
  }
  .example {
    margin-left: var(--s-2);
  }
  .shint {
    margin: var(--s-1) 0 0;
    color: var(--muted);
  }
  /* One value of the line, with its name and its place. The line breaks only at a dot, unless the value alone is longer than the line. */
  .lv {
    display: inline-block;
    max-width: 100%;
  }
  .lv:has(+ .lv)::after,
  .lv:has(+ :global(.count))::after {
    content: '·';
    margin: 0 0.5ch 0 0.75ch;
    color: var(--muted);
  }
  .lv + :global(.count)::before {
    content: none;
  }
  .lv .g {
    width: auto;
  }
  .sl + .sl::before {
    content: ' ';
  }
  .srest {
    margin-top: var(--s-1);
    color: var(--muted);
  }
  .srest p {
    margin: 0;
  }

  .sreason :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
</style>
