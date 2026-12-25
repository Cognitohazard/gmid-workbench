<script lang="ts">
  // The equations of a sheet file. An equation is typeset, and a click opens its text. A name that
  // something reads and nothing defines has an empty line at its place, so a design can be written from
  // the top down. The values that only equations read have their fields below.
  import { sheetFile } from '@gmid/mostab-core';
  import { tick, type Snippet } from 'svelte';
  import Equation from './Equation.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import FileValue from './FileValue.svelte';
  import { idOf, type FieldView } from './filefields';
  import { lineValue, markOf, type EquationRow, type FileRows } from './filerows';
  import type { ListOf } from './filevalues';
  import { qLabel } from './labels';
  import SheetLine from './SheetLine.svelte';
  import { sheetNames, type NumberFor, type ValueFor } from './sheetnames';

  let {
    file,
    rows,
    field,
    under,
    below,
    valueFor,
    numberFor,
    listOf,
    onChange,
  }: {
    file: sheetFile.FileSheet;
    rows: FileRows;
    /** Shows a field of the file. */
    field: Snippet<[FieldView]>;
    /** Shows what stands under the row of a field: its range and its messages. */
    under: Snippet<[FieldView]>;
    /** Shows the message that stands at a row, by its id. */
    below: Snippet<[string]>;
    valueFor: ValueFor;
    numberFor: NumberFor;
    listOf: ListOf;
    /** Makes a change, or gives the reason why it is refused. */
    onChange: (change: sheetFile.Change) => string | undefined;
  } = $props();

  const NEW = 'new.equation';
  const names = $derived(sheetNames(file, rows.reader, 'equation', numberFor));
  let root = $state<HTMLElement>();
  /** The key of the row whose text is open. */
  let open = $state<string>();
  /** Where the row of the last change stood. */
  let place = 0;

  function make(key: string | undefined, change: sheetFile.Change): string | undefined {
    const at = rows.equations.findIndex((row) => row.key === key);
    place = at < 0 ? rows.equations.length : at;
    return onChange(change);
  }

  async function focus(id: string): Promise<void> {
    await tick();
    root?.querySelector<HTMLElement>(`[data-field="${CSS.escape(id)}"]`)?.focus();
  }

  /**
   * Moves the cursor after the Enter key. It stays at a line with a mistake. After a new equation it goes
   * to the next empty line. After a change of an equation it goes to a name that is new there, or back to
   * that equation.
   */
  function goOn(line: string | undefined, isNew: boolean): void {
    const list = rows.equations;
    const read = line === undefined ? undefined : sheetFile.readEquation(line);
    const name = read && 'name' in read ? read.name : undefined;
    const at = list.findIndex((row) => row.name === name && row.equation);
    const typed: EquationRow | undefined = list[at];
    const isEmpty = (row: EquationRow): boolean => !row.equation;
    if (typed?.isWrong) return void focus(typed.id);
    if (line === undefined) return void focus((list[place] ?? list[place - 1])?.id ?? NEW);
    if (!isNew && typed) {
      const empty = list.find((row) => isEmpty(row) && typed.waitsFor.includes(row.name));
      return void focus((empty ?? typed).id);
    }
    const next = list.slice(typed ? at + 1 : place).find(isEmpty) ?? list.find(isEmpty);
    void focus(next?.id ?? NEW);
  }
</script>

<div bind:this={root}>
  {#each rows.equations as row (row.key)}
    {@const { equation, near } = row}
    <div class="row" data-row={row.id}>
      {#if row.isWrong || open === row.key}
        <SheetLine
          {file}
          reader={rows.reader}
          kind="equation"
          text={row.line}
          row={equation?.path}
          id={row.id}
          {names}
          label="equation of {row.name}"
          grabFocus={open === row.key}
          onChange={(change) => make(row.key, change)}
          onLeave={() => open === row.key && (open = undefined)}
          onAccepted={(line) => goOn(line, !equation)}
        />
      {:else if equation}
        <!-- A press anywhere on the equation opens its text. The keyboard has the name for it. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <span class="equation typed" title="change {row.name}" onclick={() => (open = row.key)}
          ><button type="button" class="name" data-field={row.id} aria-label="change {row.name}"
            >{@html qLabel(row.name)}</button
          >
          =
          <Equation expr={sheetFile.withJoinedNames(equation.expr)} title="" {listOf} /></span
        >
      {:else}
        <span class="equation"
          ><span class="name">{@html qLabel(row.name)}</span> =
          <button
            type="button"
            class="empty"
            data-field={row.id}
            aria-label="equation of {row.name}"
            onfocus={() => (open = row.key)}
          ></button></span
        >
      {/if}
      {#if near && !equation}<button
          type="button"
          class="btn"
          onclick={() => make(row.key, sheetFile.replaceMissing(file, row.name, near))}
          >use {near}</button
        >{/if}
      {#if !row.isWrong && open !== row.key}
        {@const value = lineValue(row.name, row.waitsFor, valueFor(row.name))}
        <span class="value"><FileValue what={row.name} {value} /></span>
        <ErrorReason mark={markOf(value)} />
      {/if}
      {@render below(row.id)}
    </div>
  {/each}
  <div class="new">
    <SheetLine
      {file}
      reader={rows.reader}
      kind="equation"
      id={NEW}
      {names}
      label="new equation"
      example="gain = M1.gm*Rout"
      onChange={(change) => make(undefined, change)}
      onAccepted={(line) => goOn(line, true)}
    />
  </div>
  {#if rows.values.length}
    <h4>Other values</h4>
    {#each rows.values as view (view.id)}
      <div class="row" data-row={idOf(view.path.slice(0, 2))}>
        <span class="other">{@html view.labelHtml}</span>
        {@render field(view)}
        {@render under(view)}
      </div>
    {/each}
  {/if}
</div>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--s-3);
    min-height: 1.75rem;
    padding: var(--s-0) 0;
    border-top: 1px solid var(--rule);
  }
  .row:first-child,
  h4 + .row {
    border-top: 0;
  }
  .equation {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  .typed,
  .typed .name {
    cursor: text;
  }
  .name {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
  }
  /* An empty line is open, so its edge is dashed, as that of an empty field. */
  .empty {
    flex: 1 1 0;
    height: var(--h-field);
    padding: 0;
    background: var(--accent-tint);
    border: 1px dashed var(--accent);
    border-radius: var(--r-field);
    cursor: text;
  }
  .value {
    margin-left: auto;
    text-align: right;
  }
  .new {
    display: flex;
    flex-wrap: wrap;
    margin-top: var(--s-2);
  }
  h4 {
    margin: var(--s-3) 0 0;
    font: var(--t-head);
    color: var(--muted);
  }
  .other {
    flex: 1 1 0;
  }

  /* On a phone a long equation has the line below its name, and its value stands under it. */
  @container (width < 30rem) {
    .equation:has(:global(.long)) {
      flex-basis: 100%;
      flex-wrap: wrap;
      row-gap: 0;
    }
  }
</style>
