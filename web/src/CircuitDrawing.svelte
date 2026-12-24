<script lang="ts">
  // The schematic of the netlist in hand, drawn from its connections. A transistor without a channel type
  // is blue, and so is a box that has one inside. A box that stands for a circuit of the file opens with a
  // click, and the path above the drawing leads back.
  import type { Part } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import type { NetlistImport } from './netlistimport.svelte';
  import Remarks from './Remarks.svelte';
  import Schematic, { type Look } from './Schematic.svelte';

  let {
    netlist,
    lit = [],
  }: {
    netlist: NetlistImport;
    /** The transistors that light up, as the netlist names them. */
    lit?: readonly string[];
  } = $props();

  const plain = $derived(netlist.drawn);
  const calls = $derived(
    new Map(
      plain.parts.flatMap((p) => {
        const circuit = circuitOf(p);
        return circuit === undefined ? [] : [[p.name, circuit] as const];
      }),
    ),
  );
  /** The circuit of the file that a box stands for. */
  function circuitOf(p: Part): string | undefined {
    if (p.kind !== 'box' || p.text === undefined) return undefined;
    return plain.circuits.find((c) => c.name === p.text)?.name;
  }
  /** The drawn parts that these transistors are in: the transistor itself, or the box around it. */
  function holding(transistors: readonly string[]): Set<string> {
    const lead = netlist.opened.map((c) => `${c.part}.`).join('');
    const inside = transistors.filter((t) => t.startsWith(lead)).map((t) => t.slice(lead.length));
    const names = plain.parts.map((p) => p.name);
    return new Set(names.filter((n) => inside.some((t) => t === n || t.startsWith(`${n}.`))));
  }
  const open = $derived(
    netlist.models.filter((m) => !m.type && !m.isOther).flatMap((m) => m.parts.map((p) => p.name)),
  );

  const [toAnswer, pointed] = $derived([holding(open), holding(lit)]);
  function lookOf(part: string): Look {
    const circuit = calls.get(part);
    return {
      isOpen: toAnswer.has(part),
      isLit: pointed.has(part),
      button:
        circuit === undefined
          ? undefined
          : {
              label: `open ${part}, circuit ${circuit}`,
              press: () => void enter(part, circuit),
            },
    };
  }

  let path = $state<HTMLElement>();
  /** The box that gets the focus back when its circuit closes. */
  let left: string | undefined;

  async function enter(part: string, circuit: string): Promise<void> {
    netlist.enter(part, circuit);
    await tick();
    path?.querySelector<HTMLElement>('button:last-of-type')?.focus();
  }
  function leave(depth: number): void {
    left = netlist.opened[depth].part;
    netlist.leave(depth);
  }
  const levels = $derived([
    netlist.circuit || 'top level',
    ...netlist.opened.map((c) => `${c.part} ${c.circuit}`),
  ]);
  /** What the drawing leaves out or shows in another way. The other notes stand beside the questions. */
  const notes = $derived(
    plain.notes.filter(
      (n) => !netlist.read?.notes.some((o) => o.line === n.line && o.reason === n.reason),
    ),
  );
</script>

{#if calls.size || levels.length > 1}
  <p class="path" bind:this={path} data-drawing-path>
    {#each levels as level, i (i)}{#if i < levels.length - 1}<button
          type="button"
          class="btn quiet"
          onclick={() => leave(i)}>{level}</button
        ><span aria-hidden="true">›</span>{:else}<b>{level}</b>{/if}{/each}
    {#if calls.size}<span class="hint">click a box to see its circuit</span>{/if}
  </p>
{/if}
<div data-netlist-drawing>
  <Schematic
    name={plain.circuit}
    circuit={plain}
    drawings={netlist.drawings}
    keepsPlaces
    label="drawing of {levels.at(-1)}"
    partAt={lookOf}
    onDrawn={(focus) => {
      if (left !== undefined) focus(left);
      left = undefined;
    }}
  />
</div>
{#if notes.length}
  <details data-drawing-notes>
    <summary>{notes.length} {notes.length === 1 ? 'note' : 'notes'} on the drawing</summary>
    <Remarks remarks={notes} />
  </details>
{/if}

<style>
  .path {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    margin: 0 0 var(--s-1);
  }
  .path .btn {
    height: auto;
    padding: 0;
    font: inherit;
  }
  .hint {
    color: var(--muted);
  }
  details {
    margin-top: var(--s-2);
  }
  summary {
    color: var(--muted);
    cursor: pointer;
  }
</style>
