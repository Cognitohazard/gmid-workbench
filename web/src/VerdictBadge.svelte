<script lang="ts">
  // The badge of a verdict: its glyph and its word. While the next verdict is calculated, the badge says so and
  // keeps its width, so that nothing beside it moves.
  import { untrack } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { lookOf, wordOf, type ShownTopology, type ShownVerdict } from './verdict';
  import VerdictGlyph from './VerdictGlyph.svelte';

  let {
    verdict,
    word,
    isOld,
    isUpdating,
    ...others
  }: {
    verdict: ShownVerdict | ShownTopology;
    /** What stands in the place of the verdict. */
    word?: string;
    /** Whether the verdict is of the inputs before the last change. */
    isOld: boolean;
    /** Whether the badge says so. */
    isUpdating: boolean;
  } & HTMLAttributes<HTMLElement> = $props();

  let badge = $state<HTMLElement>();
  let width = $state.raw<number>();
  // It is measured before the word changes.
  $effect.pre(() => {
    if (!isOld) width = undefined;
    else if (isUpdating) width = untrack(() => width ?? badge?.getBoundingClientRect().width);
  });
</script>

<span
  {...others}
  class="vbadge {isUpdating ? 'v-old' : lookOf(verdict).cls}"
  style:min-width={isUpdating ? `${width}px` : undefined}
  bind:this={badge}
  data-verdict={isUpdating ? 'updating' : verdict}
  >{#if isUpdating}updating…{:else if word}{word}{:else}<VerdictGlyph {verdict} />
    {wordOf(verdict)}{/if}</span
>
