<script lang="ts">
  // The two fields of the range in which the tool looks for a value, with a mark where it finds the value outside.
  // Without its two ends the range closes, and the button that opened it gets the cursor.
  import { tick, type Snippet } from 'svelte';
  import type { FileHost } from './fileHost.svelte';
  import { idOf, type FieldView, type RangeView } from './filefields';
  import MissMark from './MissMark.svelte';
  import type { RangeMiss } from './outsidevoltages';

  let {
    host,
    range,
    end,
    miss,
    ends = [],
    hasUnit = true,
    field,
    onFocusOpener,
  }: {
    host: FileHost;
    range: RangeView;
    /** The only end to show, where the range is a limit. */
    end?: 'min' | 'max';
    miss?: RangeMiss;
    /** What each empty end means, in grey inside its field. */
    ends?: readonly string[];
    hasUnit?: boolean;
    field: Snippet<
      [
        FieldView,
        { hint?: string; hasUnit?: boolean; onType?: (text: string) => string | undefined }?,
      ]
    >;
    onFocusOpener?: (id: string) => void;
  } = $props();

  let shown = $state<HTMLElement>();

  const typeAt =
    ({ path }: FieldView) =>
    (text: string): string | undefined => {
      const refused = host.type(path, text);
      const opener = idOf(path.slice(0, -1));
      if (refused === undefined) void tick().then(() => shown || onFocusOpener?.(opener));
      return refused;
    };
</script>

{#snippet endField(key: 'min' | 'max', hint?: string)}{@render field(range[key], {
    hasUnit: false,
    hint,
    onType: typeAt(range[key]),
  })}{/snippet}

<span class="ends" bind:this={shown}
  >{#if miss}<MissMark {miss} />{/if}
  {#if end}{end === 'min' ? 'at least' : 'at most'} {@render endField(end)}{:else}between
    {@render endField('min', ends[0])} and {@render endField('max', ends[1])}{/if}
  {#if hasUnit}<span class="unit">{range.min.unit}</span>{/if}{@html miss?.whereHtml
    ? ` at ${miss.whereHtml}`
    : ''}</span
>

<style>
  .ends {
    display: contents;
  }
  .unit {
    white-space: nowrap;
  }
</style>
