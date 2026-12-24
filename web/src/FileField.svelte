<script lang="ts">
  // A field of a sheet file: a typed text, nothing, or `find`, which leaves the value to the tool. Then
  // it shows the number that the tool finds, and a typed number takes its place. A
  // click in an empty one that is left to set opens a list of what else can set it. A text that can't be
  // there stays, and the reason stands under the field until the next entry, while the file keeps what it
  // had.
  import { tick } from 'svelte';
  import { markInvalid } from './eng';
  import { htmlPlain } from './labels';
  import type { FieldOffer, FieldOffers, FieldView } from './filerows';
  import type { FoundValue } from './filevalues';
  import OfferList from './OfferList.svelte';

  let {
    view,
    found,
    isWrong = false,
    size = 'full',
    hint,
    onType,
    offersNow,
    onPick,
    onTakeBack,
    onNext,
  }: {
    view: FieldView;
    /** The number that the tool finds, or why there is none yet. Absent for a value that is not to find. */
    found?: FoundValue;
    /** Whether a message stands at the field. */
    isWrong?: boolean;
    /** The field of a factor is short. */
    size?: 'full' | 'short';
    /** What an empty field that is not left to set means, in grey inside it. */
    hint?: string;
    /** Takes the typed text, or gives the reason why it can't be there. */
    onType: (text: string) => string | undefined;
    /** Works out what can be done about the empty field. */
    offersNow?: () => FieldOffers | undefined;
    /** Does what a picked entry of the list says. */
    onPick?: (offer: FieldOffer) => void;
    /** Takes back the entry of a list that led to this field, or gives false where there is none. */
    onTakeBack?: () => boolean;
    /** Goes on after Enter in a field that was left to set. */
    onNext?: () => void;
  } = $props();

  const id = $props.id();
  const text = $derived(found?.text ?? view.text);
  let input = $state<HTMLInputElement>();
  let list = $state.raw<FieldOffers>();
  let chosen = $state(0);

  function openList(): void {
    if (list || input?.value !== '') return;
    list = offersNow?.();
    chosen = 0;
  }
  const closeList = (): void => void (list = undefined);

  function pick(i: number): void {
    const offer = list!.offers[i];
    closeList();
    onPick?.(offer);
  }

  /** Takes over what is typed, and tells whether the field holds something then. */
  function accept(): boolean {
    if (!input) return false;
    const typed = input.value.trim();
    const refused = typed === text ? undefined : onType(typed);
    markInvalid(input, refused ?? null);
    // The field shows what was understood. A text that leaves the value to an equation can take the field
    // away.
    if (refused === undefined) void tick().then(() => input && (input.value = text));
    return refused === undefined && typed !== '';
  }

  function onKey(e: KeyboardEvent): void {
    if (!input) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const count = list?.offers.length;
    if (count && step) chosen = (chosen + step + count) % count;
    else if (count && e.key === 'Enter') pick(chosen);
    else if (list && e.key === 'Escape') closeList();
    else if (e.key === 'Enter' && view.isLeft) {
      if (accept()) onNext?.();
    } else if (e.key === 'ArrowDown') return openList();
    else if (e.key !== 'Escape') return;
    else if (input.value === '' && onTakeBack?.()) closeList();
    else {
      input.value = text;
      markInvalid(input, null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // A mark describes what was typed, so it goes when the file has something else here.
  $effect(() => {
    void text;
    const field = input;
    return () => field && markInvalid(field, null);
  });
</script>

<span class="box" class:open={list}
  ><input
    class="num {size} {view.state}"
    class:left={view.isLeft}
    class:wrong={isWrong}
    type="text"
    role={list ? 'combobox' : undefined}
    aria-expanded={list ? true : undefined}
    aria-controls={list ? `${id}-list` : undefined}
    aria-activedescendant={list ? `${id}-list-${chosen}` : undefined}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    aria-label={htmlPlain(view.labelHtml)}
    data-field={view.id}
    placeholder={hint}
    title={found?.title ?? text}
    value={text}
    bind:this={input}
    onchange={() => void accept()}
    oninput={closeList}
    onclick={openList}
    onblur={closeList}
    onkeydown={onKey}
  />{#if list}<OfferList
      id="{id}-list"
      label="what sets {htmlPlain(view.labelHtml)}"
      headingHtml={list.headingHtml}
      offers={list.offers.map((offer, i) => ({
        ...offer,
        key: String(i),
        isApart: i > 0 && !offer.instead && !offer.source,
      }))}
      {chosen}
      onPick={(key) => pick(Number(key))}
    />{/if}</span
>

<style>
  /* Only the list stands relative to the field. The reason for a refused text can be wider. */
  .open {
    position: relative;
  }
  input {
    box-sizing: border-box;
    width: var(--field-width, 5.25rem);
    height: var(--h-field);
    padding: 0 0.375rem;
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .short {
    width: 2.75rem;
  }
  /* The tool gives this value, so the field reads as a result. */
  .find {
    color: var(--muted);
    background: var(--sunk);
    border-color: transparent;
  }
  /* A field that is left to set is open, so its edge is dashed. */
  .left {
    border: 1px dashed var(--accent);
    background: var(--accent-tint);
  }
  .wrong {
    border-color: var(--fail);
    background: var(--fail-tint);
  }
  ::placeholder {
    color: var(--faint);
  }
</style>
