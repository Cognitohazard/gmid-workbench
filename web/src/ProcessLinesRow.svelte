<script lang="ts">
  // The row of a process in the netlist export: a field for lines of a netlist that runs, and what they
  // give. Once nothing is missing, the row is one line with the names, and `edit` opens the field again.
  import { SIMULATORS, type Simulator } from '@gmid/mostab-core';
  import { asGivenText, exampleOf, faultText, type ProcessRow } from './netlistrows';

  let {
    row,
    isOpen,
    onText,
    onPick,
    onEdit,
    onLeave,
    onUse,
  }: {
    row: ProcessRow;
    isOpen: boolean;
    onText: (text: string, isPasted: boolean) => void;
    onPick: (table: string, model: string) => void;
    onEdit: () => void;
    /** The focus or the pointer left the open field. */
    onLeave: () => void;
    /** Takes the text of the field to another simulator. */
    onUse: (simulator: Simulator) => void;
  } = $props();

  const id = $props.id();
  const example = $derived(exampleOf(row));
  const isEmpty = $derived(!row.text.trim());
  const hasFacts = $derived(
    !isOpen || row.facts.some((f) => f.model || f.choices) || row.models !== undefined,
  );
  const other = $derived(row.fault && 'word' in row.fault ? row.fault.of[0] : undefined);
  let field = $state<HTMLElement>();
  let isMouseDown = false;

  /** The field folds after a click elsewhere is done, because the controls under it move then. The window
   *  loses the focus too when the designer goes to copy a line, and the field stays open. */
  function leave(e: FocusEvent): void {
    const to = e.relatedTarget;
    if (!document.hasFocus() || (to instanceof Node && field?.contains(to))) return;
    if (isMouseDown) addEventListener('mouseup', () => setTimeout(onLeave), { once: true });
    else onLeave();
  }
</script>

<svelte:window
  onmousedowncapture={() => (isMouseDown = true)}
  onmouseupcapture={() => (isMouseDown = false)}
/>

{#snippet facts()}
  <p class="facts" id="{id}-facts" data-lines-facts>
    {#each row.facts as { table, model, choices } (table)}
      {#if isOpen && choices}
        <label
          >{table} is
          <select
            class="sel"
            class:unset={!model}
            value={model ?? ''}
            onchange={(e) => onPick(table, e.currentTarget.value)}
            data-lines-choice={table}
          >
            {#if !model}<option value="" disabled>which model?</option>{/if}
            {#each choices as m (m)}<option value={m}>{m}</option>{/each}
          </select></label
        >
      {:else if model}<span>{table} is <b>{model}</b></span>{/if}
    {/each}
    {#if row.models}<span>models from <b>{row.models}</b></span>{/if}
    {#if row.isAsGiven}<span>{asGivenText(row)}</span>{/if}
    {#if !row.asks.length && !row.needsModels}<span>from the tables</span>
    {:else if !isOpen}
      <button
        class="edit"
        onclick={onEdit}
        aria-label="edit the lines of {row.name}"
        data-lines-edit>edit</button
      >{/if}
  </p>
{/snippet}

<div class="row" data-lines-row={row.name} data-lines={isOpen ? 'open' : 'set'}>
  <span class="k" id="{id}-name">{row.name}</span>
  {#if isOpen}
    <div class="field" bind:this={field} onfocusout={leave}>
      <label for="{id}-text" id="{id}-label"
        >Paste {example.length === 1 ? 'this line' : 'these lines'} from a netlist that runs:</label
      >
      <textarea
        id="{id}-text"
        class:unset={isEmpty || row.left.length > 0}
        rows={Math.min(8, Math.max(example.length, row.text.split('\n').length))}
        wrap="off"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        aria-labelledby="{id}-name {id}-label"
        aria-describedby="{id}-facts {id}-left"
        aria-invalid={row.fault ? 'true' : undefined}
        placeholder={example.join('\n')}
        value={row.text}
        oninput={(e) =>
          onText(
            e.currentTarget.value,
            e instanceof InputEvent && /^insertFrom(Paste|Drop)/.test(e.inputType),
          )}
        data-lines-field></textarea>
      {#if hasFacts}{@render facts()}{/if}
      <p class="left" id="{id}-left" class:fault={row.fault} data-lines-left>
        {#if row.fault}
          <span aria-hidden="true">✗</span>
          {faultText(row.fault)}
          {#if other}
            <button class="edit" onclick={() => onUse(other)} data-lines-use
              >use {SIMULATORS[other].title}</button
            >
          {/if}
        {:else if row.left.length}{row.left.length} left to set: {row.left.join(' · ')}{/if}
      </p>
    </div>
  {:else}{@render facts()}{/if}
</div>

<style>
  .row {
    display: grid;
    grid-template-columns: 7rem minmax(0, 1fr);
    gap: var(--s-1) var(--s-2);
    margin-bottom: var(--s-3);
  }
  .k {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  p {
    margin: 0;
  }
  /* The focus ring of the field stays clear of the line under it. */
  textarea + p {
    margin-top: var(--s-1);
  }
  textarea {
    box-sizing: border-box;
    width: 100%;
    padding: var(--s-1) var(--s-2);
    font: 0.75rem/1.5 var(--mono);
    color: var(--ink);
    background: var(--field);
    border: 1px solid var(--field-edge);
    border-radius: var(--r-field);
    white-space: pre;
    overflow: auto;
    resize: vertical;
  }
  textarea::placeholder {
    color: var(--muted);
    opacity: 1;
  }
  /* What is left to set is open, so its edge is dashed. */
  .unset {
    border: 1px dashed var(--accent);
  }
  select.unset {
    color: var(--accent);
  }
  [aria-invalid] {
    border: 1px solid var(--fail);
    background: var(--fail-tint);
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--s-0) var(--s-3);
    color: var(--muted);
  }
  .facts b {
    font: 0.75rem/1.5 var(--mono);
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .facts select {
    max-width: 100%;
  }
  .left {
    color: var(--accent);
    overflow-wrap: anywhere;
  }
  .left:empty {
    display: none;
  }
  .fault {
    color: var(--fail);
  }
  .edit {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  @media (width < 640px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
