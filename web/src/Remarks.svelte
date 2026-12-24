<script lang="ts">
  // Lines of a netlist, each with what the reader has to say about it.
  import type { CircuitRemark } from '@gmid/mostab-core';

  let { remarks }: { remarks: readonly CircuitRemark[] } = $props();
</script>

{#each remarks as { line, text, reason } (`${line} ${reason}`)}
  <div class="remark">
    <code>{text}</code>
    <p>{reason}</p>
  </div>
{/each}

<style>
  .remark {
    margin-bottom: var(--s-1);
  }
  code {
    font-family: var(--mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    color: var(--muted);
  }
</style>
