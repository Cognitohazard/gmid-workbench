<script lang="ts">
  // The list of the sheets, at the left of the title: the sheets of the library, and the ones that are open.
  import { EMPTY_SHEET } from './dashboard';
  import { CONTROL_HELP } from './help';
  import { escapeHtml } from './labels';
  import type { LoadedSheet } from './opensheet';
  import QuantityPicker from './QuantityPicker.svelte';
  import { sheetMenu } from './sheetlib.svelte';

  let {
    titles,
    active,
    onOpen,
    onNew,
  }: {
    /** The titles of the open sheets, and which one of them this is. */
    titles: readonly string[];
    active: number;
    /** Shows another open sheet. */
    onOpen: (i: number) => void;
    /** Opens a sheet of the library, or an empty one. */
    onNew: (sheet: LoadedSheet) => void;
  } = $props();

  const EMPTY = 'empty';
  const OPEN = 'open:';
  const menu = $derived(sheetMenu());

  const options = $derived([
    { value: EMPTY, label: 'Empty sheet', nameHtml: 'Empty sheet' },
    ...menu.flatMap(({ label: group, sheets }, gi) =>
      sheets.map(({ title, open }, si) => ({
        value: `${gi}:${si}`,
        label: title,
        nameHtml: escapeHtml(title),
        ...(open ? {} : { unavailableHtml: 'can’t be read' }),
        ...(si ? {} : { group }),
      })),
    ),
    ...titles.map((title, i) => ({
      value: `${OPEN}${i}`,
      label: title,
      nameHtml: escapeHtml(title),
      ...(i ? {} : { group: 'Open sheets' }),
    })),
  ]);
  function pick(value: string): void {
    if (value.startsWith(OPEN)) {
      onOpen(Number(value.slice(OPEN.length)));
      return;
    }
    const [gi, si] = value.split(':').map(Number);
    const sheet = value === EMPTY ? { pair: EMPTY_SHEET } : menu[gi]?.sheets[si]?.open?.();
    if (sheet) onNew(sheet);
  }
</script>

<span class="sheets" data-sheet-picker>
  <QuantityPicker
    value={`${OPEN}${active}`}
    {options}
    title={CONTROL_HELP.sheet}
    heading="Sheets"
    isInHead
    hasCustom={false}
    onPick={pick}
  />
  <span class="count" data-sheets-open>{titles.length} open</span>
</span>

<style>
  .sheets {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    max-width: 100%;
    font: var(--t-row);
  }
  .count {
    color: var(--muted);
    white-space: nowrap;
  }
</style>
