<script lang="ts">
  // The short mark of a note that a table owes where a figure is read from it (readerNotes), for a
  // chart and the fields of the Viewer. The full sentence with the fix is the tooltip. A flicker slope that the
  // table does not give is a stand-in, and the slopes of gm from a wide step are not exact, so those
  // marks start with ≈. `name` names the table where the view draws more than one.
  import { FLICKER_SLOPE_DEFAULT, formatQuantity, type ReaderNote } from '@gmid/mostab-core';
  import { APPROX, isApproximate } from './approx';
  import { qLabel } from './labels';
  let { said, name }: { said: ReaderNote; name?: string } = $props();
  const note = $derived(`${said.note.charAt(0).toUpperCase()}${said.note.slice(1)}`);
</script>

<span title="{note}. {said.fix}" data-reader-note={said.about}
  >{#if isApproximate(said)}{APPROX}{/if}{name
    ? `${name}: `
    : ''}{#if said.about === 'gate-capacitance'}no overlap capacitance in the table · {@html qLabel(
      'cgg',
    )} low, {@html qLabel('ft')} high{:else if said.step !== undefined}{@html qLabel('dgm')} and {@html qLabel(
      'd2gm',
    )} from a V<sub>GS</sub> step of {formatQuantity(said.step, 'V', 3)}{:else}flicker slope {FLICKER_SLOPE_DEFAULT}
    assumed · none in the table{/if}</span
>
