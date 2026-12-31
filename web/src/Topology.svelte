<script lang="ts">
  // What the side `This topology` of a sheet shows: the critical requirements, and the choices with their ranges.
  // A tick lets a choice change, and without it the design holds the number. Each field is the one that the side
  // of the design has.
  import { sheetFile } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import FileField from './FileField.svelte';
  import { idOf, numberText, readText, type FieldView, type Message } from './filefields';
  import type { FileHost } from './fileHost.svelte';
  import FileMessage from './FileMessage.svelte';
  import { htmlPlain } from './labels';
  import Tolerance from './Tolerance.svelte';
  import type { TopologyHost } from './topologyHost.svelte';
  import type { ChoiceRow } from './topologyrows';
  import UndoButton from './UndoButton.svelte';

  let {
    calculation,
    files,
    topology,
    checkAt,
  }: {
    calculation: Calculation;
    /** The open sheet. */
    files: FileHost;
    topology: TopologyHost;
    /** The control of the conditions, which the other side has too. */
    checkAt: Snippet;
  } = $props();

  const uid = $props.id();
  const { choices, targets } = $derived(topology);
  const { messages } = $derived(files.rows);

  /** Why a tick could not go, at the row of the choice. */
  let kept = $state.raw<{ address: string; why: string }>();
  function toggle({ choice: { address, isHeld } }: ChoiceRow, box: HTMLInputElement): void {
    const why = files.make(sheetFile.hold(files.counted.pair, address, !isHeld));
    kept = why === undefined ? undefined : { address, why };
    // A refused click leaves the tick as it was.
    if (why !== undefined) box.checked = !isHeld;
  }

  /** The number that the design has now. One that the tool finds is in the result. */
  const nowText = ({ choice: { name }, value }: ChoiceRow): string => {
    if (value.state !== 'find') return value.number ?? '';
    const found = calculation.result?.values[name];
    return found !== undefined && Number.isFinite(found)
      ? numberText(found, value.units, readText)
      : '';
  };
  const messageId = (id: string): string => `${uid}-${id}`;
</script>

{#snippet field(view: FieldView, { fault, min }: Partial<ChoiceRow> = {}, hint?: string)}<FileField
    {view}
    {hint}
    isWrong={!!fault || messages.has(view.id)}
    messageId={messageId((fault && min ? min : view).id)}
    onType={(text) => files.type(view.path, text)}
  />{/snippet}

<!-- What is wrong at a field, below its row. The two ends of a range have one message for a fault of both. -->
{#snippet under(view: FieldView, fault?: Message)}
  {@const message = fault ?? messages.get(view.id)}
  {#if message?.html}<div class="under">
      <FileMessage {message} id={messageId(view.id)} onMake={(change) => void files.make(change)} />
    </div>{/if}
{/snippet}

<div class="at">{@render checkAt()}</div>
<div class="cols">
  <section class="targets" aria-labelledby="{uid}-targets">
    <div class="head"><h4 id="{uid}-targets">Targets</h4></div>
    {#each targets as row (idOf(row.path))}
      <div class="row" data-row={idOf(row.path)} data-target={row.of}>
        <span class="name">{@html row.nameHtml}</span>
        <span class="u">{row.op}</span>
        {@render field(row.field)}
        <span class="u"
          >{`${row.field.unit} `}{#if row.tolerance?.list}<Tolerance
              list={row.tolerance.list}
              text={row.tolerance.list.totalHtml}
            />{/if}</span
        >
        {@render under(row.field)}
      </div>
    {:else}
      <p class="none">No critical requirement</p>
    {/each}
  </section>
  <section class="choices" aria-labelledby="{uid}-choices">
    <div class="head">
      <h4 id="{uid}-choices">Choices</h4>
      <UndoButton host={files} />
    </div>
    {#if choices.length}
      <div class="row heads" aria-hidden="true">
        <span class="both">may change</span><span>from</span><span>to</span><span></span><span
          class="now">now</span
        >
      </div>
    {:else}<p class="none">No choice</p>{/if}
    {#each choices as row (row.choice.address)}
      {@const { choice, nameHtml, label, unit, fault, value, min, max } = row}
      <div class="row" data-row={idOf(choice.path)} data-choice-row={choice.address}>
        <input
          type="checkbox"
          checked={!choice.isHeld}
          aria-label="{htmlPlain(nameHtml)} may change"
          onchange={(e) => toggle(row, e.currentTarget)}
        />
        <span class="name" title={label}>{@html nameHtml}</span>
        {#if choice.isHeld}
          {@render field(value)}
          <span class="stays"
            >{#if unit}<span class="u">{unit}</span>{/if}stays</span
          >
          {@render under(value, fault)}
        {:else}
          {@render field(min, row, row.endedBy?.[0])}
          {@render field(max, row, row.endedBy?.[1])}
          <span class="u">{unit}</span>
          <span class="now" data-now>{nowText(row)}</span>
          {@render under(min, fault)}{#if !fault}{@render under(max)}{/if}
        {/if}
        {#if kept?.address === choice.address}
          <p class="under why" role="status" data-kept>{kept.why}</p>
        {/if}
      </div>
    {/each}
  </section>
</div>

<style>
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr);
    gap: 0 2rem;
    margin-top: var(--s-2);
    align-items: start;
  }
  .at {
    margin-top: var(--s-2);
  }
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    /* The height of the head that has a button, so both lists start at one line. */
    min-height: calc(var(--h-button) + var(--s-1) + 1px);
    padding-bottom: var(--s-1);
    border-bottom: 1px solid var(--ink);
  }
  h4 {
    margin: 0;
    font: var(--t-head);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .row {
    display: grid;
    align-items: center;
    min-height: 2.125rem;
    column-gap: var(--s-2);
    border-bottom: 1px solid var(--rule);
    --field-width: 100%;
  }
  .targets .row {
    grid-template-columns: minmax(6rem, 1fr) 0.75rem 5.25rem minmax(3rem, 1fr);
  }
  .choices .row {
    grid-template-columns: 1rem minmax(6.5rem, 1fr) 5.25rem 5.25rem 2.25rem 5rem;
  }
  .heads {
    align-items: end;
    min-height: 1.5rem;
    padding-bottom: var(--s-0);
    font: var(--t-note);
    color: var(--muted);
  }
  .heads .both {
    grid-column: 1 / 3;
  }
  .row input[type='checkbox'] {
    margin: 0;
    accent-color: var(--accent);
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .u,
  .stays,
  .now {
    color: var(--muted);
  }
  .stays {
    grid-column: 4 / -1;
  }
  .stays .u {
    margin-right: var(--s-3);
  }
  /* A row with a line under its fields has the same space above them. */
  .row:has(.under) {
    padding-top: var(--s-1);
  }
  .now {
    text-align: right;
    white-space: nowrap;
  }
  .row:not(.heads) .now {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .under {
    grid-column: 2 / -1;
  }
  .targets .under {
    grid-column: 1 / -1;
  }
  .why {
    margin: 0 0 var(--s-1);
    color: var(--near);
  }
  .none {
    margin: var(--s-2) 0;
    color: var(--muted);
  }

  @container (width < 44rem) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s-4) 0;
    }
  }
  @container (width < 30rem) {
    .choices .row {
      grid-template-columns: 1rem minmax(4.25rem, 1fr) 4rem 4rem 1.75rem 4rem;
      column-gap: 0.3125rem;
    }
  }
</style>
