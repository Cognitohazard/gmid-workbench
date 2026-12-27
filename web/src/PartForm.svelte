<script lang="ts" module>
  /** One thing that the form asks for. */
  export interface PartField {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    /** The values to choose from, each with its words and a title that says more. Without them, it is a text. */
    readonly options?: readonly (readonly [value: string, words: string, title?: string])[];
    /** Whether the text is the name of a node. The nodes of the sheet are offered. */
    readonly isNode?: boolean;
  }
</script>

<script lang="ts">
  // The name and the connections of a part of a sheet file: of a new one, or of one that is there. A
  // change of a part that is there is made at once. A new part waits for its button.
  import { markInvalid } from './eng';

  let {
    label,
    fields,
    nodes,
    onSet,
    onRemove,
    onAdd,
    onClose,
  }: {
    label: string;
    fields: readonly PartField[];
    nodes: readonly string[];
    /** Changes one thing of a part that is there, or gives the reason why it can't be changed so. */
    onSet?: (key: string, text: string) => string | undefined;
    onRemove?: () => void;
    /** Adds the part with these texts, or gives the reason why it can't be added. */
    onAdd?: (texts: Readonly<Record<string, string>>) => string | undefined;
    onClose: () => void;
  } = $props();

  const id = $props.id();
  let form = $state<HTMLFormElement>();
  let refused = $state<string>();

  const texts = (): Record<string, string> =>
    Object.fromEntries(
      [...new FormData(form)].map(([key, text]) => [
        key,
        typeof text === 'string' ? text.trim() : '',
      ]),
    );

  function set(e: Event, { key, value }: PartField): void {
    if (!onSet) return;
    const field = e.currentTarget as HTMLInputElement | HTMLSelectElement;
    const why = field.value.trim() === value ? undefined : onSet(key, field.value.trim());
    refused = undefined;
    if (field instanceof HTMLInputElement) markInvalid(field, why ?? null);
    else if (why) {
      field.value = value;
      refused = why;
    }
  }

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    if (!onAdd) return;
    refused = onAdd(texts());
    if (refused === undefined) onClose();
  }

  // The name is what a designer changes most, so it stands first and has the cursor.
  $effect(() => {
    const first = form?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
  aria-label={label}
  bind:this={form}
  onsubmit={submit}
  onkeydown={(e) => e.key === 'Escape' && onClose()}
>
  {#each fields as field (field.key)}
    <label>
      {field.label}
      {#if field.options}
        <select class="sel" name={field.key} value={field.value} onchange={(e) => set(e, field)}>
          {#each field.options as [value, words, title] (value)}<option {value} {title}
              >{words}</option
            >{/each}
        </select>
      {:else}
        <input
          type="text"
          name={field.key}
          value={field.value}
          list={field.isNode ? `${id}-nodes` : undefined}
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          onchange={(e) => set(e, field)}
        />
      {/if}
    </label>
  {/each}
  <datalist id="{id}-nodes">
    {#each nodes as node (node)}<option value={node}></option>{/each}
  </datalist>
  <span class="actions">
    {#if onAdd}<button type="submit" class="btn">Add</button>{/if}
    {#if onRemove}<button type="button" class="btn quiet" onclick={onRemove}>remove</button>{/if}
    <button type="button" class="btn quiet" onclick={onClose}>{onAdd ? 'cancel' : 'close'}</button>
  </span>
  {#if refused}<p class="refused" role="alert">{refused}</p>{/if}
</form>

<style>
  form {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--s-1) var(--s-2);
    padding: var(--s-2) 0;
  }
  label {
    display: grid;
    font: var(--t-note);
    color: var(--muted);
  }
  input {
    box-sizing: border-box;
    field-sizing: content;
    min-width: 5.25rem;
    max-width: 100%;
    height: var(--h-field);
    padding: 0 0.375rem;
    font: var(--t-value);
  }
  .actions {
    display: inline-flex;
    gap: var(--s-1);
  }
  .refused {
    flex-basis: 100%;
    margin: 0;
    font: var(--t-row);
    color: var(--fail);
  }
</style>
