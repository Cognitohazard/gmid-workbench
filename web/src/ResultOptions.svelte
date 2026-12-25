<script lang="ts">
  // The results of a sheet as the options of a list that picks one: first those of the sheet itself, then
  // a group for the nodes, and one for each transistor and each block.
  import { nodeOfName, PROVIDE_SEP } from '@gmid/mostab-core';
  import { resultText } from './labels';

  let { names }: { names: readonly string[] } = $props();

  const NODES = 'node voltages';
  /** The group of a result, or none for a result of the sheet itself. */
  const groupOf = (name: string): string | undefined => {
    if (nodeOfName(name) !== undefined) return NODES;
    const at = name.indexOf(PROVIDE_SEP);
    return at > 0 ? name.slice(0, at) : undefined;
  };
  const own = $derived(names.filter((name) => groupOf(name) === undefined));
  const groups = $derived([...new Set(names.flatMap((name) => groupOf(name) ?? []))]);
</script>

{#snippet options(of: readonly string[])}
  {#each of as name (name)}<option value={name}>{resultText(name)}</option>{/each}
{/snippet}

{@render options(own)}
{#each groups as group (group)}
  <optgroup label={group}
    >{@render options(names.filter((name) => groupOf(name) === group))}</optgroup
  >
{/each}
