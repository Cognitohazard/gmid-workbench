// A control that cannot be used keeps its place, its label and its place in the tab order, and
// says why in one line under it. The native `disabled` attribute takes a control out of the tab
// order, so a keyboard user never meets it or its reason; this marks it aria-disabled instead,
// blocks its activation, and links the reason to it with aria-describedby, so a screen reader
// reads the reason with the control.
//
// Usage: <button use:disabledWhy={reason}>…</button>, where `reason` is the reason in words, or
// null or undefined when the control can be used. `{ reason, inline: true }` gives the reason as
// the control's description only, for a control in a dense row where a line under each would
// crowd the row, or whose reason passes in a moment; such a control must say it in its own tooltip
// as well, so a mouse user reads it too. `{ reason, by: id }` points at a reason line already on the page,
// shared by several controls.

export type DisabledReason =
  | string
  | null
  | undefined
  | {
      reason: string | null | undefined;
      /** Give the reason as the description only, with no line under. */
      inline?: boolean;
      /** The id of a reason line already on the page, shared by several controls. */
      by?: string;
    };

let seq = 0;

const EVENTS = ['click', 'mousedown', 'keydown', 'change', 'input'] as const;

/** Stop a click, a key or a change from reaching a control that cannot be used. Registered in the
 *  capture phase on the control itself, so it runs before the page's own handlers. */
function block(e: Event): void {
  const el = e.currentTarget as HTMLElement;
  if (el.getAttribute('aria-disabled') !== 'true') return;
  // Tab still moves on, so the control stays in the tab order. A select also changes on its arrow
  // keys and opens on mousedown; anything else acts only on Enter or Space.
  if (e instanceof KeyboardEvent) {
    if (e.key === 'Tab' || e.key === 'Escape') return;
    if (el.tagName !== 'SELECT' && !(e.key === 'Enter' || e.key === ' ')) return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  // A touch browser opens a select's picker without a mousedown, so a choice can still land in the
  // box: put back the value in force, so the box never shows a choice the page did not take.
  if (el instanceof HTMLSelectElement && el.dataset.held !== undefined) el.value = el.dataset.held;
}

export function disabledWhy(
  el: HTMLElement,
  value: DisabledReason,
): { update: (v: DisabledReason) => void; destroy: () => void } {
  const id = `why-disabled-${++seq}`;
  let note: HTMLElement | null = null;
  /** The aria-describedby this action set, so it removes exactly that and nothing else. */
  let linked: string | null = null;

  const link = (to: string | null): void => {
    if (linked !== null && el.getAttribute('aria-describedby') === linked)
      el.removeAttribute('aria-describedby');
    linked = to;
    if (to !== null) el.setAttribute('aria-describedby', to);
  };
  const dropNote = (): void => {
    note?.remove();
    note = null;
  };

  function apply(v: DisabledReason): void {
    const { reason, inline, by } =
      v !== null && typeof v === 'object' ? v : { reason: v, inline: false, by: undefined };
    if (!reason) {
      el.removeAttribute('aria-disabled');
      el.removeAttribute('aria-description');
      delete el.dataset.held;
      link(null);
      dropNote();
      return;
    }
    el.setAttribute('aria-disabled', 'true');
    if (el instanceof HTMLSelectElement) el.dataset.held = el.value;
    if (inline) {
      dropNote();
      link(null);
      el.setAttribute('aria-description', reason);
      return;
    }
    el.removeAttribute('aria-description');
    if (by) {
      dropNote();
      link(by);
      return;
    }
    if (!note) {
      note = document.createElement('span');
      note.className = 'why-disabled';
      note.id = id;
      el.after(note);
    }
    note.textContent = reason;
    link(id);
  }

  for (const t of EVENTS) el.addEventListener(t, block, { capture: true });
  apply(value);
  return {
    update: apply,
    destroy() {
      for (const t of EVENTS) el.removeEventListener(t, block, { capture: true });
      dropNote();
    },
  };
}
