<script lang="ts">
  // The circuit of a sheet file as a schematic that the app draws from its connections. Each transistor
  // shows one number. A click on a part or on the name of a node opens its row.
  import { canvasCircuit, canvasLooks, SHOWS, type CanvasLook, type Show } from './canvas';
  import type { Drawings } from './drawaside';
  import type { CountedFile, FileRows } from './filerows';
  import type { FileValues } from './filevalues';
  import { htmlPlain, qPlain } from './labels';
  import Schematic, { WAITS, type Look } from './Schematic.svelte';

  let {
    show = $bindable(),
    openRow,
    drawings,
    counted,
    rows,
    values,
    onOpen,
  }: {
    /** The number that each transistor shows. */
    show: Show;
    /** The id of the row that is open under the drawing. */
    openRow: string | undefined;
    drawings: Drawings;
    counted: CountedFile;
    rows: FileRows;
    values: FileValues;
    /** Opens a row. After a key, the cursor goes there too. */
    onOpen: (row: string, byKey: boolean) => void;
  } = $props();

  const circuit = $derived(canvasCircuit(counted.lines, rows));
  const looks = $derived(canvasLooks(circuit, rows, values, show));

  function shown(look: CanvasLook | undefined): Look | undefined {
    if (!look) return undefined;
    const { row, value, name, notes, isLeft, isWrong, isNoted, isOutside, isShort } = look;
    const number = value && 'html' in value ? htmlPlain(value.html) : undefined;
    return {
      isOpen: isLeft,
      isWrong,
      isNoted,
      isOutside,
      value: value && (number ?? WAITS),
      isMissed: isShort,
      title: notes.join('\n'),
      button:
        row === undefined
          ? undefined
          : {
              label: [name, number, ...notes].filter(Boolean).join(', '),
              isPressed: openRow === row,
              press: (byKey) => onOpen(row, byKey),
            },
    };
  }
</script>

{#if circuit.parts.length}
  <Schematic
    {circuit}
    {drawings}
    label="The circuit"
    partAt={(part) => shown(looks.parts.get(part))}
    nodeAt={(node) => shown(looks.nodes.get(node))}
  >
    {#snippet top()}
      <label class="show"
        >show <select class="sel" bind:value={show} data-canvas-show>
          {#each SHOWS as each (each)}<option value={each}>{qPlain(each)}</option>{/each}
        </select></label
      >
    {/snippet}
  </Schematic>
{:else}
  <p data-canvas-empty>The circuit has no part yet. Add one in Rows.</p>
{/if}
{#if circuit.undrawn.length}
  <p data-undrawn>
    Not drawn, because a node is missing: {#each circuit.undrawn as { nameHtml, to }, i (nameHtml)}{i
        ? ', '
        : ''}<button type="button" class="link" onclick={() => onOpen(to, true)}
        >{@html nameHtml}</button
      >{/each}
  </p>
{/if}

<style>
  .show {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: var(--s-1);
    padding: var(--s-2) var(--s-2) 0;
    color: var(--muted);
  }
  p {
    margin: var(--s-2) 0;
    color: var(--muted);
  }
  .link {
    padding: 0;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
