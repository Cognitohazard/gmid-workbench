<script lang="ts">
  // The table error beside a number: `± 0.1 dB`. A click opens its reason (ErrorReason.svelte) under
  // the row. It follows the number it describes, before the limit of a check. `about` names that
  // number for a screen reader. Its look is .terr (app.css).
  import type { ErrorMark } from './errorHost.svelte';
  let { mark, about }: { mark: ErrorMark | undefined; about: string } = $props();
</script>

<!-- A block drops a plain space at its start, and the line may break between the two. -->
<!-- eslint-disable-next-line svelte/no-useless-mustaches -->
{#if mark}{' '}<button
    type="button"
    class="terr"
    class:near={mark.near}
    aria-expanded={mark.open}
    aria-label="table error of {about}, {mark.text}"
    data-table-error={mark.near ? 'within' : 'over'}
    onclick={mark.toggle}>{mark.text}</button
  >{/if}
