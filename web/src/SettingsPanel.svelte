<script lang="ts" module>
  export type SettingsSection = 'stored' | 'solver' | 'appearance' | 'export';
  /** One device table as Stored data lists it: stored in this browser, for this session only, or a
   *  stored record that could not be restored. */
  export type TableRow = {
    key: string;
    name: string;
    /** The table's condition as the header's chips name it; unset on a record not restored. */
    condition?: string;
    bytes?: number;
    importedAt?: number;
    stored: boolean;
    /** Set on a stored record that is not on the bench (it could not be restored). */
    note?: string;
  };
  /** A sheet on the dashboard, kept with the layout, and the designs of it that were kept. */
  export type SheetRow = {
    id: string;
    title: string;
    tab: string;
    bytes: number;
    kept: readonly { at: number; bytes: number }[];
  };
  /** The device picks the process switch remembered for one pair of processes. */
  export type PicksRow = { key: string; label: string; text: string };
</script>

<script lang="ts">
  // Settings: one panel opened from the ⚙ in the header, its sections listed on the left and one
  // shown at a time. Stored data lists exactly what this browser keeps for the app, each item with
  // its size and a way to delete it; nothing leaves the machine. Solver holds the engine's
  // tolerances and caps; Appearance the theme and sizes; Export names the formats the export
  // menus write. The bench state stays in App, which passes it in with the actions on it.
  import { tick } from 'svelte';
  import { formatQuantity, SIMULATORS } from '@gmid/mostab-core';
  import SolverSettings from './SolverSettings.svelte';
  import { keptNames, stampText } from './clock';
  import { CONTROL_HELP } from './help';
  import { disabledWhy } from './disabled';
  import { FONT_RANGE, TEXT_SCALE_RANGE, type Settings, type Theme } from './settings';
  import { describeBinding } from './families';
  import { forgetTable, keptTables } from './netlistimport.svelte';
  import { linesText } from './netlistrows';
  import { allKept, keepLines } from './processlines.svelte';
  import { KEY_LABELS, storedKeys } from './storage';
  import { earlierSheets } from './earliersheets';
  import { saveJson } from './export';
  import { opened } from './opensheet';
  import { mySheets, removeMySheet, shelf } from './sheetlib.svelte';

  let {
    open = $bindable(false),
    section = $bindable<SettingsSection>('stored'),
    settings = $bindable(),
    tables,
    sheets,
    sheetsHeld = false,
    onSetStored,
    onDeleteTable,
    onDeleteSheet,
    onDeleteKept,
    onDeleteEverything,
    onClearTables,
    picks = [],
    onForgetPicks,
  }: {
    open: boolean;
    section: SettingsSection;
    settings: Settings;
    tables: readonly TableRow[];
    sheets: readonly SheetRow[];
    /** The restored layout is held unsaved, so a sheet deleted from it would still be stored. */
    sheetsHeld?: boolean;
    onSetStored: (key: string, stored: boolean) => void;
    onDeleteTable: (key: string) => void;
    onDeleteSheet: (id: string) => void;
    onDeleteKept: (id: string, at: number) => void;
    /** Resolves once the stored tables are deleted (or the delete has failed and said so). */
    onDeleteEverything: () => Promise<void>;
    /** Take every table off the bench and delete the stored copies, keeping the layout. */
    onClearTables?: () => void;
    picks?: readonly PicksRow[];
    onForgetPicks?: (key: string) => void;
  } = $props();

  const SECTIONS: { id: SettingsSection; label: string }[] = [
    { id: 'stored', label: 'Stored data' },
    { id: 'solver', label: 'Solver' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'export', label: 'Export' },
  ];
  const THEMES: { id: Theme; label: string }[] = [
    { id: 'auto', label: 'system' },
    { id: 'light', label: 'light' },
    { id: 'dark', label: 'dark' },
  ];

  let dialog = $state<HTMLDialogElement>();
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });

  // localStorage is not reactive: the list of what it holds is read again whenever the panel
  // opens, changes section, or an action here has had its effects written.
  let version = $state(0);
  const refresh = (): void => {
    void tick().then(() => (version += 1));
  };
  $effect(() => {
    void open;
    void section;
    refresh();
  });
  const keys = $derived.by(() => {
    void version;
    return storedKeys();
  });
  const keyBytes = $derived(keys.reduce((n, k) => n + k.bytes, 0));

  const storedTables = $derived(tables.filter((t) => t.stored));
  const tableBytes = $derived(storedTables.reduce((n, t) => n + (t.bytes ?? 0), 0));
  /** The sheets in an earlier format, each with the reason where it could not be converted. */
  const earlier = $derived.by(() => {
    void version;
    if (!open) return [];
    return earlierSheets().map((sheet) => {
      const read = opened(sheet.stored, shelf());
      return { ...sheet, why: 'refused' in read ? read.refused : undefined };
    });
  });
  /** Whether the question about the deletion of all of them is open. */
  let asksEarlier = $state(false);
  function deleteEarlier(): void {
    // Each deletion writes the list again, so the next one is read from it.
    for (let [next] = earlierSheets(); next; [next] = earlierSheets()) next.remove();
    asksEarlier = false;
    afterDelete();
  }
  /** The size of a value in the browser's storage, which has two bytes for each character. */
  const jsonBytes = (stored: unknown): number => 2 * (JSON.stringify(stored) ?? '').length;

  let confirming = $state(false);
  $effect(() => {
    if (!open) confirming = false;
  });

  /** Live readout while dragging the UI-zoom slider: the zoom is committed on release only, so the
   *  slider does not move under the pointer as everything rescales. */
  let uiZoomDrag = $derived(settings.fontUi);

  const HELD_KEPT =
    'keep the restored layout first (the line above the dashboard): until then the stored copy keeps this design';
  const size = (b: number | undefined): string =>
    b === undefined ? 'size unknown' : formatQuantity(b, 'B');
  /** An import date as local `YYYY-MM-DD hh:mm`. */
  const stamp = (ms: number | undefined): string =>
    ms === undefined ? 'import date not recorded' : stampText(ms);

  /** Move keyboard focus to the element `sel` names once the DOM has caught up. */
  const focusSoon = (sel: string): void => {
    void tick().then(() => (dialog?.querySelector(sel) as HTMLElement | null)?.focus());
  };
  /** After a row deletes itself, focus goes to the section rather than falling to the page. */
  function afterDelete(): void {
    refresh();
    focusSoon('#settings-panel');
  }
  function askDeleteEverything(): void {
    confirming = true;
    focusSoon('[data-cancel-delete]');
  }
  function cancelDeleteEverything(): void {
    confirming = false;
    focusSoon('[data-delete-everything]');
  }
  function deleteEverything(): void {
    confirming = false;
    void onDeleteEverything().then(refresh);
    afterDelete();
  }
  /** Arrow keys, Home and End move between sections, as in a tab list. */
  function onNavKey(e: KeyboardEvent): void {
    const i = SECTIONS.findIndex((s) => s.id === section);
    const n = SECTIONS.length;
    const to =
      e.key === 'ArrowDown' || e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowUp' || e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    section = SECTIONS[to].id;
    void tick().then(() =>
      (dialog?.querySelector(`[data-settings-nav="${section}"]`) as HTMLElement | null)?.focus(),
    );
  }
</script>

{#snippet saveButton(name: string, stored: unknown)}
  <button
    class="btn"
    onclick={() => saveJson(name, JSON.stringify(stored, null, 2) + '\n')}
    title="Save what is stored as a file"
    data-save-stored>Save</button
  >
{/snippet}

<dialog
  bind:this={dialog}
  class="settings"
  aria-labelledby="settings-title"
  onclose={() => (open = false)}
  data-settings
>
  {#if open}
    <div class="hdr">
      <h2 id="settings-title">Settings</h2>
      <span class="sp"></span>
      <button class="btn quiet" onclick={() => (open = false)} data-settings-close>Close</button>
    </div>
    <div class="set">
      <div
        class="nav"
        role="tablist"
        aria-label="settings sections"
        aria-orientation="vertical"
        tabindex="-1"
        onkeydown={onNavKey}
      >
        {#each SECTIONS as s (s.id)}
          <button
            role="tab"
            id="settings-tab-{s.id}"
            aria-selected={section === s.id}
            aria-controls="settings-panel"
            tabindex={section === s.id ? 0 : -1}
            class:on={section === s.id}
            onclick={() => (section = s.id)}
            data-settings-nav={s.id}>{s.label}</button
          >
        {/each}
      </div>
      <div
        class="sb"
        id="settings-panel"
        tabindex="-1"
        role="tabpanel"
        aria-labelledby="settings-tab-{section}"
        data-section={section}
      >
        {#if section === 'stored'}
          <h3 class="gh">
            Stored in this browser <span class="x"
              >· {storedTables.length}
              {storedTables.length === 1 ? 'table' : 'tables'} · {size(tableBytes + keyBytes)} · nothing
              is sent anywhere</span
            >
          </h3>
          <div class="row">
            <label class="k" for="settings-new-tables">new tables</label>
            <select
              id="settings-new-tables"
              class="sel"
              bind:value={settings.newTables}
              title={CONTROL_HELP.newTables}
              data-new-tables
            >
              <option value="stored">kept after reload</option>
              <option value="session">this session only</option>
            </select>
          </div>

          <h4 class="sh">Device tables</h4>
          {#each tables as t (`${t.note ?? ''}|${t.key}`)}
            <div
              class="row"
              data-stored-row={t.key}
              data-stored={t.stored ? 'stored' : 'session'}
              data-condition={t.condition}
            >
              <span class="k v" title={t.key}
                >{t.name}{#if t.note}<i class="note"> ({t.note})</i>{/if}</span
              >
              <span class="note" data-stored-size>{t.stored ? size(t.bytes) : 'not stored'}</span>
              <span class="note" data-stored-date
                >{t.stored ? stamp(t.importedAt) : 'this session only'}</span
              >
              <span class="sp"></span>
              {#if !t.note}
                <label
                  class="keep"
                  title={t.stored ? CONTROL_HELP.storedTable : CONTROL_HELP.sessionTable}
                >
                  <input
                    type="checkbox"
                    checked={t.stored}
                    onchange={(e) => {
                      onSetStored(t.key, e.currentTarget.checked);
                      refresh();
                    }}
                    data-keep-table
                  /> keep after reload</label
                >
              {/if}
              <button
                class="btn"
                onclick={() => {
                  onDeleteTable(t.key);
                  afterDelete();
                }}
                title={t.stored
                  ? 'Delete the stored copy and take the table off the bench'
                  : 'Take the table off the bench'}
                data-delete-table>{t.stored ? 'Delete' : 'Remove'}</button
              >
            </div>
          {:else}
            <p class="none">No device tables are loaded or stored.</p>
          {/each}
          {#if tables.length > 0 && onClearTables}
            <div class="row">
              <span class="sp"></span>
              <button
                class="btn"
                onclick={() => {
                  onClearTables();
                  refresh();
                  afterDelete();
                }}
                title="Take every table off the bench and delete the stored copies; the layout and the imported sheets are kept"
                data-clear-tables>Remove every table</button
              >
            </div>
          {/if}

          <h4 class="sh">
            Sheets on the dashboard <span class="x">· kept with the layout, edits included</span>
          </h4>
          {#each sheets as s (s.id)}
            <div class="row" data-stored-sheet={s.id}>
              <span class="k">{s.title}</span>
              <span class="note">{s.tab} · {size(s.bytes)}</span>
              <span class="sp"></span>
              <button
                class="btn"
                use:disabledWhy={sheetsHeld
                  ? 'keep the restored layout first (the line above the dashboard): until then the stored copy keeps this sheet'
                  : null}
                onclick={() => {
                  onDeleteSheet(s.id);
                  afterDelete();
                }}
                title={sheetsHeld
                  ? 'The restored layout is not saved until you keep it (see the line above the dashboard), so the stored copy would keep this sheet. Keep the layout first.'
                  : 'Remove this sheet panel and the copy kept with the layout'}
                data-delete-sheet>Delete</button
              >
            </div>
            {@const names = keptNames(s.kept.map((k) => k.at))}
            {#each s.kept as { at, bytes }, i (at)}
              <div class="row" data-stored-kept={at}>
                <span class="k">{names[i]}</span>
                <span class="note">{s.title} · {size(bytes)}</span>
                <span class="sp"></span>
                <button
                  class="btn"
                  use:disabledWhy={sheetsHeld ? HELD_KEPT : null}
                  onclick={() => {
                    onDeleteKept(s.id, at);
                    afterDelete();
                  }}
                  title="Remove this kept design. The sheet stays as it is."
                  data-delete-kept>Delete</button
                >
              </div>
            {/each}
          {:else}
            <p class="none">No sheet is on the dashboard.</p>
          {/each}

          <h4 class="sh">
            Lines of your process <span class="x">· pasted for the netlist export</span>
          </h4>
          {#each allKept() as l (`${l.simulator} ${l.of} ${l.name}`)}
            {@const lines = linesText(l)}
            {@const simulator = SIMULATORS[l.simulator].title}
            <div class="row" data-kept-lines={l.name}>
              <span class="k">{l.name}</span>
              <span class="note"
                >{simulator} · {lines.length}
                {lines.length === 1 ? 'line' : 'lines'} · {size(
                  new Blob([lines.join('\n')]).size,
                )}</span
              >
              <span class="sp"></span>
              <button
                class="btn"
                onclick={() => {
                  keepLines(l, l.simulator, undefined);
                  afterDelete();
                }}
                title="Forget these lines: the next netlist of {l.name} for {simulator} asks again"
                aria-label="Delete the {simulator} lines of {l.name}"
                data-forget-lines>Delete</button
              >
            </div>
          {:else}
            <p class="none">No line is kept.</p>
          {/each}

          <h4 class="sh" title={CONTROL_HELP.userSheets}>My library</h4>
          {#each mySheets() as s, i (i)}
            {@const name = s.name || 'Sheet without a name'}
            <div class="row" data-stored-import={name}>
              <span class="k v" title={s.loaded?.pair.sheet.title}>{name}</span>
              <span class="note">{size(jsonBytes(s.loaded?.pair ?? s.unread?.stored))}</span>
              <span class="sp"></span>
              {#if s.unread}
                {@render saveButton(name, s.unread.stored)}
              {/if}
              <button
                class="btn"
                onclick={() => {
                  removeMySheet(s);
                  afterDelete();
                }}
                title="Remove this sheet from My library. A design that uses it as a block has its own copy."
                data-delete-import>Delete</button
              >
            </div>
            {#if s.unread}<p class="none dropped" data-sheet-unread>{s.unread.why}</p>{/if}
          {:else}
            <p class="none">My library has no sheet.</p>
          {/each}

          {#if earlier.length}
            <h4 class="sh">
              Sheets in an earlier format <span class="x">· kept from the conversion</span>
            </h4>
            {#each earlier as s, i (i)}
              <div class="row" data-stored-earlier={s.title}>
                <span class="k">{s.title}</span>
                <span class="note"
                  >{s.wasOpen ? 'open sheet · ' : ''}{size(jsonBytes(s.stored))}</span
                >
                <span class="sp"></span>
                {@render saveButton(s.title, s.stored)}
                <button
                  class="btn"
                  onclick={() => {
                    s.remove();
                    afterDelete();
                  }}
                  title="Delete this copy. The converted sheet stays."
                  data-delete-earlier>Delete</button
                >
              </div>
              {#if s.why && s.wasOpen}<p class="none dropped" data-earlier-unread>{s.why}</p>{/if}
            {/each}
            {#if earlier.length > 1}
              {#if asksEarlier}
                <div class="banner err" role="group" aria-labelledby="settings-earlier-text">
                  <p id="settings-earlier-text">
                    <b>Delete all {earlier.length} copies?</b> The converted sheets stay. This cannot
                    be undone.
                  </p>
                  <span class="act">
                    <button class="btn" onclick={() => (asksEarlier = false)}>Cancel</button>
                    <button class="btn danger-btn" onclick={deleteEarlier} data-confirm-earlier
                      >Delete all</button
                    >
                  </span>
                </div>
              {:else}
                <button class="btn" onclick={() => (asksEarlier = true)} data-delete-all-earlier
                  >Delete all</button
                >
              {/if}
            {/if}
          {/if}

          <h4 class="sh">
            Remembered device picks <span class="x">· asked once by the process switch</span>
          </h4>
          <div data-remembered-picks>
            {#each picks as r (r.key)}
              <div class="row" data-remembered-pair={r.label}>
                <span class="k">{r.label}</span>
                <span class="note">{r.text}</span>
                <span class="sp"></span>
                <button
                  class="btn"
                  onclick={() => {
                    onForgetPicks?.(r.key);
                    afterDelete();
                  }}
                  title="Forget these picks: the next switch between these processes asks again"
                  aria-label={`Forget the picks for ${r.label}`}
                  data-forget-pair>Delete</button
                >
              </div>
            {:else}
              <p class="none">No device pick is remembered.</p>
            {/each}
          </div>

          <h4 class="sh">
            Tables of netlist models <span class="x"
              >· picked for one netlist and used for the next</span
            >
          </h4>
          {#each Object.entries(keptTables()) as [model, binding] (model)}
            <div class="row" data-kept-table={model}>
              <span class="k v">{model}</span>
              <span class="note">{describeBinding(binding)}</span>
              <span class="sp"></span>
              <button
                class="btn"
                onclick={() => {
                  forgetTable(model);
                  afterDelete();
                }}
                title="Forget this table: the next netlist with {model} asks again"
                aria-label="Forget the table of {model}"
                data-forget-table>Delete</button
              >
            </div>
          {:else}
            <p class="none">No table is remembered for a model.</p>
          {/each}

          <h4 class="sh">
            Every key this app keeps <span class="x"
              >· localStorage; the tables above are in IndexedDB</span
            >
          </h4>
          {#each keys as k (k.key)}
            <div class="row" data-stored-key={k.key}>
              <span class="k v">{k.key}</span>
              <span class="note">{KEY_LABELS[k.key] ?? 'kept by this app'} · {size(k.bytes)}</span>
            </div>
          {:else}
            <p class="none">Nothing.</p>
          {/each}

          <div class="danger">
            {#if confirming}
              <div
                class="banner err"
                role="group"
                aria-labelledby="settings-confirm-text"
                data-confirm
              >
                <p id="settings-confirm-text">
                  <b>Delete everything stored?</b> Every table, sheet, layout and setting this app keeps
                  in this browser is deleted, and the bench is cleared. This cannot be undone.
                </p>
                <span class="act">
                  <button class="btn" onclick={cancelDeleteEverything} data-cancel-delete
                    >Cancel</button
                  >
                  <button class="btn danger-btn" onclick={deleteEverything} data-confirm-delete
                    >Delete everything</button
                  >
                </span>
              </div>
            {:else}
              <button class="btn danger-btn" onclick={askDeleteEverything} data-delete-everything
                >Delete everything stored…</button
              >
            {/if}
          </div>
        {:else if section === 'solver'}
          <SolverSettings />
        {:else if section === 'appearance'}
          <div class="row">
            <span class="k" id="settings-theme">Theme</span>
            <span class="seg" role="group" aria-labelledby="settings-theme">
              {#each THEMES as t (t.id)}
                <button
                  aria-pressed={settings.theme === t.id}
                  onclick={() => (settings.theme = t.id)}
                  data-theme-choice={t.id}>{t.label}</button
                >
              {/each}
            </span>
          </div>
          <label class="row" title="zoom the whole interface: layout, controls and charts together">
            <span class="k">UI zoom</span>
            <input
              type="range"
              min={FONT_RANGE.min}
              max={FONT_RANGE.max}
              value={settings.fontUi}
              oninput={(e) => (uiZoomDrag = +e.currentTarget.value)}
              onchange={(e) => (settings.fontUi = +e.currentTarget.value)}
              data-ui-zoom
            />
            <span class="pval">{uiZoomDrag} px</span>
          </label>
          <label
            class="row"
            title="panel text size, independent of the UI zoom (charts unaffected)"
          >
            <span class="k">Text size</span>
            <input
              type="range"
              min={TEXT_SCALE_RANGE.min}
              max={TEXT_SCALE_RANGE.max}
              step="0.05"
              bind:value={settings.textScale}
            />
            <span class="pval">{Math.round(settings.textScale * 100)}&nbsp;%</span>
          </label>
          <label class="row">
            <span class="k">Axis titles</span>
            <input
              type="range"
              min={FONT_RANGE.min}
              max={FONT_RANGE.max}
              bind:value={settings.fontAxisTitle}
            />
            <span class="pval">{settings.fontAxisTitle} px</span>
          </label>
          <label class="row">
            <span class="k">Axis labels</span>
            <input
              type="range"
              min={FONT_RANGE.min}
              max={FONT_RANGE.max}
              bind:value={settings.fontAxisLabel}
            />
            <span class="pval">{settings.fontAxisLabel} px</span>
          </label>
        {:else}
          <p class="lead">
            What the app exports, and where it goes. Everything is written or copied on this machine
            only.
          </p>
          <div class="row">
            <span class="k">Sheet panel, export menu</span>
            <span class="note"
              >downloads the design with its sheet, or the sheet without numbers · opens the netlist
              for a simulator</span
            >
          </div>
          <div class="row">
            <span class="k">Sheet panel, copy results</span>
            <span class="note">copies the results to the clipboard as plain text</span>
          </div>
          <div class="row">
            <span class="k">Chart panel</span>
            <span class="note"
              >csv copies the curves to the clipboard · png downloads the chart as an image</span
            >
          </div>
        {/if}
      </div>
    </div>
  {/if}
</dialog>

<style>
  .settings {
    width: min(56rem, calc(100vw - 2rem));
    height: min(40rem, calc(100vh - 2rem));
    max-width: none;
    max-height: none;
    padding: 0;
    border: 1px solid var(--rule);
    border-radius: 8px;
    background: var(--bg);
    color: var(--ink);
    box-shadow: 0 12px 32px var(--shadow);
    font: var(--t-row);
  }
  .settings[open] {
    display: flex;
    flex-direction: column;
  }
  .settings::backdrop {
    background: rgb(0 0 0 / 0.35);
  }
  .hdr {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    height: 2.5rem;
    padding: 0 0.75rem;
    border-bottom: 1px solid var(--rule);
    flex: none;
  }
  h2 {
    margin: 0;
    font: var(--t-title);
    font-size: 0.9375rem;
    font-weight: 700;
  }
  .sp {
    flex: 1;
  }
  .set {
    display: grid;
    grid-template-columns: 11rem minmax(0, 1fr);
    flex: 1 1 auto;
    min-height: 0;
  }
  .nav {
    display: flex;
    flex-direction: column;
    padding: 0.5rem 0;
    border-right: 1px solid var(--rule);
    background: var(--sunk);
  }
  .nav button {
    font: var(--t-row);
    text-align: left;
    padding: 0.25rem 0.875rem;
    border: 0;
    border-left: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--ink);
    cursor: pointer;
  }
  .nav button.on {
    background: var(--bg);
    font-weight: 600;
    border-left-color: var(--accent);
  }
  .nav button:focus-visible {
    outline-offset: -2px;
  }
  .sb {
    padding: 0.625rem 1.125rem 1rem;
    overflow: auto;
  }
  .gh {
    margin: 0.25rem 0 0.25rem;
    font: var(--t-head);
    color: var(--muted);
    padding-bottom: 0.125rem;
    border-bottom: 1px solid var(--rule);
  }
  .sh {
    margin: 1rem 0 0;
    font: var(--t-head);
    color: var(--ink);
  }
  .x {
    font-weight: 400;
    color: var(--faint);
  }
  .row {
    display: flex;
    column-gap: 0.75rem;
    row-gap: 0.25rem;
    align-items: center;
    flex-wrap: wrap;
    min-height: 1.875rem;
    padding: 0.125rem 0;
    border-bottom: 1px solid var(--rule);
  }
  .k {
    width: 13rem;
    flex: none;
    overflow-wrap: anywhere;
  }
  .k.v {
    font: var(--t-value);
  }
  .note,
  .lead,
  .none {
    color: var(--muted);
    font: var(--t-note);
    font-size: 0.78125rem;
  }
  .lead {
    margin: 0 0 0.5rem;
  }
  .none {
    margin: 0.25rem 0;
  }
  .row > .btn {
    margin-left: auto;
  }
  .keep {
    display: inline-flex;
    gap: 0.375rem;
    align-items: center;
    font-size: 0.78125rem;
  }
  .pval {
    font: var(--t-value);
    min-width: 3.5rem;
    text-align: right;
  }
  .row input[type='range'] {
    flex: 1 1 8rem;
    max-width: 16rem;
  }
  .danger {
    margin-top: 1rem;
    display: flex;
    justify-content: flex-end;
  }
  .danger-btn {
    color: var(--fail);
  }
  .banner {
    display: flex;
    gap: 0.625rem;
    align-items: flex-start;
    flex-wrap: wrap;
    padding: 0.5rem 0.75rem;
    border-radius: 4px;
    border-left: 3px solid var(--fail);
    background: var(--fail-tint);
    width: 100%;
  }
  .banner p {
    margin: 0;
    flex: 1 1 16rem;
  }
  .act {
    display: flex;
    gap: 0.375rem;
    margin-left: auto;
  }
  @media (max-width: 640px) {
    .settings {
      width: calc(100vw - 1rem);
      height: calc(100vh - 1rem);
    }
    .set {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .nav {
      flex-direction: row;
      flex-wrap: wrap;
      padding: 0;
      border-right: 0;
      border-bottom: 1px solid var(--rule);
    }
    .nav button {
      border-left: 0;
      border-bottom: 2px solid transparent;
      padding: 0.375rem 0.625rem;
    }
    .nav button.on {
      border-bottom-color: var(--accent);
    }
    .sb {
      padding: 0.5rem 1rem 1rem;
    }
    .k {
      width: 100%;
    }
  }
  .dropped {
    color: var(--near);
  }
</style>
