<!-- The rows of what is outside the circuit of a sheet file: each supply, input and load with its value, the range
     that the design must work over, and how far the value can go with the sizes of the design. -->
<script lang="ts">
  import { nodeVoltageName, sheetFile } from '@gmid/mostab-core';
  import { tick, type ComponentProps, type Snippet } from 'svelte';
  import type { FileHost } from './fileHost.svelte';
  import FileMessage from './FileMessage.svelte';
  import { idOf, type FieldView } from './filefields';
  import type { FileRows, OutsideRow } from './filerows';
  import type { FileValues } from './filevalues';
  import { escapeHtml } from './labels';
  import MissMark from './MissMark.svelte';
  import {
    limitNames,
    limitTitle,
    pastSupplies,
    supplyQuestion,
    voltagesOf,
  } from './outsidevoltages';
  import PartForm from './PartForm.svelte';
  import { endFields, endsOf, setOutside, supplyField } from './partforms';
  import Reach from './Reach.svelte';

  type Path = sheetFile.EntryPath;

  let {
    host,
    rows,
    values,
    reach,
    nodes,
    editing,
    isPicked,
    field,
    under,
    below,
    whenOpen,
    nameButton,
    onOpen,
    onFocusField,
    onFocusOpener,
    onClose,
    onRemove,
  }: {
    host: FileHost;
    rows: FileRows;
    values: FileValues;
    /** How far each value from outside the circuit can go. */
    reach?: ComponentProps<typeof Reach>['reach'];
    /** The nodes that a form offers. */
    nodes: readonly string[];
    /** The id of the form that is open. */
    editing: string | undefined;
    /** Whether the row was clicked on the canvas. */
    isPicked: (id: string) => boolean;
    field: Snippet<
      [
        FieldView,
        {
          hint?: string;
          hasUnit?: boolean;
          aboutHtml?: string;
          onType?: (text: string) => string | undefined;
        }?,
      ]
    >;
    /** What stands under the row of a field, with the meaning of the empty ends of its range, and the message
     *  alone. */
    under: Snippet<[FieldView, boolean, (readonly string[])?]>;
    below: Snippet<[string]>;
    /** What a row shows only where it is open. */
    whenOpen: Snippet<[string]>;
    nameButton: Snippet<[id: string, nameHtml: string, title: string, inLine: string]>;
    /** Opens a field that a row does not have yet, and goes to `field`. */
    onOpen: (path: Path, field: Path) => void;
    onFocusField: (id: string) => void;
    /** Goes back to the button that opened what is closed now. */
    onFocusOpener: (id: string) => void;
    onClose: () => void;
    onRemove: (path: Path) => void;
  } = $props();

  const { file, pair, lines } = $derived(host.counted!);
  const voltageOf = $derived(voltagesOf(host.counted!, values.numberOf));
  /** Between which nodes the supplies hold the inputs. */
  const limit = $derived(limitNames(host.counted!, voltageOf));
  /** What stands under a typed voltage that lies past every supply, by its node. */
  const past = $derived(
    pastSupplies(host.counted!, values.points.length ? values.points : [{ voltageOf }]),
  );
  const pastAt = ({ nodes: at, field }: OutsideRow): string | undefined =>
    field.state === 'typed' ? at?.map((node) => past.get(node)).find((says) => says) : undefined;
  const question = $derived(supplyQuestion(host.counted!, rows.outside, values.pastTyped));
  const make = (change: sheetFile.Change): string | undefined => host.make(change);
  let list = $state<HTMLElement>();

  /** Types an end of the operating range. Without both ends the range closes. */
  function typeEnd(path: Path, text: string): string | undefined {
    const refused = host.type(path, text);
    const id = idOf(path.slice(0, -1));
    const isOpen = rows.outside.some((r) => r.range && idOf(r.rangePath!) === id);
    if (refused === undefined && !isOpen) onFocusOpener(id);
    return refused;
  }

  /** The values from outside whose range is not calculated yet, in the order of their rows. */
  const unreached = $derived(
    reach
      ? rows.outside.flatMap(({ param }) => param ?? []).filter((p) => !reach.ranges.range(p))
      : [],
  );
  const reachButton = () => list?.querySelector<HTMLElement>('[data-find-reach]');
  // The button goes on to the next row while the search runs, and keeps the cursor. The last range takes
  // the place of the button, and so its row gets the cursor.
  $effect.pre(() => {
    void unreached;
    const button = reachButton();
    if (!button || document.activeElement !== button) return;
    const cell = button.closest<HTMLElement>('[data-works-over]');
    void tick().then(() => (reachButton() ?? cell)?.focus({ preventScroll: true }));
  });

  /** Gives each input of a pair a value of its own, and goes to the field of the second one. */
  function untieInputs([first, second]: readonly string[]): void {
    make(sheetFile.untieInputs(pair, first));
    onFocusField(idOf(['imposed', second]));
  }

  /** Gives an input the value of the other one of its pair, and goes to the field that is left. */
  function tieInputs(node: string, other: string): void {
    make(sheetFile.tieInputs(pair, node));
    onFocusField(idOf(['imposed', other]));
  }
</script>

<!-- The button that opens the range of a voltage that the tool finds. -->
{#snippet openRange(
  { field: { rangePath } }: OutsideRow,
  words: string,
  look: string,
  title?: string,
)}<button
    type="button"
    class={look}
    {title}
    data-opens={idOf(rangePath!)}
    onclick={() => onOpen(rangePath!, [...rangePath!, 'min'])}>{words}</button
  >{/snippet}

<div bind:this={list}>
  <div class="row head" aria-hidden="true">
    <span></span><span>design point</span><span>must work over</span>{#if reach}<span class="reach"
        >works over, with these sizes</span
      >{/if}
  </div>
  {#each rows.outside as row (idOf(row.path))}
    {@const id = `outside.${idOf(row.path)}`}
    {@const rowId = idOf(row.path.slice(0, 2))}
    {@const isAsked = question?.at === idOf(row.path)}
    <div class="row" data-row={rowId} data-is-picked={isPicked(rowId) || undefined}>
      <span class="what">
        {#if row.canRename || row.part}
          {@render nameButton(
            id,
            `${escapeHtml(row.word)}${row.nameHtml ? ` ${row.nameHtml}` : ''}`,
            row.part ? `${row.part} in the netlist` : 'Type another word',
            row.part ?? nodeVoltageName(String(row.path[1])),
          )}
        {:else}<span class="plain">{row.word}</span>{/if}
        {#if row.nodes && row.nodes.length > 1}<button
            type="button"
            class="link of-pair"
            title="Give each input a voltage of its own"
            onclick={() => untieInputs(row.nodes!)}>untie</button
          >{/if}
        {#if row.nodes && row.tieTo}<button
            type="button"
            class="link of-pair"
            title="Give both inputs the voltage of {row.tieTo}"
            onclick={() => tieInputs(row.nodes![0], row.tieTo!)}>tie</button
          >{/if}
        <span class="ends">{row.between}</span>
      </span>
      {@render field(row.field, { aboutHtml: pastAt(row) })}
      <span class="range">
        {#if row.rangePath}<span class="narrow">must work over</span>{/if}
        {#if row.range}
          {@const { min, max } = row.range}
          {@const hint = row.field.text}
          {@render field(min, { hint, hasUnit: false, onType: (text) => typeEnd(min.path, text) })} to
          {@render field(max, { hint, onType: (text) => typeEnd(max.path, text) })}
        {:else if row.rangePath}<button
            type="button"
            class="link"
            data-opens={idOf(row.rangePath)}
            onclick={() => onOpen(row.rangePath!, [...row.rangePath!, 'min'])}>+ range</button
          >{:else if row.isInput && !row.field.range && !isAsked}
          {@const miss = values.missOf(row.field)}
          <span class="limit" data-limit
            >{#if miss}<MissMark {miss} />{/if}
            {limit ? 'limit ' : ''}{@render openRange(
              row,
              limit ? limit.join(' to ') : limit === null ? 'no limit' : '+ range',
              'link',
              limitTitle(limit),
            )}{@html miss?.whereHtml ? ` at ${miss.whereHtml}` : ''}</span
          >{/if}
      </span>
      {#if reach && row.param !== undefined}<Reach
          param={row.param}
          word={row.word}
          {reach}
          {unreached}
          {lines}
        />{/if}
      {@render under(row.field, true, row.isInput && limit ? limit : [])}
      {#if isAsked}<div class="form" data-supply-question>
          <FileMessage
            message={question!.message}
            isNote
            onMake={(change) => {
              make(change);
              onFocusField(row.field.id);
            }}
            >{#if row.isInput}{@render openRange(row, '+ range', 'btn')}{/if}</FileMessage
          >
        </div>{/if}
      {#if row.range}{@render below(row.range.min.id)}{@render below(row.range.max.id)}{/if}
      {#if editing === id}
        <div class="form">
          <PartForm
            label={row.word}
            fields={[
              ...(row.canRename ? [{ key: 'word', label: 'what it is', value: row.word }] : []),
              ...(row.part ? [{ key: 'name', label: 'name', value: row.part }] : []),
              ...(row.part ? endFields(endsOf(file, row.path)) : []),
              ...(row.nodes && row.field.state !== 'find' ? [supplyField(file, row.nodes)] : []),
            ]}
            {nodes}
            onSet={(key, text) => make(setOutside(pair, row, key, text))}
            onRemove={row.part ? () => onRemove(row.path.slice(0, 2)) : undefined}
            {onClose}
          />
        </div>
        {@render whenOpen(rowId)}
      {/if}
    </div>
  {/each}
</div>

<style>
  .row {
    /* As wide as a number such as "−708.6 m", because the number without its prefix is another value. */
    --field-width: calc(4.9rem * var(--text-scale));
    display: grid;
    grid-template-columns:
      minmax(6.5rem, 1fr) calc(4.9rem * var(--text-scale) + 1.85rem)
      11.5rem minmax(11rem, 1.75fr);
    align-items: center;
    column-gap: var(--s-2);
    min-height: 1.75rem;
    padding: var(--s-0) 0;
  }
  .row + .row {
    border-top: 1px solid var(--rule);
  }
  .head {
    min-height: 0;
    font: var(--t-note);
    color: var(--muted);
  }
  .head .reach {
    text-align: center;
  }
  .limit {
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    color: var(--muted);
  }
  .plain {
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .row :global(.name) {
    font-weight: 400;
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
  .of-pair {
    margin-left: var(--s-1);
    font: var(--t-note);
  }
  .ends {
    display: block;
    font: var(--t-note);
    color: var(--muted);
  }
  .form {
    grid-column: 1 / -1;
  }
  .row :global(.underfield) {
    grid-column: 2 / -1;
  }
  /* What stands under a field runs on to the right of it, and does not move the field. */
  .row :global(.fieldcell > [data-note]) {
    width: 0;
    min-width: 100%;
    white-space: nowrap;
  }
  .narrow {
    display: none;
  }

  .range {
    --field-width: calc(3.75rem * var(--text-scale));
  }

  /* A narrow row stacks what stands beside it in a wide one. */
  @container (width < 40rem) {
    .head {
      display: none;
    }
    .narrow {
      display: inline;
      color: var(--muted);
    }
    .row:not(.head) {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .row :global(.fieldcell > [data-note]) {
      white-space: normal;
    }
    .range,
    .row > :global([data-works-over]),
    .row :global(.underfield) {
      grid-column: 1 / -1;
    }
  }
</style>
