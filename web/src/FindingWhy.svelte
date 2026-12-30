<script lang="ts">
  // The word "why" of a finding, which opens the list behind it: its sentence, its equation and its numbers.
  import { lineText, type Why } from '@gmid/mostab-core';
  import { whyLabel, whyList } from './finding';
  import type { ItemLinks } from './ItemLine.svelte';
  import Listed from './Listed.svelte';

  let { why, links }: { why: Why; links: ItemLinks } = $props();
</script>

<Listed listOf={() => whyList(why, links)} labelOf={() => `why ${lineText(why.name)}`}
  ><button
    type="button"
    class="lact"
    data-list-of="why"
    aria-label={whyLabel(why)}
    aria-expanded="false">why</button
  ></Listed
>
