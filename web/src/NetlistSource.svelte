<script lang="ts">
  // Where a netlist comes from: a file, or text that is pasted. The text is only read. It is not stored,
  // and it stays on this computer.
  import type { Snippet } from 'svelte';
  import { disabledWhy } from './disabled';
  import { PASTED } from './netlistcompare.svelte';

  let {
    action,
    start = 'file',
    onTake,
    back,
  }: {
    /** The button for the pasted text. */
    action: string;
    /** What opens at once: the file picker of the browser, or nothing but the cursor in the text. */
    start?: 'file' | 'paste';
    onTake: (name: string, text: string) => void;
    /** What stands beside the button for the pasted text. */
    back?: Snippet;
  } = $props();

  const id = $props.id();
  let input = $state<HTMLInputElement>();
  let pasted = $state('');

  async function takeFile(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (file) onTake(file.name, await file.text());
    if (input) input.value = '';
  }
  /** Opens the file picker. The focus is on the button, for a picker that is closed without a file. */
  function pickAtOnce(node: HTMLButtonElement): void {
    if (start !== 'file') return;
    node.focus();
    node.click();
  }
  function focusAtOnce(node: HTMLTextAreaElement): void {
    if (start === 'paste') node.focus();
  }
</script>

<div class="take">
  <input
    type="file"
    class="hidden"
    bind:this={input}
    tabindex="-1"
    aria-label="SPICE netlist"
    onchange={(e) => takeFile(e.currentTarget.files)}
  />
  <p>
    <button class="btn primary" use:pickAtOnce onclick={() => input?.click()} data-netlist-open
      >Open a file</button
    >
  </p>
  <label for={id}>Or paste a SPICE netlist:</label>
  <textarea {id} rows="8" spellcheck="false" bind:value={pasted} use:focusAtOnce data-netlist-paste
  ></textarea>
  <p class="acts">
    <button
      class="btn"
      use:disabledWhy={pasted.trim() ? null : { reason: 'no text is pasted yet', inline: true }}
      title={pasted.trim() ? undefined : 'no text is pasted yet'}
      onclick={() => onTake(PASTED, pasted)}
      data-netlist-take>{action}</button
    >
    {@render back?.()}
  </p>
</div>

<style>
  .take {
    display: grid;
    gap: var(--s-2);
  }
  .hidden {
    display: none;
  }
  p {
    margin: 0;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: var(--s-1) var(--s-2);
    font: var(--t-value);
    resize: vertical;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
</style>
