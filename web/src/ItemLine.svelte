<script lang="ts" module>
  import type { ItemRef, Segment } from '@gmid/mostab-core';

  /** What the names in a line lead to on a sheet panel. */
  export interface ItemLinks {
    /** The words for a named part where the panel has other ones, as HTML. */
    readonly labelOf: (part: Segment) => string | undefined;
    /** Shows the row or the card of an item, where the panel has one. */
    readonly openItem: (item: ItemRef) => (() => void) | undefined;
    /** The same for a check by its tree key. */
    readonly openCheck: (id: string) => (() => void) | undefined;
  }
</script>

<script lang="ts">
  // One line of an item text: its words as text; names, expressions and values in code font; a
  // name that names a row of the panel, a link to that row.
  import ErrorMark from './ErrorMark.svelte';
  import { itemKey, type MarkedLine } from './resultWords.svelte';

  let { line, links }: { line: MarkedLine; links?: ItemLinks } = $props();
</script>

{#each line as seg, k (k)}{@const label = links?.labelOf(seg)}{@const open =
    seg.ref && links?.openItem(seg.ref)}{#if seg.kind === 'text'}{seg.text}<ErrorMark
      mark={seg.mark}
      about={seg.about ?? ''}
    />{:else if open}<button
      type="button"
      class="nameref"
      class:lab={label !== undefined}
      data-ref={itemKey(seg.ref!)}
      onclick={open}
      ><code
        >{#if label === undefined}{seg.text}{:else}{@html label}{/if}</code
      ></button
    >{:else if label !== undefined}{@html label}{:else}<code>{seg.text}</code>{/if}{/each}
