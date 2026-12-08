// Numeric-entry and margin formatting shared by the panels. Presentation only: parsing and
// formatting live in the core, and these are the idioms every panel wraps them in.

import { formatQuantity, parseSI, MARGIN_PCT_CAP } from '@gmid/mostab-core';

/** How a field shows its value: engineering notation with SI prefixes, a space and the unit
 *  ("750 mV", "3.168 MHz"), editable or read-only alike; a ratio reads as the number alone.
 *  parseSI reads it back. */
export const fieldText = (v: number, unit?: string): string =>
  unit !== undefined && RATIO_UNITS.has(unit) ? formatQuantity(v) : formatQuantity(v, unit);
/** A value as a field beside a label carrying its unit shows it: engineering notation with its
 *  prefix only, as "1.42 G". The unit stays where the prefix alone would read back as another
 *  value: 1 mm stays "1 mm", because "1 m" is a metre. */
export const fieldValue = (v: number, unit?: string): string => {
  const full = fieldText(v, unit);
  if (!unit || !full.endsWith(unit)) return full;
  const short = full.slice(0, -unit.length).trimEnd();
  try {
    if (parseSI(short, unit) === parseSI(full, unit)) return short;
  } catch {
    // not read back: keep the unit
  }
  return full;
};
/** Units a ratio is read in: its value reads as the number alone, the unit beside the field. */
const RATIO_UNITS: ReadonlySet<string> = new Set(['1', '1/V', 'V/V']);

/** The reason shown under each field marked invalid. */
const reasons = new WeakMap<HTMLInputElement, HTMLElement>();
let reasonSeq = 0;

/**
 * Mark a field invalid with its reason, or clear the mark. The reason stays shown under the field
 * (a note laid over what is below, so nothing moves) until the field is committed again or its
 * value changes elsewhere; it is also the field's validation message, read by a screen reader
 * through aria-describedby.
 */
export function markInvalid(el: HTMLInputElement, reason: string | null): void {
  el.setCustomValidity(reason ?? '');
  let note = reasons.get(el);
  if (reason === null) {
    el.removeAttribute('aria-invalid');
    el.removeAttribute('aria-describedby');
    note?.remove();
    reasons.delete(el);
    return;
  }
  el.setAttribute('aria-invalid', 'true');
  if (!note) {
    note = document.createElement('span');
    note.className = 'field-reason';
    note.id = `field-reason-${++reasonSeq}`;
    note.setAttribute('role', 'alert');
    reasons.set(el, note);
  }
  note.textContent = reason;
  // Placed in the field's offset parent, just under the field.
  const host = el.offsetParent instanceof HTMLElement ? el.offsetParent : el.parentElement;
  if (host) {
    host.appendChild(note);
    note.style.left = `${el.offsetLeft}px`;
    note.style.top = `${el.offsetTop + el.offsetHeight + 2}px`;
  }
  el.setAttribute('aria-describedby', note.id);
}

/**
 * Svelte action for a committed value field, given the value in force: when that value changes
 * (a commit, a slider, a reset), a mark left by a refused entry no longer describes the field,
 * so it is cleared; and it goes with the field.
 */
export function fieldMark(
  el: HTMLInputElement,
  _value: unknown,
): { update: () => void; destroy: () => void } {
  return {
    update: () => markInvalid(el, null),
    destroy: () => markInvalid(el, null),
  };
}

/**
 * Commit a field on change. The text is read with SI prefixes ("8 M" is mega, "8 m" milli,
 * "1meg" mega) and may end in the field's `unit`; the field then shows what was understood, in
 * the same form as the read-only values, and the value is set. Text that cannot be read marks the
 * field invalid with the reason and sets nothing, so the value in force stays. Empty is allowed
 * only when `clearable`, clearing via null — which is how a field says "no value" rather than
 * "zero".
 */
export function commitEng(
  el: HTMLInputElement,
  current: number | undefined,
  set: (v: number | null) => void,
  clearable = false,
  unit?: string,
): void {
  const raw = el.value.trim();
  if (raw === '' && clearable) {
    markInvalid(el, null);
    set(null);
    return;
  }
  try {
    const v = parseSI(raw, unit);
    markInvalid(el, null);
    el.value = fieldText(v, unit);
    set(v);
  } catch (e) {
    markInvalid(
      el,
      `${(e as Error).message}${current === undefined ? '' : `; still ${fieldText(current, unit)}`}`,
    );
  }
}

/** A check's relative margin as a signed percentage. Past MARGIN_PCT_CAP the ratio carries no
 *  information (a check whose right-hand side is ~0 gets its margin from the clamp), so it reads
 *  as "no percentage" rather than as a very large number. A margin under half a percent takes the
 *  digits its first significant figure needs, so its sign and size read true (-0.2%, never -0%). */
export const pct = (v: number): string => {
  if (!Number.isFinite(v) || Math.abs(v) >= MARGIN_PCT_CAP) return '—';
  const p = v * 100;
  const sign = v >= 0 ? '+' : '';
  if (p === 0 || Math.abs(p) >= 0.5) return `${sign}${p.toFixed(0)}%`;
  // Below a ten-thousandth of a percent the size is past what the margin can claim; the sign is not.
  if (Math.abs(p) < 1e-4) return `${v < 0 ? '-' : '+'}<0.0001%`;
  return `${sign}${p.toFixed(-Math.floor(Math.log10(Math.abs(p))))}%`;
};
