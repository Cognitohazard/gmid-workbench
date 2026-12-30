<script lang="ts">
  // The circuit of a sheet file without drain effects: where they are ignored, and the values that the
  // tool finds for that circuit beside those of the design. The design comes from the full circuit alone.
  import {
    SIMPLIFICATION_LABEL,
    formatDisplay,
    simplifiedText,
    sheetFile,
    undeterminedText,
    type Line,
    type SimplifiedReport,
  } from '@gmid/mostab-core';
  import { tick, type Snippet } from 'svelte';
  import FileValue from './FileValue.svelte';
  import { idOf, type FieldView } from './filefields';
  import type { CountedFile, SimplifiedRow } from './filerows';
  import type { FileValues } from './filevalues';
  import { asTool, nameHtml, qLabel, symbolHtml } from './labels';
  import {
    drainOfDesign,
    freePlaces,
    ignoredIn,
    movedTo,
    placesToCover,
    statementOf,
    withoutStatement,
    type CoveredPlace,
  } from './simplifications';

  let {
    counted,
    rows,
    values,
    report,
    noReport,
    decides = false,
    field,
    below,
    onChange,
    onFocusField,
  }: {
    counted: CountedFile;
    rows: readonly SimplifiedRow[];
    values: FileValues;
    /** What the tool found for the simplified circuit. */
    report?: SimplifiedReport;
    /** Why the design on the screen has no such report. Absent while it is not calculated. */
    noReport?: string;
    /** Whether the verdict rests on a proof in that report. */
    decides?: boolean;
    field: Snippet<[FieldView, { onType: (text: string) => string | undefined }]>;
    /** The message under a field, by the id of the field. */
    below: Snippet<[string]>;
    /** Makes a change, or gives the reason why it can't be made. */
    onChange: (change: sheetFile.Change) => string | undefined;
    onFocusField: (id: string) => void;
  } = $props();

  const { name: IGNORED, held: HELD, gate: GATE, typed: TYPED } = SIMPLIFICATION_LABEL;
  const GROUPS = ['block', 'transistor'] as const;

  const { file, pair } = $derived(counted);
  const free = $derived(freePlaces(file));
  /** The row that waits for a typed V_DS, where the design has none to start at. */
  let waiting = $state<string>();
  let section = $state<HTMLElement>();

  const idFor = (place: CoveredPlace): string => idOf(statementOf(place));
  const pathId = (place: CoveredPlace): string => idOf(place.path);

  async function focus(selector: string, id?: string): Promise<void> {
    await tick();
    [...(section?.querySelectorAll<HTMLElement>(selector) ?? [])]
      .find((e) => id === undefined || e.closest<HTMLElement>('[data-row]')?.dataset.row === id)
      ?.focus();
  }

  function add(place: CoveredPlace): void {
    onChange(ignoredIn(pair, place));
    void focus('[data-covers]', idFor(place));
  }
  function move(from: CoveredPlace, to: CoveredPlace): void {
    onChange(movedTo(pair, from, to));
    void focus('[data-covers]', idFor(to));
  }
  function remove(place: CoveredPlace): void {
    onChange(withoutStatement(pair, place));
    void focus('[data-ignore]');
  }
  function hold({ place, held }: SimplifiedRow, isTyped: boolean): void {
    const start = isTyped ? drainOfDesign(counted.lines, place, values.numberOf) : undefined;
    waiting = isTyped && start === undefined ? held.id : undefined;
    onChange(ignoredIn(pair, place, start));
    if (isTyped) onFocusField(held.id);
  }

  /** Types the V_DS of a row. An empty one goes back to V_GS and takes its field away, so the cursor goes to
   *  the control before it. */
  function type({ place, held }: SimplifiedRow, typed: string): string | undefined {
    const hadCursor = document.activeElement?.getAttribute('data-field') === held.id;
    const refused = onChange(sheetFile.typeValue(pair, held.path, typed));
    if (refused !== undefined || typed.trim() !== '') return refused;
    waiting = undefined;
    if (hadCursor) void focus('[data-held]', idFor(place));
    return undefined;
  }

  const choicesFor = (place: CoveredPlace) =>
    placesToCover(file).filter(
      (p) => pathId(p) === pathId(place) || free.some((f) => pathId(f) === pathId(p)),
    );

  const text = $derived(report && simplifiedText(report, { rows: true, decides }));
  /** Each value of the simplified circuit, and then each voltage that has none there. */
  const found = $derived([
    ...Object.entries(report?.values ?? {}).map(([name, value]) => ({ name, value })),
    ...(report?.undetermined ?? []).map((name) => ({ name, value: undefined })),
  ]);
</script>

<!-- "V_DS held at" with the letters of the constant. -->
{#snippet heldAt()}{@html qLabel(HELD.split(' ')[0])} {HELD.split(' ').slice(1).join(' ')}{/snippet}

{#snippet sentence(line: Line)}
  {#each line as part, i (i)}{#if part.kind === 'text'}{asTool(
        part.text,
      )}{:else if part.kind === 'symbol'}{@html symbolHtml(part.text)}{:else}<code>{part.text}</code
      >{/if}{/each}
{/snippet}

{#snippet sentences()}
  {#each text?.segments ?? [] as line, k (k)}<p class="how">{@render sentence(line)}</p>{/each}
{/snippet}

<section bind:this={section} aria-label="Simplified circuit" data-simplified-circuit>
  {#if !rows.length}
    <button type="button" class="link" data-ignore onclick={() => add(placesToCover(file)[0])}
      >+ ignore drain effects</button
    >
  {:else}
    <h3>
      <span>Simplified circuit</span>
      {#if free.length}<button
          type="button"
          class="link"
          data-ignore
          onclick={() => add(free.find(({ kind }) => kind === 'transistor') ?? free[0])}
          >+ another</button
        >{/if}
    </h3>
    {#each rows as row (idFor(row.place))}
      {@const { place, held } = row}
      {@const isTyped = held.text !== '' || waiting === held.id}
      <div class="row" data-row={idFor(place)}>
        <span class="part"
          >{IGNORED} in
          <select
            class="sel"
            aria-label="Where drain effects are ignored"
            data-covers
            value={pathId(place)}
            onchange={(e) => {
              const to = choicesFor(place).find((p) => pathId(p) === e.currentTarget.value);
              if (to) move(place, to);
            }}
          >
            {#each choicesFor(place).filter((p) => p.kind === 'sheet') as p (pathId(p))}
              <option value={pathId(p)}>{p.name}</option>
            {/each}
            {#each GROUPS as kind (kind)}
              {@const ofKind = choicesFor(place).filter((p) => p.kind === kind)}
              {#if ofKind.length}<optgroup label={kind}>
                  {#each ofKind as p (pathId(p))}<option value={pathId(p)}>{p.name}</option>{/each}
                </optgroup>{/if}
            {/each}
          </select></span
        >
        <span class="part"
          ><span>{@render heldAt()}</span>
          <select
            class="sel"
            aria-label="What V_DS is held at in {place.name}"
            data-held
            value={isTyped ? 'typed' : 'gate'}
            onchange={(e) => hold(row, e.currentTarget.value === 'typed')}
          >
            <option value="gate">{GATE}</option>
            <option value="typed">{TYPED}</option>
          </select>
          {#if isTyped}{@render field(held, { onType: (typed) => type(row, typed) })}{/if}</span
        >
        <button
          type="button"
          class="link remove"
          aria-label="remove: drain effects ignored in {place.name}"
          onclick={() => remove(place)}>remove</button
        >
        {@render below(held.id)}
      </div>
    {/each}

    {#if report?.outcome === 'found' && found.length}
      <table data-simplified-values>
        <thead>
          <tr>
            <th><span class="hidden">value</span></th>
            <th>simplified circuit</th>
            <th>design</th>
          </tr>
        </thead>
        <tbody>
          {#each found as { name, value } (name)}
            {@const what = nameHtml(name)}
            <tr data-value={name} class:explained={value === undefined}>
              <th scope="row">{@html what}</th>
              <td
                >{#if value === undefined}<span class="none">not determined</span>{:else}<span
                    class="simplified"
                    >{formatDisplay(value, report.units?.[name], undefined, false, true)}</span
                  >{/if}</td
              >
              <td><FileValue {what} value={values.valueFor(name)} /></td>
            </tr>
            {#if value === undefined}
              <tr data-why={name}>
                <td class="why" colspan="3">{@render sentence(undeterminedText(name))}</td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
      <details data-how-found>
        <summary>how it was found</summary>
        {@render sentences()}
      </details>
    {:else if report}
      <div data-not-found>{@render sentences()}</div>
    {:else if noReport}<p class="how quiet" data-no-report>{noReport}</p>{/if}
  {/if}
</section>

<style>
  section {
    min-width: 0;
    margin-bottom: var(--s-4);
  }
  h3 {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    min-height: 1.25rem;
    margin: 0;
    padding-bottom: var(--s-1);
    font: var(--t-head);
    font-size: calc(0.8125rem * var(--text-scale));
    border-bottom: 1px solid var(--muted);
  }
  .link {
    padding: 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  h3 .link {
    line-height: 1rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    padding: var(--s-1) 0;
  }
  .row + .row {
    border-top: 1px solid var(--rule);
  }
  .part {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .remove {
    margin-left: auto;
  }
  /* As wide as the place that is picked, and not as the longest name of the list. */
  select {
    max-width: 14rem;
    field-sizing: content;
  }
  .row :global(.below) {
    flex-basis: 100%;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: calc(0.8125rem * var(--text-scale));
  }
  th,
  td {
    padding: var(--s-1) 0;
    text-align: right;
    border-bottom: 1px solid var(--rule);
  }
  thead th {
    font: var(--t-note);
    color: var(--muted);
  }
  th:first-child {
    text-align: left;
  }
  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  /* A value of the simplified circuit is never one of the design. */
  .simplified {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    font-style: italic;
    color: var(--sim);
    border-bottom: 1px dotted var(--sim);
  }
  .none,
  .why {
    font: var(--t-note);
    color: var(--muted);
  }
  .why {
    text-align: left;
  }
  /* The reason belongs to the row above it. */
  .explained > * {
    border-bottom: 0;
  }
  .explained + tr > td {
    padding-top: 0;
  }
  details {
    margin-top: var(--s-2);
  }
  summary {
    font: var(--t-note);
    color: var(--accent);
    cursor: pointer;
  }
  .how {
    margin: var(--s-1) 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .quiet {
    font: var(--t-note);
    color: var(--muted);
  }
  code {
    font-family: var(--mono);
  }
</style>
