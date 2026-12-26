<script lang="ts" module>
  /** The sheets that are open on the bench. */
  export interface OpenSheets {
    /** Their titles, in the order of the panels. */
    readonly titles: readonly string[];
    /** Which of them this panel shows. */
    readonly active: number;
    readonly onOpen: (i: number) => void;
    /** Opens another sheet beside this one. */
    readonly onNew: (sheet: LoadedSheet) => void;
  }
</script>

<script lang="ts">
  // The head row of a sheet panel: what the sheet is, its verdict with the count of the corners that comply, and
  // the one menu that sends the design out of the app. The busy line is here, because it says that the verdict
  // and the count are being worked out.
  import { sameCondition, VERDICT_WORDS, sheetFile } from '@gmid/mostab-core';
  import { tick, untrack, type ComponentProps } from 'svelte';
  import AskInPlace from './AskInPlace.svelte';
  import type { Calculation } from './calculationHost.svelte';
  import { EMPTY_SHEET } from './dashboard';
  import DesignPicker from './DesignPicker.svelte';
  import {
    designsOf,
    openPair,
    ownDesigns,
    shownTitle,
    withEmpty,
    withOpen,
    withOwnVersion,
    withTitle,
    type DesignList,
  } from './designs';
  import DesignVersion from './DesignVersion.svelte';
  import { disabledWhy } from './disabled';
  import { copyText, saveJson } from './export';
  import type { FileHost } from './fileHost.svelte';
  import { CONTROL_HELP, NO_POINT_TITLE, NOT_YET } from './help';
  import type { LoadedSheet } from './opensheet';
  import type { ResultWords } from './resultWords.svelte';
  import { exampleOf } from './sheetlib.svelte';
  import SheetPicker from './SheetPicker.svelte';
  import { lookOf, wordOf, passes } from './verdict';
  import VerdictGlyph from './VerdictGlyph.svelte';
  import type { VerdictWords } from './verdictWords.svelte';

  let {
    calculation,
    files,
    words,
    verdict,
    designs,
    open,
    presented,
    onDesigns,
    onGo,
    onUndo,
    resultsText,
    onNetlist,
    onRemove,
    asksToClose = $bindable(),
  }: {
    calculation: Calculation;
    /** The open sheet. */
    files: FileHost;
    words: ResultWords;
    verdict: VerdictWords;
    /** The sheet with its designs. */
    designs: DesignList;
    /** The open sheets, where the panel stands beside others. */
    open?: OpenSheets;
    /** The open design with its last calculation. */
    presented: Omit<
      ComponentProps<typeof DesignVersion>,
      'designs' | 'onUpdate' | 'onKeep' | 'onGo'
    >;
    onDesigns: (designs: DesignList) => void;
    /** Shows a field or a row, with the cursor in it. */
    onGo: (to: string) => void;
    /** Gives the keyboard focus to `Undo`, after a change that removes its own button. */
    onUndo: () => void;
    /** The results as text, with what they rest on. */
    resultsText: () => string;
    /** Opens the netlist of the design. The element gets the focus back. */
    onNetlist: (from: HTMLElement | undefined) => void;
    /** Closes the panel. */
    onRemove?: () => void;
    /** Whether the close button asks first. */
    asksToClose: boolean;
  } = $props();

  const { condText } = $derived(calculation);
  const { waiting, runs, result, firstRun, answeredRun, nominalKey } = $derived(calculation);
  const { multi, single, holding, agg, isOld, isUnanswered } = $derived(calculation);
  const { sheetVerdict, badgeVerdict } = $derived(calculation);
  const { pointName, pointText } = $derived(words);
  const { isUpdating } = $derived(verdict);
  /** The open design with its sheet. */
  const pair = $derived(openPair(designs));

  /** What the worker is doing beside the verdict. A new verdict needs no line of its own, because the
   *  badge says that it is being calculated. */
  const busyText = $derived.by(() => {
    if (waiting || calculation.busy('run')) return '';
    if (calculation.busy('sweep')) return 'sweeping…';
    if (calculation.busy('props')) return 'reading device properties…';
    return calculation.busy('sens') ? 'computing sensitivities…' : '';
  });
  /** What stands beside the badge where the design is not sized at the nominal condition, or is
   *  checked at one condition only and sized at another. */
  const badgeStamp = $derived.by((): string => {
    if (!agg.base || waiting) return '';
    const at = `sized at ${condText(agg.base)}`;
    if (holding && single) return `${at}, checked at ${condText(single)}`;
    return !multi && nominalKey && !sameCondition(agg.base, nominalKey) ? at : '';
  });
  /** Corners are counted only where there is more than one: several conditions, or a declared
   *  operating range. */
  const hasCorners = $derived(agg.checkedPoints.total > 1);
  /** How many corners comply, and how many have no answer. The rest fail. */
  const complianceText = $derived.by(() => {
    const c = agg.checkedPoints;
    const rest = (['borderline', 'undetermined', 'not-calculated'] as const).flatMap((word) =>
      c[word] ? [`${c[word]} ${VERDICT_WORDS[word]}`] : [],
    );
    // Where no corner was decided, the count says so rather than read as none complying.
    const head =
      c.undetermined + c['not-calculated'] < c.total
        ? `Complies at ${c.compliant} of ${c.total} corners`
        : `0 of ${c.total} corners decided`;
    return [head, ...rest].join(' · ');
  });
  /** The compliance badge's tooltip: what compliance is, then every point that does not comply,
   *  has no answer or was not run, each named where it is. */
  const complianceTitle = $derived(
    [
      CONTROL_HELP.compliance,
      ...runs.flatMap((r) =>
        r.points
          .filter((pt) => !passes(pt))
          .map((pt) => `${pointName(r.key, pt.rangeEnd)}: ${pointText(r, pt)}`),
      ),
    ].join('\n\n'),
  );
  /** Shows a sheet that was picked in the list. It takes the place of a sheet that is still empty, because
   *  that one has nothing to lose. */
  function pickSheet(sheet: LoadedSheet): void {
    const isUntouched =
      designs.list.length === 1 && JSON.stringify(pair.sheet) === JSON.stringify(EMPTY_SHEET.sheet);
    if (isUntouched || !open) onDesigns(designsOf(sheet, exampleOf));
    else open.onNew(sheet);
  }

  // ── Closing. A sheet with several designs of the designer asks first, because no `Undo` brings them back.
  const written = $derived(
    ownDesigns(designs).filter(({ design }) => !sheetFile.isEmpty(design)).length,
  );
  async function staysOpen(): Promise<void> {
    asksToClose = false;
    await tick();
    closeButton?.focus();
  }
  let copied = $state(false);
  function copyResults(): void {
    if (!result || waiting) return; // the button is disabled in these states
    copyText(resultsText(), (on) => (copied = on));
  }

  /** The sheet without numbers, for another design of the same circuit. */
  const exportSheet = (): void =>
    saveJson(`${pair.sheet.title} sheet`, sheetFile.writeSheet(pair.sheet));
  /** The design in one file with its sheet, so it opens where the sheet is not in a library. The name of the
   *  file has the one of the design, unless it is the only design of the designer. */
  function exportDesign(): void {
    const { title } = pair.sheet;
    const isOnly = ownDesigns(designs).every(({ id }) => id === designs.open);
    const name = isOnly ? title : `${title} ${shownTitle(pair.design.title)}`;
    saveJson(name, sheetFile.writeProject(sheetFile.projectOf(pair)));
  }
  /** Closes the Export menu after an item runs, with the focus back on the menu's button. */
  function closeMenu(e: MouseEvent): void {
    const menu = (e.currentTarget as HTMLElement).closest('details') as HTMLDetailsElement;
    menu.open = false;
    menu.querySelector<HTMLElement>('summary')?.focus();
  }
  let closeButton = $state<HTMLElement>();

  let badge = $state<HTMLElement>();
  /** The width of the badge with the last verdict, which it keeps while it says that the next one is
   *  calculated. */
  let badgeWidth = $state.raw<number>();
  // It is measured before the word changes.
  $effect.pre(() => {
    if (!isOld) badgeWidth = undefined;
    else if (isUpdating)
      badgeWidth = untrack(() => badgeWidth ?? badge?.getBoundingClientRect().width);
  });
</script>

<!-- The head row: what the sheet is and its two answers, and the one menu that sends the design
   out of the app. The busy line sits here, because it says that the answers on the row are
   being worked out. -->
<div class="shead">
  <div class="stitle">
    {#if open}
      <SheetPicker
        titles={open.titles}
        active={open.active}
        onOpen={open.onOpen}
        onNew={pickSheet}
      />
    {/if}
    <input
      class="filetitle"
      type="text"
      aria-label="Title of the sheet"
      value={pair.sheet.title}
      onchange={(e) => {
        const title = e.currentTarget.value.trim();
        if (title) files.make(sheetFile.setKey(pair, ['title'], title));
        else e.currentTarget.value = pair.sheet.title;
      }}
    />
    <DesignPicker
      {designs}
      onOpen={(id) => onDesigns(withOpen(designs, id))}
      onNew={() => onDesigns(withEmpty(designs))}
      onRename={(title) => files.make({ pair: withTitle(designs, title), path: [] })}
    />
    {#key designs.open}
      <DesignVersion
        {...presented}
        {designs}
        onUpdate={(pair) => {
          if (files.make({ pair, path: [] }) === undefined) onUndo();
        }}
        onKeep={() => onDesigns(withOwnVersion(designs))}
        {onGo}
      />
    {/key}
    <!-- The verdict of the sheet over every point that is checked, then the count of the points
     that comply, with the ones that could not be answered and the ones never run counted apart. -->
    {#if firstRun}
      <!-- Before the first run the verdict line below says the sheet is not calculated yet;
           the badge stays empty rather than say it twice. -->
      <span class="sbusy" data-feasibility data-verdict="none"></span>
    {:else}
      {@const look = lookOf(badgeVerdict)}
      <!-- A screen reader hears the verdict when it is final, because the region is busy until then: while
           the table error can change it, and while it is of the inputs before the last change. -->
      <span
        class="vbadge {isUpdating ? 'v-old' : look.cls}"
        style:min-width={isUpdating ? `${badgeWidth}px` : undefined}
        bind:this={badge}
        role="status"
        aria-busy={badgeVerdict === 'calculating' || (!answeredRun && calculation.busy('run'))}
        title={waiting
          ? undefined
          : sheetVerdict === 'no-operating-point'
            ? NO_POINT_TITLE
            : CONTROL_HELP.feasBadge}
        data-feasibility
        data-verdict={isUpdating ? 'updating' : badgeVerdict}
        >{#if isUpdating}updating…{:else}<VerdictGlyph verdict={badgeVerdict} />
          {wordOf(badgeVerdict)}{/if}</span
      >
      {#if badgeStamp}<span class="sheldat" title={CONTROL_HELP.cornerBase} data-badge-stamp
          >{badgeStamp}</span
        >{/if}
    {/if}
    {#if hasCorners && !waiting && !isUnanswered}
      <!-- A count, in a neutral outline: the rows below carry which corners fail. -->
      <span class="compb" title={complianceTitle} data-compliance>{complianceText}</span>
    {/if}
    <span class="sgap"></span>
    {#if busyText}
      <span class="sbusy" role="status" data-busy title={CONTROL_HELP.evaluating}>{busyText}</span>
    {/if}
    <span class="sexp">
      {#if copied}<span class="scopied" role="status">copied ✓</span>{/if}
      <!-- Export: copy the results, the sheet as authored and, when it refers to other sheets,
   flattened, and the netlist. In a narrow sheet the same menu is named "More".
   Escape-to-dismiss is a keyboard ENHANCEMENT on a natively interactive disclosure. -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <details
        class="sexpmenu"
        data-export-menu
        onkeydown={(e) => {
          if (e.key !== 'Escape') return;
          const d = e.currentTarget as HTMLDetailsElement;
          d.open = false;
          (d.querySelector('summary') as HTMLElement | null)?.focus();
        }}
      >
        <summary title="export this sheet"
          ><span class="swide">Export ▾</span><span class="snarrow">More ▾</span></summary
        >
        <div class="sexppop" role="menu">
          <button
            role="menuitem"
            data-copy-results
            title={!result || waiting || isOld ? NOT_YET : CONTROL_HELP.copyResults}
            use:disabledWhy={!result || waiting || isOld ? { reason: NOT_YET, inline: true } : null}
            onclick={(e) => {
              closeMenu(e);
              copyResults();
            }}>copy results</button
          >
          <button
            role="menuitem"
            title={CONTROL_HELP.exportDesign}
            onclick={(e) => {
              closeMenu(e);
              exportDesign();
            }}>design, with its sheet</button
          >
          <button
            role="menuitem"
            title={CONTROL_HELP.exportSheet}
            onclick={(e) => {
              closeMenu(e);
              exportSheet();
            }}>sheet, without numbers</button
          >
          <button
            role="menuitem"
            title={CONTROL_HELP.exportSpice}
            onclick={(e) => {
              const menu = e.currentTarget.closest('details') as HTMLDetailsElement;
              menu.open = false;
              onNetlist(menu.querySelector('summary') ?? undefined);
            }}
            data-spice-open>Netlist…</button
          >
        </div>
      </details>
      {#if onRemove && asksToClose}
        <AskInPlace
          text={`Close ${pair.sheet.title} with its ${written} designs?`}
          act="Close"
          onAct={onRemove}
          onCancel={() => void staysOpen()}
        />
      {:else if onRemove}
        <button
          class="rm sclose"
          bind:this={closeButton}
          onclick={() => {
            if (written > 1) asksToClose = true;
            else onRemove();
          }}
          title="Close this sheet">×</button
        >
      {/if}
    </span>
  </div>
</div>

<style>
  .stitle {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  /* The title of a sheet file can be typed in its place. It reads as a title until it is pointed at. */
  .filetitle {
    field-sizing: content;
    max-width: 100%;
    margin-left: calc(-1 * var(--s-1));
    padding: 0 var(--s-1);
    font: var(--t-title);
    font-size: calc(1.25rem * var(--text-scale));
    line-height: 1.3;
    color: inherit;
    background: none;
    border-color: transparent;
  }
  .filetitle:hover,
  .filetitle:focus {
    border-color: var(--field-edge);
  }
  /* The row above clips what stands outside it. */
  .filetitle:focus-visible {
    outline-offset: -2px;
  }
  .sgap {
    flex: 1 1 0;
  }
  .scopied {
    font-size: var(--head);
    color: var(--ok);
  }
  /* The menu is named Export in a wide sheet and More in a narrow one. */
  .snarrow {
    display: none;
  }
  @container (width < 64rem) {
    .swide {
      display: none;
    }
    .snarrow {
      display: inline;
    }
  }
  /* The count of corners can be longer than a narrow panel is wide, so it wraps. */
  .compb {
    font: var(--t-head);
    font-size: var(--head);
    display: inline-flex;
    align-items: center;
    min-height: var(--h-chip);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid var(--rule);
    font-weight: 500;
    color: var(--muted);
  }

  /* The shared button, at row size. */
  .sexp button {
    font: var(--t-row);
    font-size: var(--row);
    line-height: 1;
    height: var(--h-button);
    padding: 0 0.625rem;
    border-radius: var(--r-button);
    border: 1px solid var(--rule);
    background: var(--bg);
    color: var(--ink);
    cursor: pointer;
    white-space: nowrap;
  }
  .sexp button:hover {
    border-color: var(--field-edge);
  }
  .sexp button:disabled,
  .sexp button:global([aria-disabled='true']) {
    color: var(--faint);
    background: var(--sunk);
    border-color: var(--rule);
    cursor: not-allowed;
  }
  .sexp {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  /* The question at the close button. */
  .sexp:has(:global([data-ask])) {
    gap: var(--s-1) var(--s-3);
  }
  .sexpmenu {
    position: relative;
  }
  .sexpmenu summary {
    list-style: none;
    display: inline-flex;
    align-items: center;
    height: var(--h-button);
    padding: 0 0.625rem;
    cursor: pointer;
    font-size: var(--row);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: var(--r-button);
    white-space: nowrap;
  }
  .sexpmenu summary::-webkit-details-marker {
    display: none;
  }
  .sexpmenu summary:hover,
  .sexpmenu[open] summary {
    border-color: var(--field-edge);
  }
  .sexppop {
    position: absolute;
    right: 0;
    top: calc(100% + 3px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    padding: var(--s-1);
    background: var(--bg);
    border: 1px solid var(--rule);
    border-radius: var(--r-button);
    box-shadow: 0 2px 10px var(--shadow);
  }
  .sexppop button {
    text-align: left;
  }
  /* On a phone the menu spans the sheet's top block, so it never opens past the window's edge. */
  @media (max-width: 600px) {
    .sexpmenu {
      position: static;
    }
    .sexppop {
      top: auto;
      left: 0;
      right: 0;
      margin-top: 3px;
    }
  }
</style>
