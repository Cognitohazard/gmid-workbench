<script lang="ts">
  // A question before something is taken away, in the place of the button that asks for it. The cursor starts
  // on `Cancel`, and `Escape` cancels.
  let {
    text,
    act,
    onAct,
    onCancel,
  }: {
    /** The question, such as `Delete bias loop?`. */
    text: string;
    /** The word on the button that does it. */
    act: string;
    onAct: () => void;
    onCancel: () => void;
  } = $props();

  const focus = (el: HTMLElement): void => el.focus();
  function onkeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    // The panel around the question stays open.
    e.preventDefault();
    onCancel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<span class="ask" role="group" aria-label={text} {onkeydown} data-ask>
  <span>{text}</span>
  <span class="buttons">
    <button type="button" class="btn danger-btn" onclick={onAct}>{act}</button>
    <button type="button" class="btn" use:focus onclick={onCancel}>Cancel</button>
  </span>
</span>

<style>
  .ask {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    font: var(--t-row);
  }
  .buttons {
    display: inline-flex;
    gap: var(--s-2);
  }
</style>
