// Numeric-entry and margin formatting shared by the panels. Presentation only: parsing and
// formatting live in the core, and these are the idioms every panel wraps them in.

import {
  UNIT_SPACE,
  displayConversion,
  formatAxisTicks,
  formatDisplay,
  formatPlainTicks,
  isPureNumberUnit,
  marginText,
  millivoltText,
  parseDisplay,
  spellUnit,
} from '@gmid/mostab-core';

/** A value as prose reads it: in its display unit where it has one ("23.52 dB", "5 V/µs"), else
 *  engineering notation with SI prefixes, a space and the unit ("750 mV", "3.168 MHz"); a ratio
 *  reads as the number alone. With `trailing`, every significant figure is kept ("0.5170"), for
 *  values read side by side. */
export const valueText = (v: number, unit?: string, display?: string, trailing = false): string =>
  formatDisplay(v, unit, display, true, false, trailing);

/** A range with its unit written once, and with both ends in the prefix of the larger one: "0.7 to 1.1 V". */
export function rangeText(
  min: number,
  max: number,
  { unit, displayUnit }: { readonly unit?: string; readonly displayUnit?: string },
): string {
  const conversion = displayConversion(unit, displayUnit);
  const ends = conversion ? [min, max].map(conversion.to) : [min, max];
  const shown = conversion?.unit ?? unit;
  if (isPureNumberUnit(shown)) return formatPlainTicks(ends, 4).join(' to ');
  // Each end is a number and the prefix, and a zero has no prefix.
  const said = formatAxisTicks(ends, 4).map((end) => (end ?? '').split(UNIT_SPACE));
  const prefix = said.map((end) => end[1]).find(Boolean) ?? '';
  return `${said.map(([number]) => number).join(' to ')}${UNIT_SPACE}${prefix}${spellUnit(shown!)}`;
}

/** How a field shows its value where nothing beside it gives the unit: "500 nm", "17.5" for a gm/ID.
 *  The space is an ordinary one, as in fieldText. */
export const unitText = (v: number, unit?: string, display?: string): string =>
  valueText(v, unit, display).replace(/\u00a0/g, ' ');

/** How a field shows its value when its label carries the unit: the number with its SI prefix
 *  and no unit ("1.8", "30 n", "23.52" in a dB field), so a value never repeats its unit. Where
 *  the prefix alone would not read back as the same value, the unit stays: 1 mm stays "1 mm",
 *  because "1 m" is a metre. commitEng reads either form back. A field never wraps, so its text
 *  keeps an ordinary space where prose joins a number to its unit with a no-break one, and what is
 *  copied out of a field or typed over it is plain text. */
export function fieldText(v: number, unit?: string, display?: string): string {
  const full = unitText(v, unit, display);
  const u = displayConversion(unit, display)?.unit ?? unit;
  if (!u || !full.endsWith(u)) return full;
  const short = full.slice(0, -u.length).trimEnd();
  try {
    if (short !== '' && parseDisplay(short, unit, display) === parseDisplay(full, unit, display))
      return short;
  } catch {
    // the prefix alone does not read back: keep the unit
  }
  return full;
}

/** The unit beside a field. A text such as `2.6 mm` has its unit already. */
export const unitBeside = (text: string, unit: string): string => (text.endsWith(unit) ? '' : unit);

/** The attributes by which a screen reader reads that a field is wrong, and why. */
const WRONG = ['aria-invalid', 'aria-describedby'] as const;
/** The reason shown under each field marked invalid, and what the field had in those attributes before. */
const reasons = new WeakMap<
  HTMLInputElement,
  { readonly note: HTMLElement; readonly before: readonly (string | null)[] }
>();
let reasonSeq = 0;

/**
 * Mark a field invalid with its reason, or clear the mark. The reason stays shown under the field
 * (a note laid over what is below, so nothing moves) until the field is committed again or its
 * value changes elsewhere; it is also the field's validation message, read by a screen reader
 * through aria-describedby.
 */
export function markInvalid(el: HTMLInputElement, reason: string | null): void {
  el.setCustomValidity(reason ?? '');
  const marked = reasons.get(el);
  if (reason === null) {
    if (!marked) return;
    // The page can set or remove its own mark at the field in the meantime, and that one stays.
    const isOurs = WRONG.every((name, i) => el.getAttribute(name) === ['true', marked.note.id][i]);
    WRONG.forEach((name, i) => {
      const was = isOurs ? marked.before[i] : el.getAttribute(name);
      if (was === null || was === marked.note.id) el.removeAttribute(name);
      else el.setAttribute(name, was);
    });
    marked.note.remove();
    reasons.delete(el);
    return;
  }
  const note = marked?.note ?? document.createElement('span');
  if (!marked) {
    note.className = 'field-reason';
    note.id = `field-reason-${++reasonSeq}`;
    note.setAttribute('role', 'alert');
    reasons.set(el, { note, before: WRONG.map((name) => el.getAttribute(name)) });
  }
  el.setAttribute('aria-invalid', 'true');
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
 * the form of the field (`form`), and the value is set. Text that cannot be read marks the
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
  display?: string,
  form: typeof fieldText = fieldText,
): void {
  const raw = el.value.trim();
  if (raw === '' && clearable) {
    markInvalid(el, null);
    set(null);
    return;
  }
  try {
    const v = parseDisplay(raw, unit, display);
    markInvalid(el, null);
    el.value = form(v, unit, display);
    set(v);
  } catch (e) {
    markInvalid(
      el,
      `${(e as Error).message}${current === undefined ? '' : `; still ${valueText(current, unit, display)}`}`,
    );
  }
}

/** The scales on which a difference is a number of its own, because a percentage of them says nothing. */
const OWN_DIFFERENCE: ReadonlySet<string> = new Set(['dB', 'deg']);

/**
 * How far `to` is from `from`, in percent of `from`: `−23 %`. A value in dB or in degrees has the
 * difference in its own unit (`+0.6 dB`), and so has a headroom (`+39 mV`). Both values count as the
 * screen shows them, so a reader who subtracts them finds the same. Empty where there is no such number,
 * for example after a zero.
 */
export function differenceText(
  from: number,
  to: number,
  { unit, displayUnit }: { readonly unit?: string; readonly displayUnit?: string },
  isHeadroom = false,
): string {
  const conversion = displayConversion(unit, displayUnit);
  const own = isHeadroom ? 'V' : (conversion?.unit ?? unit ?? '');
  const [a, b] = [from, to].map((v) => {
    const shown = conversion ? conversion.to(v) : v;
    return own === 'dB' ? Math.round(shown * 100) / 100 : Number(shown.toPrecision(4));
  });
  const apart = b - a;
  if (!Number.isFinite(apart)) return '';
  if (isHeadroom) return apart ? millivoltText(apart, true) : `0${UNIT_SPACE}mV`;
  if (OWN_DIFFERENCE.has(own)) {
    const size = Math.abs(apart);
    const number = size >= 100 ? Math.round(size) : Number(size.toPrecision(2));
    return `${apart > 0 ? '+' : apart < 0 ? '−' : ''}${number}${UNIT_SPACE}${spellUnit(own)}`;
  }
  if (!apart) return `0${UNIT_SPACE}%`;
  return a ? marginText(apart / Math.abs(a)) : '';
}
