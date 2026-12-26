<script lang="ts">
  // What a panel of a stored bench ran before all panels shared one selection of the conditions, and what it runs
  // now, until the designer dismisses the line.

  import { sameCondition, type ConditionKey } from '@gmid/mostab-core';
  import type { Calculation } from './calculationHost.svelte';
  import type { CornersBefore } from './dashboard';
  import { runSet } from './resultWords.svelte';

  let {
    calculation,
    before,
    onDismiss,
  }: {
    calculation: Calculation;
    /** What this panel ran before. */
    before: CornersBefore;
    onDismiss: () => void;
  } = $props();

  const { condText } = $derived(calculation);
  const { conditions, nominalKey, keys, baseKey } = $derived(calculation);
  /** What this panel ran before the bench held one selection, as the conditions it asked about
   *  and the one it sized at — undefined where that run was nothing, or cannot be told — and what
   *  it runs now. A stored bench whose runs change says so beside the selection (cornersChange). */
  const ranBefore = $derived.by(() => {
    const b = before;
    if (b.ran === 'none-chosen' || b.ran === 'active-unrecorded') return undefined;
    const ks: readonly ConditionKey[] =
      b.ran === 'nominal'
        ? nominalKey
          ? [nominalKey]
          : []
        : b.ran === 'all'
          ? conditions
          : b.ran === 'chosen'
            ? b.keys
            : [b.key];
    const hold = (b.ran === 'chosen' || b.ran === 'active') && b.hold;
    const one = ks.length === 1 ? ks[0] : undefined;
    const sizedThere = one && !(hold && nominalKey && !sameCondition(one, nominalKey));
    return { keys: ks, base: sizedThere ? one : nominalKey };
  });
  const runWords = (ks: readonly ConditionKey[], base: ConditionKey | undefined): string =>
    `${ks.length ? ks.map(condText).join(', ') : 'no condition'}${base ? `, sized at ${condText(base)}` : ''}`;
  const cornersChange = $derived.by((): { before: string; now: string } | undefined => {
    const b = before;
    const nowBase = baseKey ?? nominalKey;
    // Several conditions and nowhere to size the design: nothing is evaluated until one is set.
    const unsized = keys.length > 1 && nowBase === undefined;
    const now = unsized
      ? `nothing: ${keys.map(condText).join(', ')} are asked about, but no condition is set as the base the design is sized at — choose one under "sized at" in the corner selection`
      : runWords(keys, nowBase);
    // Nothing before and nothing now is no change.
    if (b.ran === 'none-chosen')
      return keys.length && !unsized
        ? { before: 'nothing: no condition was chosen, so the panel did not evaluate', now }
        : undefined;
    if (b.ran === 'active-unrecorded')
      return {
        before: "the active table's condition, which the stored bench does not record",
        now,
      };
    const was = ranBefore;
    if (!was) return undefined;
    const same = (a: readonly ConditionKey[], c: readonly ConditionKey[]) =>
      a.length === c.length && a.every((k) => c.some((m) => sameCondition(k, m)));
    const sameBase =
      was.base === undefined || nowBase === undefined
        ? was.base === nowBase
        : sameCondition(was.base, nowBase);
    if (same(runSet(was.keys, was.base), runSet(keys, nowBase)) && sameBase) return undefined;
    return { before: runWords(was.keys, was.base), now };
  });
</script>

{#if cornersChange}
  <!-- A stored bench from before the bench held one corner selection, whose run for this panel
         changed when its panels' choices became the one selection: said, never silent. -->
  <p class="smigrated" data-corner-migrated>
    This bench was stored when each sheet panel chose its own conditions; its panels now share one
    selection. Before, this panel ran <span data-corner-before>{cornersChange.before}</span>; now it
    runs <span data-corner-now>{cornersChange.now}</span>.
    <button data-corner-migrated-dismiss onclick={onDismiss}>dismiss</button>
  </p>
{/if}

<style>
  /* What a stored bench ran before its panels shared one selection, and what it runs now. */
  .smigrated {
    margin: 0;
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    padding: var(--s-1) var(--s-2);
  }
  .smigrated span {
    font-family: var(--mono);
  }
</style>
