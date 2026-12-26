<script lang="ts">
  // The device tables in Settings > Stored data (tablelist.ts): what the bench reads from the folders and files of
  // the designer, and what this browser keeps.
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { stampText } from './clock';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import { plural } from './importscreen';
  import {
    countText,
    itemText,
    keptBytes,
    rowName,
    sizeText,
    tablesOf,
    type TableGroup,
    type TableItem,
  } from './tablelist';

  let {
    groups,
    limit,
    lost,
    onKeep,
    onDelete,
    onSave,
  }: {
    groups: readonly TableGroup[];
    /** How much of the tables this browser keeps at most, in bytes. */
    limit: number;
    /** The stored tables that did not open at the start. */
    lost: readonly { readonly key: string; readonly name: string; readonly importedAt?: number }[];
    onKeep: (keys: readonly string[], isKept: boolean) => void;
    onDelete: (keys: readonly string[]) => void;
    /** Gives why a table was not saved. */
    onSave: (keys: readonly string[], as: SaveAs) => Promise<string | undefined>;
  } = $props();

  type SaveAs = 'gmid' | 'csv';
  /** The rows that show their conditions, by the group and the device. */
  const opened = new SvelteSet<string>();
  /** The rows whose tables are saved now, and why the last save of a row failed. */
  const saving = new SvelteSet<string>();
  let failed = $state<{ row: string; why: string }>();

  const keysOf = (tables: readonly TableItem[]): string[] => tables.map((t) => t.key);
  const kept = $derived(
    keptBytes(groups.filter((g) => g.kind === 'browser').flatMap((g) => tablesOf(g))),
  );
  /** Parts of a text that a narrow panel leaves out. A string keeps its spaces at the edge of an element. */
  const [AFTER, AS, SEP] = [' after reload', ' as', ' · '];
  const LIMIT_TEXT = $derived(sizeText(limit));
  /** Why these tables can't be kept in this browser, where they are not. */
  const tooLarge = (tables: readonly TableItem[], kind: TableGroup['kind']): string | null => {
    const more = tables.filter((t) => !t.stored).reduce((n, t) => n + t.bytes, 0);
    return kind === 'browser' && more && kept + more > limit
      ? `This browser keeps at most ${LIMIT_TEXT}. Use Save as .gmid.`
      : null;
  };
  /** An import date as local `YYYY-MM-DD hh:mm`. */
  const stamp = (ms: number | undefined): string =>
    ms === undefined ? 'import date not recorded' : stampText(ms);

  async function save(row: string, tables: readonly TableItem[], as: SaveAs): Promise<void> {
    if (saving.has(row)) return;
    failed = undefined;
    saving.add(row);
    const why = await onSave(keysOf(tables), as);
    saving.delete(row);
    if (why) failed = { row, why };
  }
  const toggle = (row: string): void => {
    if (!opened.delete(row)) opened.add(row);
  };
  /** After a row deletes itself, the focus goes to the section and not to the page. */
  function remove(tables: readonly TableItem[]): void {
    onDelete(keysOf(tables));
    void tick().then(() => document.getElementById('settings-panel')?.focus());
  }
</script>

{#snippet keepBox(tables: readonly TableItem[], kind: TableGroup['kind'], isOne = false)}
  {@const all = tables.every((t) => t.stored)}
  {@const reason = tooLarge(tables, kind)}
  <label
    class="keep"
    title={reason ?? (all ? CONTROL_HELP.storedTable : CONTROL_HELP.sessionTable)}
  >
    <input
      type="checkbox"
      checked={all}
      indeterminate={!all && tables.some((t) => t.stored)}
      use:disabledWhy={{ reason, inline: true }}
      onchange={(e) => onKeep(keysOf(tables), e.currentTarget.checked)}
      data-keep-table
    /><span
      >keep{#if !isOne}<span class="wide">{AFTER}</span>{/if}</span
    ></label
  >
{/snippet}
{#snippet controls(
  row: string,
  tables: readonly TableItem[],
  kind: TableGroup['kind'],
  isOne = false,
)}
  {@const as = kind === 'browser' ? 'gmid' : 'csv'}
  <span class="acts">
    {#if kind !== 'folder'}{@render keepBox(tables, kind, isOne)}{/if}
    <button
      class="btn"
      aria-busy={saving.has(row)}
      onclick={() => save(row, tables, as)}
      data-save-as={as}
      ><span>Save<span class="wide">{AS}</span> {as === 'gmid' ? '.gmid' : 'CSV'}</span></button
    >
    {#if kind !== 'folder'}
      {@const isOwn = kind === 'browser' && tables.some((t) => t.stored)}
      <button
        class="btn"
        onclick={() => remove(tables)}
        title={isOwn
          ? 'Delete the stored copy and take the table off the bench'
          : kind === 'files'
            ? 'Take the table off the bench. The file stays.'
            : 'Take the table off the bench'}
        data-delete-table>{isOwn ? 'Delete' : 'Remove'}</button
      >
    {/if}
  </span>
{/snippet}
{#snippet problem(row: string)}
  {#if failed?.row === row}<p class="fail" role="alert">{failed.why}</p>{/if}
{/snippet}

{#each groups as g (g.id)}
  {@const all = tablesOf(g)}
  <div class="head" data-table-group={g.folder ?? g.id}>
    <h5>
      {#if g.kind === 'folder'}Folder <span class="v">{g.folder}</span
        >{:else if g.kind === 'files'}Files that you chose{:else}Kept in this browser{/if}
    </h5>
    <span class="count"
      >{plural(
        all.length,
        'table',
        'tables',
      )}{#if g.kind === 'browser'}{` · ${sizeText(kept)} of ${LIMIT_TEXT}`}{/if}</span
    >
    {#if g.kind === 'folder'}
      <span class="acts">
        {@render keepBox(all, g.kind)}
        <button
          class="btn"
          onclick={() => remove(all)}
          title="Take the folder off the list and its tables off the bench. The files stay."
          data-remove-folder>Remove</button
        >
      </span>
    {/if}
  </div>
  {#each g.devices as d (d.uid)}
    {@const row = `${g.id}/${d.uid}`}
    {@const isOpen = opened.has(row)}
    <div class="row" data-stored-device={d.name}>
      <button class="name" aria-expanded={isOpen} onclick={() => toggle(row)}
        ><span class="mark" aria-hidden="true">{isOpen ? '▾' : '▸'}</span><span class="v"
          >{d.name}</span
        ></button
      >
      <span class="count">{countText(d.tables, g.kind)}</span>
      {@render controls(row, d.tables, g.kind)}
    </div>
    {@render problem(row)}
    {#if isOpen}
      {#each d.tables as t (t.key)}
        <div
          class="row one"
          data-stored-row={t.key}
          data-device={d.name}
          data-stored={t.stored ? 'stored' : 'session'}
          data-condition={t.condition}
        >
          <span class="name v" title={t.fileName ?? t.key}>{rowName(t, d.tables)}</span>
          <span class="count"
            ><span data-stored-size>{itemText(t, g.kind)}</span>{#if t.stored}<span class="wide"
                >{SEP}<span data-stored-date>{stamp(t.importedAt)}</span></span
              >{/if}</span
          >
          {@render controls(t.key, [t], g.kind, true)}
        </div>
        {@render problem(t.key)}
      {/each}
    {/if}
  {/each}
{/each}
{#each lost as t (t.key)}
  <div class="row" data-stored-row={t.key} data-stored="stored" data-device={t.name}>
    <span class="name v" title={t.key}>{t.name} <i>(not restored)</i></span>
    <span class="count" data-stored-date>{stamp(t.importedAt)}</span>
    <span class="acts"
      ><button
        class="btn"
        onclick={() => {
          onDelete([t.key]);
        }}
        data-delete-table>Delete</button
      ></span
    >
  </div>
{/each}
{#if !groups.length && !lost.length}
  <p class="count">No device tables are loaded or stored.</p>
{/if}

<style>
  .head,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    min-height: 1.875rem;
    padding: 0.125rem 0;
    border-bottom: 1px solid var(--rule);
  }
  .head {
    margin-top: 0.5rem;
    border-bottom-color: var(--ink);
  }
  .row + .head {
    margin-top: 1.25rem;
  }
  h5 {
    margin: 0;
    font: var(--t-head);
  }
  .v {
    font-family: var(--mono);
  }
  .name {
    display: flex;
    gap: 0.5rem;
    width: 13.5rem;
    overflow-wrap: anywhere;
    text-align: left;
  }
  button.name {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .one .name {
    box-sizing: border-box;
    padding-left: 1.5rem;
  }
  .mark {
    flex: none;
    width: 0.75rem;
    color: var(--muted);
  }
  .count {
    color: var(--muted);
    font-size: 0.78125rem;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }
  .keep {
    display: inline-flex;
    gap: 0.375rem;
    align-items: center;
    font-size: 0.78125rem;
  }
  .fail {
    margin: 0.25rem 0;
    color: var(--fail);
  }
  @media (max-width: 640px) {
    .wide {
      display: none;
    }
    .row .name {
      width: 100%;
    }
    .row:not(.one) .count {
      padding-left: 1.25rem;
    }
    .one .count {
      padding-left: 1.5rem;
    }
  }
</style>
