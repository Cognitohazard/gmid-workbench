// Numeric-entry and margin formatting shared by the panels. Presentation only: parsing and
// formatting live in the core, and these are the idioms every panel wraps them in.

import { formatQuantity, parseSI, MARGIN_PCT_CAP } from '@gmid/mostab-core';

/** How a field shows its value: engineering notation with SI prefixes, a space and the unit
 *  ("750 mV", "3.168 MHz"), editable or read-only alike; a ratio reads as the number alone.
 *  parseSI reads it back. */
export const fieldText = (v: number, unit?: string): string =>
  unit !== undefined && RATIO_UNITS.has(unit) ? formatQuantity(v) : formatQuantity(v, unit);
/** Units a ratio is read in: its value reads as the number alone, the unit beside the field. */
const RATIO_UNITS: ReadonlySet<string> = new Set(['1', '1/V', 'V/V']);

/** Mark a field invalid with its reason, or clear the mark. The reason is the field's validation
 *  message, so the browser shows it beside the field and a screen reader reads it. */
export function markInvalid(el: HTMLInputElement, reason: string | null): void {
  el.setCustomValidity(reason ?? '');
  if (reason === null) {
    el.removeAttribute('aria-invalid');
    el.removeAttribute('title');
    return;
  }
  el.setAttribute('aria-invalid', 'true');
  el.title = reason;
  el.reportValidity();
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
 *  as "no percentage" rather than as a very large number. */
export const pct = (v: number): string =>
  Number.isFinite(v) && Math.abs(v) < MARGIN_PCT_CAP
    ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%`
    : '—';
