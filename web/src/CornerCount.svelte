<script lang="ts">
  // How many corners of a design comply. Corners are counted only where there is more than one: several
  // conditions, or a declared operating range. While something is open in the sheet, there is no design to count
  // them for.
  import { VERDICT_WORDS } from '@gmid/mostab-core';
  import type { Calculation } from './calculationHost.svelte';
  import { CONTROL_HELP } from './help';
  import type { ResultWords } from './resultWords.svelte';
  import { passes } from './verdict';

  let { calculation, words }: { calculation: Calculation; words: ResultWords } = $props();

  const { agg, runs, waiting, openItems, isUnanswered } = $derived(calculation);
  const { pointName, pointText } = $derived(words);

  /** How many corners comply, and how many have no answer. The rest fail. */
  const text = $derived.by(() => {
    const c = agg.checkedPoints;
    const rest = (['borderline', 'undetermined', 'not-calculated'] as const).flatMap((word) =>
      c[word] ? [`${c[word]} ${VERDICT_WORDS[word]}`] : [],
    );
    // Where no corner was decided, the count says so rather than read as none complying.
    const head =
      c.undetermined + c['not-calculated'] < c.total
        ? `complies at ${c.compliant} of ${c.total} corners`
        : `0 of ${c.total} corners decided`;
    return [head, ...rest].join(' · ');
  });
  /** What compliance is, then every point that does not comply, has no answer or was not run, each named
   *  where it is. */
  const title = $derived(
    [
      CONTROL_HELP.compliance,
      ...runs.flatMap((r) =>
        r.points
          .filter((pt) => !passes(pt))
          .map((pt) => `${pointName(r.key, pt.rangeEnd)}: ${pointText(r, pt)}`),
      ),
    ].join('\n\n'),
  );
</script>

{#if agg.checkedPoints.total > 1 && !waiting && !openItems && !isUnanswered}
  <!-- In a neutral outline: the rows of the corners carry which of them fail. -->
  <span class="compb" {title} data-compliance>{text}</span>
{/if}

<style>
  /* The count can be longer than a narrow panel is wide, so it wraps. */
  .compb {
    font: var(--t-head);
    font-size: var(--head);
    display: inline-flex;
    align-items: center;
    width: fit-content;
    min-height: var(--h-chip);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid var(--rule);
    font-weight: 500;
    text-align: left;
    color: var(--muted);
  }
</style>
