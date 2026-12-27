<script lang="ts">
  // The finger width of one transistor of a sheet. It shows the one that the transistor follows, and a click makes
  // it a field. A field that is emptied goes, because the transistor then follows that one again.
  import { sheetFile } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import FileField from './FileField.svelte';
  import type { FileHost } from './fileHost.svelte';
  import { idOf } from './filefields';
  import type { TransistorRow } from './filerows';
  import type { FingerView } from './fingerrows';

  let {
    host,
    row,
    finger,
    messageId,
  }: {
    host: FileHost;
    row: TransistorRow;
    finger: FingerView;
    /** The id on the page of the message at the field. */
    messageId?: string;
  } = $props();

  const path = $derived([...row.path, sheetFile.FINGER]);
  const { field, follows } = $derived(finger);
  let root = $state<HTMLElement>();

  /** Leaves the cursor at this place where the element that had it is gone. */
  async function keepCursor(): Promise<void> {
    await tick();
    if (document.activeElement === document.body)
      root?.querySelector<HTMLElement>('input, button')?.focus();
  }
  function open(): void {
    host.open(path);
    void keepCursor();
  }
  function type(text: string): string | undefined {
    const refused = host.type(path, text);
    void keepCursor();
    return refused;
  }
  /** Closes the field where the transistor has no finger width of its own. */
  function close(): boolean {
    host.close(path);
    void keepCursor();
    return true;
  }
</script>

<span bind:this={root}
  >{#if field}<FileField
      view={field}
      hint={follows}
      isWrong={host.rows.messages.has(field.id)}
      {messageId}
      onType={type}
      offersNow={() => host.rows.offersAt(field)}
      onPick={({ typed }) => void type(typed!)}
      onTakeBack={close}
    />{:else if follows !== undefined}<button
      type="button"
      title="Give {row.name} a finger width of its own"
      aria-label="finger width of {row.name}, {follows}"
      data-opens={idOf(path)}
      onclick={open}>{follows}</button
    >{/if}</span
>

<style>
  button {
    padding: 0;
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    color: var(--muted);
    background: none;
    border: 0;
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
    cursor: pointer;
  }
  button:hover {
    color: var(--accent);
  }
</style>
