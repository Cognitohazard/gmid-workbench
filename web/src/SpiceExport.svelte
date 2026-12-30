<script lang="ts">
  // The netlist export: a dialog over the sheet that previews the netlist written from the run's
  // sized netlist (core `spiceText`) for the simulator that the designer chooses, with the verdict in
  // its header comment, and offers Copy and Download. For a process that the tool has no data of, a row
  // asks for lines of a netlist that runs. The export writes a netlist only for a design the engine
  // found, with its verdict stated, and otherwise refuses, quoting the
  // engine's reason as the sheet panel shows it. Nothing leaves the machine: Download saves a file the
  // browser makes here.
  import { tick } from 'svelte';
  import {
    SIMULATORS,
    spiceText,
    type Line,
    type NetlistDevice,
    type Simulator,
    type SizedNetlist,
    type SpiceTextOptions,
  } from '@gmid/mostab-core';
  import { lookOf, wordOf, type ShownVerdict } from './verdict';
  import { disabledWhy } from './disabled';
  import { copyText, download, fileNameOf } from './export';
  import { symbolHtml } from './labels';
  import {
    asGivenText,
    draftOf,
    keptAfter,
    linesOf,
    processRow,
    rowTables,
    type ExportTable,
    type LinesDraft,
    type ProcessRow,
    type RowTables,
  } from './netlistrows';
  import { keepLines, keepSimulator, keptFor, lastSimulator } from './processlines.svelte';
  import Dialog from './Dialog.svelte';
  import ProcessLinesRow from './ProcessLinesRow.svelte';

  let {
    title,
    verdict,
    net,
    options,
    tableOf,
    refusal,
    onclose,
  }: {
    /** The sheet's title, for the dialog's head and the file name. */
    title: string;
    /** The verdict the panel shows for the run the netlist is written from; undefined where there
     *  was no run. */
    verdict: ShownVerdict | undefined;
    /** The sized netlist, where one can be written. */
    net: SizedNetlist | undefined;
    /** How it is written: model names, the condition, the verdict's reason. */
    options: Omit<SpiceTextOptions, 'operatingPoint' | 'simulator' | 'lines'>;
    /** The table that a transistor is written from, at the condition; none for a generic model name. */
    tableOf: (d: NetlistDevice) => ExportTable | undefined;
    /** Why no netlist is written, with the engine's reason in the panel's words; undefined when one
     *  is. */
    refusal:
      | {
          why: string;
          /** The messages at the fields of the values to correct, each as safe HTML. */
          atFields: readonly { field: string; html: string }[];
          reasons: readonly Line[];
        }
      | undefined;
    onclose: () => void;
  } = $props();

  const simulator = $derived(lastSimulator());
  const form = $derived(SIMULATORS[simulator]);
  const corner = $derived(options.corner ?? '');

  // ── The rows of the processes. A field is open while something is missing, and while it has a draft:
  // from the first entry in it, or a click on `edit`, until it folds.
  let drafts = $state.raw<Readonly<Record<string, LinesDraft>>>({});
  const idOf = (row: RowTables, by: Simulator = simulator): string => `${by} ${row.of} ${row.name}`;
  const setDraft = (id: string, draft: LinesDraft | undefined): void => {
    const { [id]: _gone, ...others } = drafts;
    drafts = draft ? { ...others, [id]: draft } : others;
  };
  const tablesOf = (by: Simulator): RowTables[] =>
    rowTables(net?.devices.flatMap((d) => (d.sized ? (tableOf(d) ?? []) : [])) ?? [], by);
  const rows = $derived(
    tablesOf(simulator).map((t) =>
      processRow(t, simulator, corner, keptFor(t, simulator), drafts[idOf(t)]),
    ),
  );
  let list = $state<HTMLElement>();
  /** A field that has the focus loses it when the dialog closes, and there is no row to fold then. */
  let isClosing = false;
  function close(): void {
    isClosing = true;
    onclose();
  }
  /** What a screen reader is told of a row that changed as a whole. */
  let told = $state('');

  const textOfRow = (row: ProcessRow): string =>
    [
      ...row.facts.flatMap((f) => (f.model ? [`${f.table} is ${f.model}`] : [])),
      ...(row.models ? [`models from ${row.models}`] : []),
      ...(row.isAsGiven ? [asGivenText(row)] : []),
      ...(row.read.asked.length ? [`which model is ${row.read.asked.join(', ')}`] : []),
      ...(row.left.length ? [`left to set: ${row.left.join(', ')}`] : []),
    ].join(', ');
  const tell = (row: ProcessRow): void => void (told = `${row.name}: ${textOfRow(row)}`);

  async function focusOn(row: RowTables, what: 'edit' | 'field'): Promise<void> {
    await tick();
    list
      ?.querySelector(`[data-lines-row="${CSS.escape(row.name)}"]`)
      ?.querySelector<HTMLElement>(`[data-lines-${what}]`)
      ?.focus();
  }

  /** Takes an entry in the field of a row, keeps the lines that it uses, and gives the row after it. */
  function enter(at: RowTables, by: Simulator, draft: LinesDraft): ProcessRow {
    const kept = keptFor(at, by);
    const row = processRow(at, by, corner, kept, draft);
    keepLines(at, by, keptAfter(row, draft, kept));
    setDraft(idOf(at, by), draft);
    return row;
  }
  /** Folds a row where nothing is missing. */
  function fold(row: ProcessRow): boolean {
    if (!row.isComplete) return false;
    setDraft(idOf(row, row.simulator), undefined);
    return true;
  }
  /** A text that came as a whole folds the row, and otherwise the focus stays in the field. */
  function enterWhole(at: RowTables, by: Simulator, draft: LinesDraft): void {
    const row = enter(at, by, draft);
    tell(row);
    void focusOn(row, fold(row) ? 'edit' : 'field');
  }
  function type(row: ProcessRow, text: string, isPasted: boolean): void {
    const { picks } = drafts[idOf(row)] ?? draftOf(keptFor(row, simulator), corner);
    if (isPasted) enterWhole(row, simulator, { text, picks });
    else enter(row, simulator, { text, picks });
  }
  function pick(row: ProcessRow, table: string, model: string): void {
    const { text, picks } = drafts[idOf(row)] ?? draftOf(keptFor(row, simulator), corner);
    tell(enter(row, simulator, { text, picks: { ...picks, [table]: model } }));
  }
  function edit(row: ProcessRow): void {
    setDraft(idOf(row), draftOf(keptFor(row, simulator), corner));
    void focusOn(row, 'field');
  }
  /** Folds the row that the focus left. A click on another simulator can take the focus, and the row of
   *  that one is on screen then. */
  function leave(at: RowTables, by: Simulator): void {
    const draft = drafts[idOf(at, by)];
    if (!draft) return;
    const row = processRow(at, by, corner, keptFor(at, by), draft);
    if (fold(row) && by === simulator) tell(row);
  }
  /** Takes a text that another simulator reads to that one. */
  function use(row: ProcessRow, other: Simulator): void {
    const text = row.text;
    setDraft(idOf(row), undefined);
    keepSimulator(other);
    const at = tablesOf(other).find((t) => t.of === row.of && t.name === row.name);
    if (at) enterWhole(at, other, { text, picks: {} });
  }

  let withPoint = $state(false);
  let copied = $state(false);
  /** Why Copy and Download cannot be used: there is no netlist to copy or save. With a refusal,
   *  its banner is their reason, read with each of them; otherwise it is said in their tooltip. */
  const whyNot = $derived(
    refusal
      ? { reason: 'no netlist is written for this result', by: 'spice-why' }
      : { reason: 'the netlist is not written yet', inline: true },
  );
  const text = $derived(
    !refusal && net
      ? spiceText(net, {
          ...options,
          simulator,
          lines: (d) => {
            const table = tableOf(d);
            return table && linesOf(table, simulator, rows);
          },
          operatingPoint: withPoint,
        })
      : undefined,
  );
  const look = $derived(lookOf(verdict));
  /** Whether the panel gives a reason to quote. */
  const quoted = $derived(!!refusal && refusal.atFields.length + refusal.reasons.length > 0);
  const file = $derived(`${fileNameOf(title)}.${form.extension}`);
  /** Wires the netlist holds or leaves to the outside that the sheet gives no level: the text says
   *  so in a comment, and a simulator needs a source there. */
  const unleveled = $derived(
    text && net
      ? [
          ...new Set([
            ...net.levels.filter((l) => l.value === undefined).map((l) => l.wire),
            ...net.ports.filter((p) => p.level === undefined).map((p) => p.wire),
          ]),
        ]
      : [],
  );

  function save(): void {
    if (!text) return;
    download(file, URL.createObjectURL(new Blob([text], { type: 'text/plain' })), true);
  }
</script>

<Dialog
  title="Netlist · {title}"
  isColumn
  onclose={close}
  data-spice-export={refusal ? 'refused' : 'netlist'}
>
  {#snippet head()}
    {#if verdict}<span class="vchip {look.cls}" data-spice-verdict={verdict}
        ><span class:nearglyph={verdict === 'borderline'} aria-hidden="true">{look.glyph}</span>
        {wordOf(verdict)}</span
      >{/if}
  {/snippet}
  {#if refusal}
    <div class="banner err" id="spice-why" data-spice-refusal>
      <span class="g fail" aria-hidden="true">✗</span>
      <p>
        <b>No netlist for this result.</b>
        {refusal.why} A netlist is written only for a design the engine found.{quoted
          ? " The engine's reason, as the sheet panel shows it:"
          : ''}
      </p>
    </div>
    {#if quoted}
      <blockquote class="quote" data-spice-reason>
        {#each refusal.atFields as { field, html }, k (k)}<p>{field}: {@html html}</p>{/each}
        <!-- A name from the sheet is set apart from the words around it, as on the sheet panel,
               so a block called "in" never reads as the English word. -->
        {#each refusal.reasons as r, k (k)}<p>
            {#each r as seg, j (j)}{#if seg.kind === 'text'}{seg.text}{:else if seg.kind === 'symbol'}{@html symbolHtml(
                  seg.text,
                )}{:else}<code class:name={seg.kind === 'name'}>{seg.text}</code>{/if}{/each}
          </p>{/each}
      </blockquote>
    {/if}
  {:else if text}
    <div class="simulator">
      <span class="k" id="spice-simulator">Simulator</span>
      <span class="seg" role="group" aria-labelledby="spice-simulator">
        {#each Object.entries(SIMULATORS) as [key, { title: name }] (key)}
          <button
            aria-pressed={simulator === key}
            onclick={() => keepSimulator(key as Simulator)}
            data-simulator={key}>{name}</button
          >
        {/each}
      </span>
    </div>
    <div bind:this={list}>
      {#each rows as row (idOf(row))}
        <ProcessLinesRow
          {row}
          isOpen={!row.isComplete || drafts[idOf(row)] !== undefined}
          onText={(typed, isPasted) => type(row, typed, isPasted)}
          onPick={(table, model) => pick(row, table, model)}
          onEdit={() => edit(row)}
          onLeave={() => isClosing || leave(row, row.simulator)}
          onUse={(other) => use(row, other)}
        />
      {/each}
    </div>
    <p class="vh" role="status" data-lines-told>{told}</p>
    {#if unleveled.length}
      <div class="banner warn" data-spice-unleveled>
        <span class="g near" aria-hidden="true">!</span>
        <p>
          The sheet holds no voltage on {unleveled.join(', ')}: the netlist leaves {unleveled.length ===
          1
            ? 'it'
            : 'them'} without a source. Give {unleveled.length === 1 ? 'it' : 'them'} one before simulating.
        </p>
      </div>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre data-spice-text tabindex="0" aria-label="netlist">{text}</pre>
  {/if}
  {#snippet foot()}
    {#if !refusal}
      <label class="pt">
        <input type="checkbox" bind:checked={withPoint} data-spice-op />
        include the operating point as comments
      </label>
    {/if}
    <span class="sp"></span>
    <span class="act">
      <button
        class="btn"
        use:disabledWhy={text ? null : whyNot}
        onclick={() => text && copyText(text, (on) => (copied = on))}
        data-spice-copy>{copied ? 'Copied ✓' : 'Copy'}</button
      >
      <button
        class="btn primary"
        use:disabledWhy={text ? null : whyNot}
        onclick={save}
        data-spice-download>Download .{form.extension}</button
      >
    </span>
  {/snippet}
</Dialog>

<style>
  .sp {
    flex: 1;
  }
  .act {
    display: flex;
    gap: var(--s-2);
  }
  .simulator {
    display: grid;
    grid-template-columns: 7rem minmax(0, 1fr);
    gap: var(--s-1) var(--s-2);
    align-items: center;
    margin-bottom: var(--s-3);
  }
  .simulator .seg {
    justify-self: start;
  }
  .k {
    color: var(--muted);
  }
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  pre {
    margin: 0;
    font: 0.75rem/1.5 var(--mono);
    background: var(--sunk);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    padding: var(--s-2) var(--s-3);
    overflow: auto;
    min-height: 8rem;
  }
  .banner {
    margin-bottom: var(--s-2);
  }
  .quote {
    margin: var(--s-2) 0 0;
    padding: var(--s-2) var(--s-3);
    border-left: 3px solid var(--rule);
    background: var(--sunk);
    font: 0.71875rem/1.45 var(--mono);
    overflow-wrap: anywhere;
    max-height: 40vh;
    overflow: auto;
  }
  .quote p {
    margin: 0 0 var(--s-1);
  }
  .quote code {
    font: inherit;
  }
  /* A name from the sheet, marked as the sheet panel marks one. */
  .quote code.name {
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  .pt {
    display: flex;
    gap: var(--s-1);
    align-items: center;
    font-size: 0.78125rem;
  }
  @media (width < 640px) {
    .simulator {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .vchip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--h-chip);
    padding: 0 8px;
    border-radius: var(--r-chip);
    font: var(--t-head);
    white-space: nowrap;
  }
</style>
