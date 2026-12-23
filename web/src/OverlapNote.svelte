<script lang="ts">
  // The short mark of a table without the overlap capacitance, for a view that shows a figure read
  // from its gate capacitance. The full sentence with the fix is the tooltip, and the data-quality
  // line gives it too. `name` names the table where the view draws more than one.
  import { CAPACITANCE_FIX } from '@gmid/mostab-core';
  import { qLabel } from './labels';
  let { note, name }: { note: string; name?: string } = $props();
</script>

<span title="{note}. {CAPACITANCE_FIX}" data-capacitance-note
  >{name ? `${name}: ` : ''}no overlap capacitance in the table · {@html qLabel('cgg')} low, {@html qLabel(
    'ft',
  )} high</span
>
