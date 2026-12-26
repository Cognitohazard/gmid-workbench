<script lang="ts">
  // The import screen: one row per table, grouped by the process its file declares, with its
  // device, its polarity and its value in each of the bench's condition dimensions. Opened on a batch
  // of new files, of which only the start is read, and reopened on the tables already loaded.
  // A value the importer filled in by itself is shown in grey; one the designer types, or one read
  // from the file's own header when a dimension is added, is declared. Every QA finding on a loaded table
  // is counted on its row and listed in place. The values of a new file are not read yet, so its row
  // says nothing about them. Nothing here is stored or sent anywhere: the bench
  // applies the result.
  import {
    dimensionName,
    missingInputNotes,
    type ConditionDimension,
    type TableStart,
  } from '@gmid/mostab-core';
  import {
    addDimension,
    applyRows,
    deviceFit,
    groupSummary,
    plural,
    isAssumed,
    polarityLabel,
    processGroups,
    qaSummary,
    removeDimension,
    rowFingers,
    typed,
    withDimensions,
    type Identity,
    type ImportRow,
  } from './importscreen';
  import { markNames, unavailableNames } from './labels';
  import { canRemember } from './places';
  import type { SaveOffer } from './saveoffer';

  let {
    mode,
    rows: initialRows,
    dimensions: initialDimensions,
    failed = [],
    bench = [],
    stored,
    offerOf,
    onconfirm,
    oncancel,
  }: {
    /** 'new': a batch of files about to be imported; 'stored': the tables already loaded. */
    mode: 'new' | 'stored';
    rows: ImportRow[];
    dimensions: readonly ConditionDimension[];
    /** Files in the batch that could not be read, by name, with why. */
    failed?: readonly { name: string; error: string }[];
    /** The tables on the bench, and those whose files are still read: their devices are offered when a row's device is changed, and
     *  a row named as one of them says whether it joins it. */
    bench?: readonly TableStart[];
    /** Whether a new batch is kept in this browser after import or for this session only. */
    stored?: boolean;
    /** The offer to write the tables of these rows as table files, where there is one. */
    offerOf?: (rows: readonly ImportRow[]) => SaveOffer | undefined;
    /** Apply the screen, with the identity that each row gives its table, and with the offer that the
     *  designer took. Resolves to why the bench refuses that identity, per row (or undefined); when none is
     *  refused the bench has applied every row. */
    onconfirm: (
      dimensions: ConditionDimension[],
      rows: ImportRow[],
      identities: Identity[],
      save: SaveOffer | undefined,
    ) => Promise<(string | undefined)[]>;
    oncancel: () => void;
  } = $props();

  // The screen edits copies; nothing reaches the bench until the designer confirms.
  // svelte-ignore state_referenced_locally
  let rows = $state<ImportRow[]>(initialRows.map((r) => ({ ...r })));
  // svelte-ignore state_referenced_locally
  let dimensions = $state<ConditionDimension[]>([...initialDimensions]);
  let removed = $state<string[]>([]);
  let newName = $state('');
  let newKind = $state<ConditionDimension['kind']>('text');
  let addError = $state<string | null>(null);
  const offer = $derived(offerOf?.(rows));
  let isSaving = $state(true);

  const dimNames = $derived(dimensions.map((d) => dimensionName(d.name)));
  const groups = $derived(processGroups(rows));
  /** The rows whose QA list is open. */
  let qaOpen = $state<number[]>([]);
  const toggleQA = (i: number): void => {
    qaOpen = qaOpen.includes(i) ? qaOpen.filter((k) => k !== i) : [...qaOpen, i];
  };
  const GLYPH = { ok: '✓', near: '!', fail: '✗' } as const;
  /** An item's glyph by severity: a note is marked as information, not as a limit reached. */
  const ITEM = {
    error: ['fail', '✗'],
    warning: ['near', '!'],
    info: ['und', 'i'],
  } as const;
  const files = $derived(new Set(rows.map((r) => r.name)).size + failed.length);
  const FILLED = 'filled in: the file does not declare it';
  /** What describes a row's field: that the importer filled it in, and the row's refusal. */
  const describedBy = (assumed: boolean, i: number): string | undefined =>
    [assumed ? 'import-filled' : '', rows[i].error ? `rowerr-${i}` : '']
      .filter(Boolean)
      .join(' ') || undefined;
  const cap = (n: string): string => n.charAt(0).toUpperCase() + n.slice(1);
  /** The finger widths, a column only where one device has several: two files at one condition then don't
   *  look like doubles, and a wrong width in a header is seen before the import. */
  const fingers = $derived(rowFingers(rows, bench));
  const cols = $derived(dimNames.length + 4 + (fingers ? 1 : 0) + (mode === 'stored' ? 1 : 0));
  const subtitle = $derived(
    `${mode === 'new' ? `from ${plural(files, 'file', 'files')}` : plural(rows.length, 'table', 'tables')} · ${plural(groups.length, 'process', 'processes')}`,
  );
  /** Every device a row can be assigned to without typing it: the bench's and the batch's, as
   *  their files name them (not as a row is being retyped). */
  const deviceChoices = $derived([
    ...new Set([...bench.map((t) => t.id.device), ...rows.map((r) => r.table.id.device)]),
  ]);
  /** A row named as a device on the bench that it does not join, because its process namespace
   *  or polarity differs: said on the row, since the two would otherwise read as one name. */
  const apart = (r: ImportRow): boolean =>
    r.declared.includes('device') && deviceFit(r.table, r.cells.device ?? '', bench) === 'apart';
  /** Headers the files declared that are not dimensions yet: what a designer is likely to add. */
  const offered = $derived(
    [
      ...new Set(
        rows.flatMap((r) => Object.keys(r.table.meta.extra ?? {}).map((k) => dimensionName(k))),
      ),
    ].filter((n) => n !== '' && n !== 'device' && !dimNames.includes(n)),
  );

  function add(name: string, kind: ConditionDimension['kind']): void {
    const r = addDimension(dimensions, rows, name, kind);
    if (!r.ok) {
      addError = r.error;
      return;
    }
    addError = null;
    dimensions = r.dimensions;
    rows = r.rows;
    removed = removed.filter((n) => n !== dimensionName(name));
    newName = '';
  }

  /** A header offered as a dimension is a number when every file that declares it writes one. */
  function kindOfHeader(name: string): ConditionDimension['kind'] {
    const vals = rows
      .map((r) => Object.entries(r.table.meta.extra ?? {}).find(([k]) => dimensionName(k) === name))
      .filter((e) => e !== undefined)
      .map(([, v]) => String(v).trim());
    return vals.length && vals.every((v) => v !== '' && Number.isFinite(Number(v)))
      ? 'number'
      : 'text';
  }

  function remove(name: string): void {
    const r = removeDimension(dimensions, rows, name);
    dimensions = r.dimensions;
    rows = r.rows;
    if (!removed.includes(name)) removed = [...removed, name];
  }

  /** While the bench applies the screen, which reads the values of each table that changes. */
  let applying = $state(false);
  async function confirm(): Promise<void> {
    const applied = applyRows(rows, dimensions, removed);
    rows = applied.rows;
    if (applying || applied.identities.some((t) => t === undefined)) return;
    applying = true;
    const refused = await onconfirm(
      $state.snapshot(dimensions) as ConditionDimension[],
      rows,
      $state.snapshot(applied.identities) as Identity[],
      isSaving ? offer : undefined,
    ).finally(() => (applying = false));
    if (refused.some((e) => e)) rows = rows.map((r, i) => ({ ...r, error: refused[i] }));
  }

  /** Adds the rows of files that were chosen while the screen is open, made with the dimensions `before`. */
  export function join(more: readonly ImportRow[], before: readonly ConditionDimension[]): void {
    rows = [...rows, ...withDimensions(more, before, dimensions)];
  }

  function onkey(e: KeyboardEvent): void {
    if (e.key === 'Escape') oncancel();
  }
</script>

<div
  class="importscreen"
  role="dialog"
  aria-modal="true"
  tabindex="-1"
  aria-labelledby="import-title"
  data-import-screen={mode}
  onkeydown={onkey}
>
  <div class="title">
    <h2 id="import-title">
      {mode === 'new'
        ? `Import ${plural(rows.length, 'table', 'tables')}`
        : 'Conditions of the loaded tables'}
    </h2>
    <span class="sub" data-import-sub>{subtitle}</span>
  </div>
  <p class="note">
    One row per table: the process and device it characterizes and the condition it was
    characterized at. A value shown in grey was filled in because the file does not declare it; type
    over it to declare it.
  </p>
  {#if failed.length}
    <div class="banner err" data-import-failed>
      <span class="g fail" aria-hidden="true">✗</span>
      <div>
        <p>
          {plural(failed.length, 'file is', 'files are')} not imported:
        </p>
        <ul class="failed">
          {#each failed as f (f.name)}
            <li data-failed={f.name}><span class="v">{f.name}</span>: {f.error}</li>
          {/each}
        </ul>
      </div>
    </div>
  {/if}
  <div class="grid">
    <table class="it">
      <thead>
        <tr>
          <th>{mode === 'new' ? 'File' : 'Table'}</th>
          <th>Process</th>
          <th>Device</th>
          {#if fingers}<th>Finger</th>{/if}
          <th>Polarity</th>
          {#each dimensions as d (dimensionName(d.name))}
            {@const n = dimensionName(d.name)}
            <th data-dim={n} data-kind={d.kind} title="{n}: a {d.kind} in every table's condition">
              {cap(n)}{d.unit ? ` (${d.unit})` : ''}
              <button
                class="dimrm"
                onclick={() => remove(n)}
                title="take {n} out of every table's condition"
                aria-label="remove dimension {n}">×</button
              >
            </th>
          {/each}
          {#if mode === 'stored'}<th>QA</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each groups as g (g.process)}
          <tr class="gp" data-process-group={g.process}>
            <td colspan={cols}>
              {#if g.process}<span class="v">{g.process}</span>{:else}no process declared{/if}
              · {groupSummary(rows, g, dimNames)}
            </td>
          </tr>
          {#each g.rows as i (i)}
            {@const r = rows[i]}
            {@const sum = r.warnings && qaSummary(r.warnings)}
            <tr data-row={r.name} class:bad={!!r.error}>
              <td class="file v">{r.name}</td>
              <td class="v" data-process>
                {#if g.process}{g.process}{:else}<span class="faint">not declared</span>{/if}
              </td>
              <td class="device">
                <span class="fld" class:bad={!!r.error}>
                  <input
                    data-cell="device"
                    class:assumed={isAssumed(r, 'device')}
                    data-assumed={isAssumed(r, 'device') ? 'device' : undefined}
                    title={isAssumed(r, 'device') ? FILLED : undefined}
                    aria-describedby={describedBy(isAssumed(r, 'device'), i)}
                    aria-invalid={r.error ? 'true' : undefined}
                    list="import-devices"
                    value={r.cells.device ?? ''}
                    placeholder="device"
                    aria-label="{r.name} device"
                    oninput={(e) =>
                      (rows[i] = typed(r, 'device', (e.currentTarget as HTMLInputElement).value))}
                  />
                </span>
                {#if apart(r)}<div class="rng out" data-device-apart>
                    a device of its own: the {r.cells.device.trim()} on the bench declares another process
                    or polarity
                  </div>{/if}
              </td>
              {#if fingers}
                <td class="v" data-finger
                  >{#if fingers[i]}{fingers[i]}{:else}<span class="faint">not declared</span
                    >{/if}</td
                >
              {/if}
              <td class="v" data-polarity>
                {polarityLabel(r.table) ?? ''}{#if !r.table.meta.polarity}<span class="faint"
                    >not declared</span
                  >{/if}
              </td>
              {#each dimNames as n (n)}
                {@const assumed = isAssumed(r, n)}
                <td>
                  <span class="fld" class:bad={!!r.error}>
                    <input
                      class="cond"
                      data-cell={n}
                      class:assumed
                      data-assumed={assumed ? n : undefined}
                      title={assumed ? FILLED : undefined}
                      aria-describedby={describedBy(assumed, i)}
                      aria-invalid={r.error ? 'true' : undefined}
                      value={r.cells[n] ?? ''}
                      placeholder="not set"
                      aria-label="{r.name} {n}"
                      oninput={(e) =>
                        (rows[i] = typed(r, n, (e.currentTarget as HTMLInputElement).value))}
                    />
                  </span>
                </td>
              {/each}
              {#if sum}
                <td class="qa-cell" data-qa={sum.status}>
                  {#if sum.status === 'ok'}
                    <span class="g ok" aria-hidden="true">✓</span> no warnings
                  {:else}
                    <button
                      class="btn quiet"
                      data-qa-toggle={r.name}
                      aria-expanded={qaOpen.includes(i)}
                      aria-controls={qaOpen.includes(i) ? `qa-${i}` : undefined}
                      onclick={() => toggleQA(i)}
                      ><span class="g {sum.status}" aria-hidden="true">{GLYPH[sum.status]}</span>
                      {sum.text}</button
                    >
                  {/if}
                </td>
              {/if}
            </tr>
            {#if qaOpen.includes(i)}
              <tr class="qalist" id="qa-{i}" data-qa-list={r.name}>
                <td colspan={cols}>
                  <ul class="pin">
                    {#each r.warnings ?? [] as w, k (k)}
                      {@const [st, glyph] = ITEM[w.severity]}
                      <li data-severity={w.severity}>
                        <span class="g {st}" aria-hidden="true">{glyph}</span>
                        <span
                          ><span class="v rule">{w.rule}</span>
                          {w.message}{#if w.location}<span class="loc">{` · ${w.location}`}</span
                            >{/if}</span
                        >
                      </li>
                    {/each}
                  </ul>
                </td>
              </tr>
            {/if}
            {@const lacks = missingInputNotes(r.table)}
            {#if lacks.length && !r.error}
              {@const names = unavailableNames(r.table)}
              <!-- What this table cannot give, said at import: not a QA finding, since a valid
                   export may leave an optional column out. -->
              <tr class="lacks" data-lacks={r.name}>
                <td colspan={cols}
                  >{@html lacks
                    .map((n) => markNames(n.message, names.quantities, names.columns))
                    .join(' · ')}</td
                >
              </tr>
            {/if}
            {#if r.error}
              <tr class="rowerr">
                <td colspan={cols} data-row-error={r.name} id="rowerr-{i}">
                  <div class="pin">
                    <span class="g fail" aria-hidden="true">✗</span>{r.error}
                  </div>
                </td>
              </tr>
            {/if}
          {/each}
        {/each}
      </tbody>
    </table>
    <span id="import-filled" hidden>{FILLED}</span>
    <datalist id="import-devices">
      {#each deviceChoices as d (d)}<option value={d}></option>{/each}
    </datalist>
  </div>
  <div class="adddim">
    <span class="lab">Add a dimension</span>
    {#each offered as n (n)}
      <button
        class="btn"
        data-offer={n}
        onclick={() => add(n, kindOfHeader(n))}
        title="from the files' # {n}: header">+ {n}</button
      >
    {/each}
    <span class="fld" class:bad={!!addError}>
      <input bind:value={newName} placeholder="name" aria-label="new dimension name" data-new-dim />
    </span>
    <select class="sel" bind:value={newKind} aria-label="new dimension kind" data-new-kind>
      <option value="text">text</option>
      <option value="number">number</option>
    </select>
    <button class="btn" onclick={() => add(newName, newKind)} data-add-dim>Add</button>
    {#if addError}<span class="rng bad" data-add-error>{addError}</span>{/if}
  </div>
  <div class="actions">
    <button class="btn primary" onclick={confirm} aria-busy={applying} data-import-confirm
      >{mode === 'new' ? `Import ${plural(rows.length, 'table', 'tables')}` : 'Apply'}</button
    >
    <button class="btn" onclick={oncancel} data-import-cancel>Cancel</button>
    {#if offer}
      <span class="note" data-save-offer>
        <label class="save"
          ><input type="checkbox" bind:checked={isSaving} data-save-tables />
          {#if !canRemember()}save as .gmid files{:else if offer.folder}save as .gmid in
            <span>{offer.folder.name}</span>{:else}save as .gmid in a folder that you choose{/if}</label
        >
        · {offer.why}{offer.isLost && !isSaving
          ? '. The tables that do not fit are gone when you close the page.'
          : ''}
      </span>
    {:else if mode === 'new'}
      <span class="note" data-import-retention>
        {stored
          ? 'Stored in this browser after import.'
          : 'For this session only: not kept in this browser.'} Nothing leaves the machine.
      </span>
    {/if}
  </div>
</div>

<style>
  .importscreen {
    position: fixed;
    inset: 5vh 5vw auto;
    max-height: 90vh;
    overflow: auto;
    z-index: 50;
    background: var(--bg);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 8px;
    box-shadow: 0 8px 32px var(--shadow);
    padding: var(--s-3) var(--s-4) var(--s-4);
    font: var(--t-row);
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-3);
    align-items: baseline;
  }
  h2 {
    margin: 0;
    font: var(--t-title);
  }
  .sub {
    color: var(--muted);
  }
  .note {
    margin: var(--s-1) 0 var(--s-3);
    color: var(--muted);
    max-width: 90ch;
  }
  .banner {
    margin-bottom: var(--s-3);
  }
  .failed {
    margin: 0;
    padding-left: 1.1rem;
  }
  .grid {
    overflow-x: auto;
  }
  table.it {
    border-collapse: collapse;
    width: 100%;
  }
  .it th {
    font: var(--t-head);
    color: var(--muted);
    text-align: left;
    border-bottom: 1px solid var(--ink);
    padding: 3px 10px 3px 0;
    white-space: nowrap;
  }
  .it td {
    border-bottom: 1px solid var(--rule);
    height: 28px;
    padding: 0 10px 0 0;
    white-space: nowrap;
  }
  .it td.file {
    font-size: 0.78125rem;
  }
  .it tr.gp td {
    font: var(--t-head);
    color: var(--ink);
    background: var(--sunk);
    padding-left: 6px;
    height: 24px;
  }
  .it .fld input {
    width: 7rem;
  }
  .it .fld input.cond {
    width: 4.5rem;
  }
  /* A value the importer filled in: grey until the designer types over it. */
  .it .fld input.assumed {
    color: var(--faint);
    font-style: italic;
  }
  .faint {
    color: var(--faint);
  }
  .it td .rng {
    white-space: normal;
    max-width: 22rem;
  }
  .it tr.bad td {
    background: var(--fail-tint);
  }
  .it tr.rowerr td {
    color: var(--fail);
    white-space: normal;
    padding: 2px 0 4px 6px;
  }
  .it tr.qalist td {
    background: var(--sunk);
    white-space: normal;
    padding: 4px 12px 6px 6px;
    font-size: 0.78125rem;
    line-height: 1.25rem;
  }
  /* A line under a row stays in view when the table scrolls sideways in a narrow window. */
  .pin {
    position: sticky;
    left: 6px;
    max-width: calc(90vw - 3rem);
  }
  .qalist ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .qalist li {
    display: flex;
    gap: var(--s-1);
    align-items: baseline;
  }
  .qalist .rule {
    color: var(--muted);
    margin-right: var(--s-1);
  }
  .qalist .loc {
    color: var(--faint);
  }
  .lacks td {
    color: var(--muted);
    font-size: 0.85em;
  }
  .lacks :global(code) {
    font-family: var(--mono);
  }
  .qa-cell .btn.quiet {
    padding: 0 4px;
    margin-left: -4px;
  }
  .dimrm {
    border: none;
    background: none;
    color: var(--faint);
    padding: 0 0.2rem;
    cursor: pointer;
  }
  .dimrm:hover {
    color: var(--ink);
  }
  .adddim,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
    margin-top: var(--s-3);
  }
  .adddim .lab {
    font: var(--t-head);
    color: var(--muted);
  }
  .adddim .fld input {
    width: 8rem;
    font: var(--t-row);
  }
  .actions .note {
    margin: 0 0 0 var(--s-2);
  }
  .save {
    color: var(--ink);
  }
  .save span {
    font-family: var(--mono);
  }
</style>
