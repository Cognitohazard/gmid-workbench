<script lang="ts">
  // A number of the design of a sheet file. Until there is one, a hatched cell stands there and names
  // what it waits for on pointing and on focus.
  import type { ShownValue } from './filerows';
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

  /** The most names that the text of a hatched cell gives. */
  const MOST_NAMES = 2;
  const waits = $derived.by((): string => {
    if (value && 'html' in value) return '';
    const names = value?.waitsFor.map(htmlPlain) ?? [];
    if (!names.length) return 'not calculated';
    const more = names.length - MOST_NAMES;
    return `waits for ${names.slice(0, MOST_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  });
</script>

{#snippet shown()}{#if value && 'html' in value}<span class="number">{@html value.html}</span
    >{:else}<span class="hatch"></span>{/if}{/snippet}

{#if onOpen}
  <button type="button" title="{waits ? `${waits}. ` : ''}Type {htmlPlain(what)}" onclick={onOpen}
    >{@render shown()}</button
  >
{:else if waits}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <span role="img" tabindex="0" aria-label="{htmlPlain(what)} {waits}" title={waits}
    >{@render shown()}</span
  >
{:else}{@render shown()}{/if}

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
  .hatch {
    display: inline-block;
    width: 3.625rem;
    height: 0.6875rem;
    vertical-align: middle;
    background: repeating-linear-gradient(-45deg, var(--faint) 0 1px, transparent 1px 4px);
  }
</style>
