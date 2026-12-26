<script lang="ts">
  // The button that takes back the last change of the open design. It stands on each side of a sheet.
  import type { FileHost } from './fileHost.svelte';

  let { host }: { host: FileHost } = $props();
</script>

<button
  type="button"
  class="btn"
  aria-disabled={!host.canUndo}
  data-file-undo
  onclick={() => host.undo()}>Undo</button
>
