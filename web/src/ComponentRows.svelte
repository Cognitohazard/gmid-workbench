<!-- The rows of the components of a sheet file, each with its value and its ends, and the form that adds one. -->
<script lang="ts">
  import { GROUND, sheetFile } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import { idOf, type FieldView } from './filefields';
  import { ELEMENT_WORDS, type FileRows } from './filerows';
  import { escapeHtml } from './labels';
  import PartForm from './PartForm.svelte';
  import { addComponent, endFields, endsOf, freeName, setElement } from './partforms';

  let {
    pair,
    file,
    rows,
    nodes,
    editing,
    isPicked,
    field,
    under,
    below,
    whenOpen,
    nameButton,
    onChange,
    onEdit,
    onClose,
    onRemove,
  }: {
    pair: sheetFile.Pair;
    /** The sheet with each number in its field. */
    file: sheetFile.FileSheet;
    rows: FileRows;
    /** The nodes that a form offers. */
    nodes: readonly string[];
    /** The id of the form that is open. */
    editing: string | undefined;
    /** Whether the row was clicked on the canvas. */
    isPicked: (id: string) => boolean;
    field: Snippet<[FieldView]>;
    /** What stands under the row of a field, and the message alone. */
    under: Snippet<[FieldView]>;
    below: Snippet<[string]>;
    /** What a row shows only where it is open. */
    whenOpen: Snippet<[string]>;
    nameButton: Snippet<[id: string, nameHtml: string, title: string, inLine: string]>;
    /** Makes a change, and gives back why it can't be made. */
    onChange: (change: sheetFile.Change) => string | undefined;
    /** Opens a form. */
    onEdit: (id: string) => void;
    onClose: () => void;
    onRemove: (path: sheetFile.EntryPath) => void;
  } = $props();
</script>

<h3>
  Components
  <button type="button" class="link" data-opens="elements" onclick={() => onEdit('elements')}
    >+ component</button
  >
</h3>
{#each rows.components as row (idOf(row.path))}
  {@const id = idOf(row.path)}
  <div class="row" data-row={id} data-is-picked={isPicked(id) || undefined}>
    {@render nameButton(id, escapeHtml(row.name), 'Rename, connect or remove', row.name)}
    {#if row.field}{@render field(row.field)}{:else}<span class="gives">not supported</span>{/if}
    <span class="gives">{row.between}</span>
    {#if row.field}{@render under(row.field)}{/if}
    {@render below(id)}
    {#if editing === id}
      <div class="form">
        <PartForm
          label={row.name}
          fields={[
            { key: 'name', label: 'name', value: row.name },
            ...(row.field ? endFields(endsOf(file, row.path)) : []),
          ]}
          {nodes}
          onSet={(key, text) => onChange(setElement(pair, row.path, row.name, key, text))}
          onRemove={() => onRemove(row.path)}
          {onClose}
        />
      </div>
      {@render whenOpen(id)}
    {/if}
  </div>
{/each}
{#if editing === 'elements'}
  <PartForm
    label="New component"
    fields={[
      { key: 'name', label: 'name', value: freeName(file, 'R') },
      { key: 'kind', label: 'kind', value: 'R', options: ELEMENT_WORDS },
      ...endFields(['', GROUND]),
      {
        key: 'place',
        label: 'it is',
        value: 'inside',
        options: [
          ['inside', 'in the circuit'],
          ['outside', 'outside the circuit'],
        ],
      },
    ]}
    {nodes}
    onAdd={(texts) => onChange(addComponent(pair, texts))}
    {onClose}
  />
{/if}

<style>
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
    line-height: 1rem;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(3rem, 1fr) minmax(7rem, auto) minmax(5rem, 1.5fr);
    align-items: center;
    column-gap: var(--s-2);
    min-height: 1.75rem;
    padding: var(--s-0) 0;
  }
  .row + .row {
    border-top: 1px solid var(--rule);
  }
  .form {
    grid-column: 1 / -1;
  }
  .gives {
    color: var(--muted);
  }
</style>
