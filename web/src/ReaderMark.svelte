<script lang="ts">
  // The short mark of a note that a table owes where a figure is read from it (readerNotes), for a
  // chart and the Sizer. The full sentence with the fix is the tooltip. `name` names the table where
  // the view draws more than one.
  import type { ReaderNote } from '@gmid/mostab-core';
  import { qLabel } from './labels';
  let { said, name }: { said: ReaderNote; name?: string } = $props();
</script>

<span title="{said.note}. {said.fix}" data-reader-note={said.about}
  >{name ? `${name}: ` : ''}{#if said.about === 'gate-capacitance'}no overlap capacitance in the
    table · {@html qLabel('cgg')} low, {@html qLabel('ft')} high{:else}no flicker slope in the table
    · 1/f assumed{/if}</span
>
