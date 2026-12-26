<script lang="ts">
  // The notes on a result, one click away in the Details tab. Nothing went wrong there. A range end can read a
  // current that the circuit moves, or a device without a declared polarity is read as n-channel. The warnings
  // that the verdict or a row already tells stand here too, and what a conversion changed.

  import ConversionNote from './ConversionNote.svelte';
  import { typeset } from './errortext';
  import type { FileHost } from './fileHost.svelte';
  import { markNames } from './labels';
  import type { SheetReport } from './opensheet';
  import type { ResultNotes } from './resultNotes.svelte';
  import type { SheetTables } from './sheetTables.svelte';
  import { capital } from './words';

  let {
    notes,
    tables,
    files,
    report,
    onGo,
    onRemoveReport,
  }: {
    notes: ResultNotes;
    tables: SheetTables;
    /** The open sheet. */
    files: FileHost;
    /** What the conversion of the design from an earlier format changed. */
    report: SheetReport | undefined;
    onGo: (field: string) => void;
    onRemoveReport: () => void;
  } = $props();

  const { boundNote, boundGroups } = $derived(tables);
  const { restatedWarnings, rangeNotes, unitsNote, widthsNote, unitNames, errorNotes } =
    $derived(notes);
  const { rows } = $derived(files);
  const { file } = $derived(files.counted);
</script>

{#if notes.count}
  <details class="swhy snotes-more" data-range-notes>
    <summary>notes · {notes.count}</summary>
    {#if report}
      <ConversionNote
        text="This sheet is converted from an earlier format."
        {file}
        {rows}
        {report}
        {onGo}
        done="Remove"
        onDone={onRemoveReport}
      />
    {/if}
    {#each restatedWarnings as w, k (k)}<p class="pwarn">{w}</p>{/each}
    {#each rangeNotes as n, k (k)}<p class="pinfo">{n}</p>{/each}
    {#if unitsNote}<p class="pinfo" data-units-note>
        {@html markNames(unitsNote, unitNames, [])}
      </p>{/if}
    {#if widthsNote}<p class="pinfo" data-widths-note>{widthsNote}</p>{/if}
    {#each errorNotes as n, k (k)}<p class="pinfo" data-table-error-note>
        {@html typeset(n)}
      </p>{/each}
    {#each boundGroups as g (g.name)}<p class="pinfo" data-bound-note>
        {capital(boundNote(g))}.
      </p>{/each}
  </details>
{/if}

<style>
  .pwarn,
  .pinfo {
    margin: 0;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .pinfo {
    color: var(--muted);
  }
</style>
