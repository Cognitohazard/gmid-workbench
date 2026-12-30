<script lang="ts">
  // The two fields of the range in which the tool looks for a value, with a mark where it finds the value outside.
  // Without its two ends the range closes, and the button that opened it gets the cursor.
  import { tick, type Snippet } from 'svelte';
  import type { FileHost } from './fileHost.svelte';
  import { idOf, type FieldView } from './filefields';
  import MissMark from './MissMark.svelte';
  import type { RangeMiss } from './outsidevoltages';

  let {
    host,
    view,
    miss,
    ends = [],
    field,
    onFocusOpener,
  }: {
    host: FileHost;
    view: FieldView;
    miss?: RangeMiss;
    /** What each empty end means, in grey inside its field. */
    ends?: readonly string[];
    field: Snippet<
      [
        FieldView,
        { hint?: string; hasUnit?: boolean; onType?: (text: string) => string | undefined }?,
      ]
    >;
    onFocusOpener: (id: string) => void;
  } = $props();

  let shown = $state<HTMLElement>();

  const typeAt =
    ({ path }: FieldView) =>
    (text: string): string | undefined => {
      const refused = host.type(path, text);
      const range = idOf(path.slice(0, -1));
      if (refused === undefined) void tick().then(() => shown || onFocusOpener(range));
      return refused;
    };
</script>

{#if view.range}{@const { min, max } = view.range}
  <span class="ends" bind:this={shown}
    >{#if miss}<MissMark {miss} />{/if} between
    {@render field(min, { hasUnit: false, hint: ends[0], onType: typeAt(min) })} and
    {@render field(max, { hasUnit: false, hint: ends[1], onType: typeAt(max) })}
    <span class="unit">{view.unit}</span>{@html miss?.whereHtml
      ? ` at ${miss.whereHtml}`
      : ''}</span
  >{/if}

<style>
  .ends {
    display: contents;
  }
  .unit {
    white-space: nowrap;
  }
</style>
