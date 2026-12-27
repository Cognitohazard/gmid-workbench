<script lang="ts" module>
  /** What a limit of a range takes from the panel. */
  export interface LimitOpeners {
    /** A requirement that ends a range, in words. `next` is the length beyond that end, where the choice
     *  is a length. */
    readonly limitOf: (l: Limit, next?: number) => LimitWords;
    /** What opens a typed end of the range of a choice, where it has one. */
    readonly endOf?: (name: string, end: 'min' | 'max') => (() => void) | undefined;
  }
</script>

<script lang="ts">
  // What ends the feasible range of a choice on one side: the requirement that fails beyond it, or the
  // end of the range that the designer typed. Any other end has no words here, and the bar says it.
  import type { Limit } from '@gmid/mostab-core';
  import type { ChoiceHost } from './choiceHost.svelte';
  import { END_WORDS, limitsOf } from './choicerange';
  import LimitName, { type LimitWords } from './LimitName.svelte';

  let {
    choices,
    name,
    side,
    limitOf,
    endOf,
  }: { choices: ChoiceHost; name: string; side: 'low' | 'high' } & LimitOpeners = $props();

  const range = $derived(choices.range(name));
  const k = $derived(side === 'low' ? 0 : 1);
  const limit = $derived(limitsOf(range)[side]);
  const next = $derived(range?.searched?.lengths && range.ends?.[k].fails);
  const isTyped = $derived(range?.ends && choices.searched?.get(name)?.ends[k] === 'range');
  const open = $derived(isTyped ? endOf?.(name, k ? 'max' : 'min') : undefined);
</script>

{#if limit}<LimitName words={limitOf(limit, next)} {side} />{:else if open}<LimitName
    words={{ name: END_WORDS.range, title: 'Change this end of the range', open }}
    {side}
  />{/if}
