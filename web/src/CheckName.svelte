<script lang="ts">
  // The name of a check in a text of a sheet panel, a link to its row or to the card of its block.
  import type { ItemLinks } from './ItemLine.svelte';
  import { itemKey, type ResultWords } from './resultWords.svelte';

  let {
    id,
    text,
    words,
    links,
  }: {
    /** Its tree key. */
    id: string;
    text: string;
    words: ResultWords;
    links: ItemLinks;
  } = $props();

  const open = $derived(links.openCheck(id));
</script>

{#if open}<button
    type="button"
    class="nameref lab"
    data-ref={itemKey(words.checkRef(id))}
    onclick={open}><code>{text}</code></button
  >{:else}{text}{/if}
