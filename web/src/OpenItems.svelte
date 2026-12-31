<script lang="ts">
  // The part of the line under the title that names what stops the numbers: what is left to set or to
  // correct, a choice that is open, a value that no search found, a part that is not supported, or a range
  // that lacks an end. Each name leads to its field or its row.
  import { type Item } from './filefields';
  import { countText } from './filerows';
  import OpenNames from './OpenNames.svelte';

  let {
    items,
    kind,
    count = items.length,
    onGo,
  }: {
    items: readonly Item[];
    kind:
      | 'left to set'
      | 'to correct'
      | 'choice open'
      | 'not found'
      | 'not supported'
      | 'without an end';
    /** How many there are, where that is another number than that of the names. */
    count?: number;
    /** Brings the field or the row of an item into view. */
    onGo: (to: string) => void;
  } = $props();

  const lead = $derived.by((): string => {
    if (kind === 'not found') return 'no value found for';
    if (kind === 'not supported') return `${kind}:`;
    if (kind === 'without an end') return `${count} ${count > 1 ? 'ranges' : 'range'} ${kind}:`;
    return `${countText({ items, kind, count })}:`;
  });
</script>

<span
  data-to-correct={kind === 'to correct' ? '' : undefined}
  data-left-to-set={kind === 'left to set' ? '' : undefined}
  data-choice-open={kind === 'choice open' ? '' : undefined}
  data-not-found={kind === 'not found' ? '' : undefined}
  data-not-supported={kind === 'not supported' ? '' : undefined}
  data-without-end={kind === 'without an end' ? '' : undefined}
  >{` · ${lead} `}<OpenNames {items} {onGo} /></span
>

<style>
  [data-without-end] {
    color: var(--accent);
  }
</style>
