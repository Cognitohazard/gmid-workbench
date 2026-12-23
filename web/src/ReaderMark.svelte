<script lang="ts">
  // The short mark of a note that a table owes where a figure is read from it (readerNotes), for a
  // chart and the Sizer. The full sentence with the fix is the tooltip. A slope that the table does
  // not give is a stand-in, so its mark starts with ≈. `name` names the table where the view draws
  // more than one.
  import { FLICKER_SLOPE_DEFAULT, type ReaderNote } from '@gmid/mostab-core';
  import { APPROX } from './approx';
  import { qLabel } from './labels';
  let { said, name }: { said: ReaderNote; name?: string } = $props();
  const note = $derived(`${said.note.charAt(0).toUpperCase()}${said.note.slice(1)}`);
</script>

<span title="{note}. {said.fix}" data-reader-note={said.about}
  >{#if said.about === 'flicker-slope'}{APPROX}{/if}{name
    ? `${name}: `
    : ''}{#if said.about === 'gate-capacitance'}no overlap capacitance in the table · {@html qLabel(
      'cgg',
    )} low, {@html qLabel('ft')} high{:else}flicker slope {FLICKER_SLOPE_DEFAULT} assumed · none in the
    table{/if}</span
>
