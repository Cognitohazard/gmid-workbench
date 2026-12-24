<script lang="ts">
  // Lists the transistors of an open sheet file in the Viewer, which reads the sheet through these props.
  // It draws nothing.
  import type { SheetViewer, ViewedSheet } from './sheetviewer.svelte';

  const { id, viewer, ...sheet }: { id: string; viewer: SheetViewer } & ViewedSheet = $props();
  $effect(() => viewer.publish(id, sheet));
</script>
