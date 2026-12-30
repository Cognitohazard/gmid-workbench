<script lang="ts">
  // The mark of a design on the map of two choices and in its table, around the origin of the drawing
  // it is in: an open diamond is the design on the sheet, a filled one the design that the goal
  // of the sheet prefers, and a ring the most room.
  let { kind }: { kind: 'yours' | 'best' | 'roomiest' } = $props();
</script>

{#if kind === 'roomiest'}
  <circle class="open" r="6" />
{:else}
  <rect class:open={kind === 'yours'} x="-5.6" y="-5.6" width="11.2" height="11.2" />
{/if}

<style>
  rect {
    transform: rotate(45deg);
    fill: var(--ink);
    stroke: var(--bg);
    stroke-width: 1.8;
  }
  .open {
    fill: var(--bg);
    stroke: var(--ink);
    stroke-width: 2;
  }
</style>
