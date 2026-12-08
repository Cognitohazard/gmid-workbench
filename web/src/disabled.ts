// A control that cannot be used keeps its place, its label and its place in the tab order, and
// says why in one line under it. The native `disabled` attribute takes a control out of the tab
// order, so a keyboard user never meets it or its reason; this marks it aria-disabled instead,
// blocks its activation, and links the reason to it with aria-describedby, so a screen reader
// reads the reason with the control.
//
// Usage: <button use:disabledWhy={reason}>…</button>, where `reason` is the reason in words, or
// null or undefined when the control can be used. `{ reason, inline: true }` gives the reason as
// the control's description only, for a control in a dense row where a line under each would
// crowd the row, or whose reason passes in a moment (nothing calculated yet); such a control says
// it in its own tooltip as well. `{ reason, by: id }` points at a reason line already on the page,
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
}

export function disabledWhy(
  el: HTMLElement,
  value: DisabledReason,
): { update: (v: DisabledReason) => void; destroy: () => void } {
  const id = `why-disabled-${++seq}`;
  let note: HTMLElement | null = null;

  function apply(v: DisabledReason): void {
    const { reason, inline, by } =
      v !== null && typeof v === 'object' ? v : { reason: v, inline: false, by: undefined };
    if (!reason) {
      el.removeAttribute('aria-disabled');
      const d = el.getAttribute('aria-describedby');
      if (d === id || (d !== null && d === by)) el.removeAttribute('aria-describedby');
      el.removeAttribute('aria-description');
      note?.remove();
      note = null;
      return;
    }
    el.setAttribute('aria-disabled', 'true');
    if (inline) {
      note?.remove();
      note = null;
      el.setAttribute('aria-description', reason);
      return;
    }
    el.removeAttribute('aria-description');
    if (by) {
      note?.remove();
      note = null;
      el.setAttribute('aria-describedby', by);
      return;
    }
    if (!note) {
      note = document.createElement('span');
      note.className = 'why-disabled';
      note.id = id;
      el.after(note);
    }
    note.textContent = reason;
    el.setAttribute('aria-describedby', id);
  }

  for (const t of EVENTS) el.addEventListener(t, block, { capture: true });
  apply(value);
  return {
    update: apply,
    destroy() {
      for (const t of EVENTS) el.removeEventListener(t, block, { capture: true });
      note?.remove();
    },
  };
}
