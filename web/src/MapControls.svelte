<script lang="ts">
  // The controls of the map of two choices, after the two lists that pick them: the result that colours
  // it, the conditions that it checks, and the button that draws it.
  import { GOAL } from '@gmid/mostab-core';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import type { MapHost } from './mapHost.svelte';

  let {
    host,
    colour = $bindable(),
    results,
    at,
    onAt,
    notReady,
  }: {
    host: MapHost;
    /** The result that colours the map, the gate area, or '' for nothing. */
    colour: string;
    /** The results of the sheet, by name, before a map gives its own. */
    results: readonly string[];
    /** The conditions of the sheet in words. */
    at: string;
    /** Opens the choice of the conditions. */
    onAt: (e: MouseEvent) => void;
    /** Why no map can be drawn now. */
    notReady: string;
  } = $props();

  const names = $derived(host.map?.results.map((r) => r.name) ?? results);
  const left = $derived(host.map?.rowsLeft);
  const done = $derived(host.map?.rows.length ?? 0);
</script>

<label title={CONTROL_HELP.mapColour}>
  colour
  <select data-map-colour bind:value={colour}>
    <option value="">none</option>
    <option value={GOAL}>{GOAL}</option>
    {#each names as name (name)}<option value={name}>{name}</option>{/each}
  </select>
</label>
<button type="button" class="at" data-map-at title={CONTROL_HELP.mapAt} onclick={onAt}
  >at {at}</button
>
{#if host.running || left !== 0}
  <button
    type="button"
    class="btn"
    data-draw-map
    title={CONTROL_HELP.drawMap}
    use:disabledWhy={{ reason: host.ready || host.running ? null : notReady, inline: true }}
    onclick={() => (host.running ? host.stop() : host.draw())}
    >{host.running ? 'Stop' : 'Draw map'}</button
  >
{/if}
{#if host.running && left !== undefined}
  <span data-map-rows>{done} of {done + left} rows</span>
{/if}

<style>
  label {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    color: var(--muted);
  }
  span {
    color: var(--muted);
  }
  select {
    font: var(--t-row);
    font-size: var(--row);
    height: var(--h-field);
  }
  .at {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .at:hover {
    text-decoration: underline;
  }
</style>
