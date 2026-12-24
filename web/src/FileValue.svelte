<script lang="ts">
  // A number of the design of a sheet file, with its table error. Until there is one, a hatched cell
  // stands there and names what it waits for on pointing and on focus.
  import ErrorMark from './ErrorMark.svelte';
  import { markOf, noValueWords, type ShownValue } from './filerows';
  import { htmlPlain } from './labels';

  let {
    value,
    what,
    onOpen,
  }: {
    value: ShownValue | undefined;
    /** What the number is, such as "V(out)". */
    what: string;
    /** Opens a field in its place, for a number that the designer can type instead. */
    onOpen?: () => void;
  } = $props();

  const why = $derived(value && 'html' in value ? '' : noValueWords(value));
</script>

{#snippet shown()}{#if value && 'html' in value}<span class="number">{@html value.html}</span
    >{:else}<span class="hatch"></span>{/if}{/snippet}

{#if onOpen}
  <button type="button" title="{why ? `${why}. ` : ''}Type {htmlPlain(what)}" onclick={onOpen}
    >{@render shown()}</button
  >
{:else if why}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <span role="img" tabindex="0" aria-label="{htmlPlain(what)} {why}" title={why}
    >{@render shown()}</span
  >
{:else}{@render shown()}<ErrorMark mark={markOf(value)} about={htmlPlain(what)} />{/if}

<style>
  button {
    padding: 0;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: text;
  }
  .number {
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    white-space: nowrap;
  }
</style>
