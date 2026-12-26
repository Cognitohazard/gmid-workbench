<script lang="ts">
  // One line about the files of the designer (tableline.ts): what is with them, the button that helps, and the
  // names of what the line counts.
  import BenchLine from './BenchLine.svelte';
  import type { LineAct, TableLine } from './tableline';

  let {
    line,
    onAct,
    onClose,
  }: { line: TableLine; onAct: (kind: LineAct) => void; onClose: () => void } = $props();

  const id = $props.id();
  let isOpen = $state(false);
</script>

<BenchLine data-table-line={line.act?.kind ?? 'damaged'}>
  <span role="status"
    >{#each line.text as part, i (i)}{#if typeof part === 'string'}{part}{:else if 'folder' in part}<span
          class="v">{part.folder}</span
        >{:else}<button
          class="opener"
          aria-expanded={isOpen}
          aria-controls={isOpen ? id : undefined}
          onclick={() => (isOpen = !isOpen)}>{part.counts}</button
        >{/if}{/each}</span
  >
  {#snippet acts()}
    {@const { act } = line}
    {#if act}<button class="btn" onclick={() => onAct(act.kind)}>{act.label}</button>{/if}
    {#if line.canClose}<button class="btn" aria-label="Close" onclick={onClose}>×</button>{/if}
  {/snippet}
  {#snippet below()}
    {#if isOpen}
      <ul {id}>
        {#each line.names as name (name)}<li class="v">{name}</li>{/each}
      </ul>
    {/if}
  {/snippet}
</BenchLine>

<style>
  ul {
    margin: 4px 0;
    padding-left: 18px;
  }
</style>
