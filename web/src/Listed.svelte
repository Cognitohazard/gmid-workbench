<script lang="ts">
  // Opens the list of a name or a number inside it. What has a list carries its key in `data-list-of`. A
  // press on it opens the list, and so does the Enter key. A second press closes it, and so do a press
  // elsewhere and Escape (SumList.svelte).
  //
  // With `isOnPointing`, the focus opens the list too, and so does the pointer after a moment on the name.
  // The list then closes when they leave, unless a press keeps it open.
  import type { Snippet } from 'svelte';
  import type { ListOf } from './filevalues';
  import SumList from './SumList.svelte';

  let {
    listOf,
    labelOf,
    isOnPointing = false,
    onOpen,
    children,
  }: {
    listOf: ListOf;
    /** What the list is, for a screen reader. */
    labelOf: (key: string) => string;
    isOnPointing?: boolean;
    /** Hears the key of the list that is open, for a list that is calculated when it opens. */
    onOpen?: (key: string | undefined) => void;
    children: Snippet;
  } = $props();

  /** The list that is open, with what opened it. */
  let open = $state.raw<{ key: string; at: HTMLElement; by: 'pointer' | 'focus' | 'click' }>();
  const list = $derived(open && listOf(open.key));
  /** What the pointer does next: opens a list, or closes the one that is open. */
  let next: ReturnType<typeof setTimeout> | undefined;
  /** How long the pointer rests on a name before its list opens, so the list stays closed while the
   *  pointer only crosses the name. The pointer has the same time from the name to its list [ms]. */
  const PAUSE = 150;

  const openerAt = ({ target }: Event): HTMLElement | undefined =>
    (target as Element).closest<HTMLElement>('[data-list-of]') ?? undefined;
  function show(at: HTMLElement, by: NonNullable<typeof open>['by']): void {
    clearTimeout(next);
    open = { key: at.dataset.listOf!, at, by };
  }
  function leave(): void {
    clearTimeout(next);
    if (open?.by === 'pointer') next = setTimeout(() => (open = undefined), PAUSE);
  }
  function onPointerOver(e: PointerEvent): void {
    const at = openerAt(e);
    if (!isOnPointing || e.pointerType !== 'mouse' || !at) return;
    clearTimeout(next);
    if (open?.at !== at) next = setTimeout(() => show(at, 'pointer'), PAUSE);
  }
  function onClick(e: MouseEvent): void {
    const at = openerAt(e);
    if (!at) return;
    // The press is for the list, and not for what stands around the name.
    e.stopPropagation();
    // The first click on a name under the pointer keeps the list that the pointer opened.
    if (open?.at === at && open.by !== 'pointer') open = undefined;
    else show(at, 'click');
  }
  function onFocusIn(e: FocusEvent): void {
    const at = openerAt(e);
    if (isOnPointing && at?.matches(':focus-visible')) show(at, 'focus');
  }
  /** The list closes when the focus goes to another field. A press on the list takes the focus from the
   *  name and gives it to nothing. */
  function onFocusOut({ relatedTarget }: FocusEvent): void {
    if (isOnPointing && relatedTarget) open = undefined;
  }

  // The name can go with its equation, and a number can lose its list with the next result.
  $effect(() => {
    if (open && (!list || !open.at.isConnected)) open = undefined;
  });
  $effect(() => {
    const at = open?.at;
    at?.setAttribute('aria-expanded', 'true');
    return () => at?.setAttribute('aria-expanded', 'false');
  });
  $effect(() => onOpen?.(open?.key));
  $effect(() => () => clearTimeout(next));
</script>

<!-- The names inside are the controls. No space follows them, because the text around them goes on. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<span
  onpointerover={onPointerOver}
  onpointerout={leave}
  onclick={onClick}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}>{@render children()}</span
>{#if open && list}
  <SumList
    {list}
    anchor={open.at}
    label={labelOf(open.key)}
    onClose={() => (open = undefined)}
    onEnter={() => clearTimeout(next)}
    onLeave={leave}
  />
{/if}

<style>
  /* What it holds stands in the line as if it were not there. */
  span {
    display: contents;
  }
</style>
