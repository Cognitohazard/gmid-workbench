<script lang="ts">
  // The controls of the map of two choices, after the two lists that pick them: the result that colours
  // it, the conditions that it checks, and the button that draws it.
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP, NOT_YET } from './help';
  import type { MapHost } from './mapHost.svelte';
  import { GATE_AREA } from './mapwords';
  import ResultOptions from './ResultOptions.svelte';

  let {
    host,
    results,
    at,
    onAt,
  }: {
    host: MapHost;
    /** The results of the sheet, by name. */
    results: readonly string[];
    /** The conditions of the sheet in words. */
    at: string;
    /** Opens the choice of the conditions. */
    onAt: (e: MouseEvent) => void;
  } = $props();

  /** Why no map can be drawn now. */
  const notReady = $derived(host.unmapped ? CONTROL_HELP.analysisUndetermined : NOT_YET);
  const rows = $derived(host.map?.rows.length ?? 0);
  const left = $derived(host.map?.rowsLeft);
  /** The rows of a finished map whose edges are still compared with the error of the table. */
  const edges = $derived(host.map?.edgesLeft);
</script>

<label title={CONTROL_HELP.mapColour}>
  colour
  <select data-map-colour bind:value={host.colour}>
    <option value="">none</option>
    <option value={GATE_AREA}>{GATE_AREA}</option>
    <ResultOptions names={results} />
  </select>
</label>
<button type="button" class="at" data-map-at title={CONTROL_HELP.mapAt} onclick={onAt}
  >at {at}</button
>
{#if host.running || left !== 0 || edges}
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
  <span data-map-rows
    >{#if left}{rows} of {rows + left} rows{:else}edges, {rows - (edges ?? 0)} of {rows} rows{/if}</span
  >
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
