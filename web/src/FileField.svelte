<script lang="ts">
  // A field of a sheet file. An empty one is left to set. A text that can't be there stays, and the
  // reason stands under the field until the next entry, while the file keeps what it had.
  import { markInvalid } from './eng';
  import { htmlPlain } from './labels';
  import type { FieldView } from './filerows';

  let {
    view,
    isWrong = false,
    size = 'full',
    hint,
    onType,
  }: {
    view: FieldView;
    /** Whether a message stands at the field. */
    isWrong?: boolean;
    /** The field of a factor is short. */
    size?: 'full' | 'short';
    /** What an empty field that is not left to set means, in grey inside it. */
    hint?: string;
    /** Takes the typed text, or gives the reason why it can't be there. */
    onType: (text: string) => string | undefined;
  } = $props();

  let input = $state<HTMLInputElement>();

  function accept(): void {
    if (!input) return;
    const text = input.value.trim();
    const refused = text === view.text ? undefined : onType(text);
    markInvalid(input, refused ?? null);
    // The field shows what was understood.
    if (refused === undefined) input.value = view.text;
  }

  function giveBack(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !input) return;
    input.value = view.text;
    markInvalid(input, null);
  }

  // A mark describes what was typed, so it goes when the file has something else here.
  $effect(() => {
    void view.text;
    const field = input;
    return () => field && markInvalid(field, null);
  });
</script>

<input
  class="num {size} {view.state}"
  class:left={view.state === 'empty' && !hint}
  class:wrong={isWrong}
  type="text"
  autocomplete="off"
  autocapitalize="off"
  spellcheck="false"
  aria-label={htmlPlain(view.labelHtml)}
  data-field={view.id}
  placeholder={hint}
  title={view.text}
  value={view.text}
  bind:this={input}
  onchange={accept}
  onkeydown={giveBack}
/>

<style>
  input {
    box-sizing: border-box;
    width: 5.25rem;
    height: var(--h-field);
    padding: 0 0.375rem;
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .short {
    width: 2.75rem;
  }
  /* An empty field is open, so its edge is dashed. */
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
