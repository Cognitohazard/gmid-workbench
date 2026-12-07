// One place for the "persist a small JSON blob in localStorage, tolerate corrupt/blocked
// storage" pattern shared by the dashboard layout and the appearance settings. Keeping the
// try/catch + parse/sanitize/fallback idiom in a single spot stops the two callers from
// drifting (e.g. file:// with storage blocked, quota errors — all swallowed the same way).

/** Read + sanitize a stored value, or the fallback. `parse` coerces the untrusted parsed JSON
 *  and may return null to reject it; corrupt/unavailable storage also yields the fallback.
 *  `fallback` is a thunk so it isn't computed when a valid stored value is present. `maxLen`
 *  bounds the RAW text and treats an oversized blob as corrupt — the one guard that runs
 *  before JSON.parse, so a poisoned key cannot hang every subsequent load. */
export function loadJSON<T>(
  key: string,
  parse: (raw: unknown) => T | null,
  fallback: () => T,
  maxLen?: number,
): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null && (maxLen === undefined || raw.length <= maxLen)) {
      const v = parse(JSON.parse(raw));
      if (v != null) return v;
    }
  } catch {
    // unavailable (e.g. file:// with storage blocked) or corrupt → fallback
  }
  return fallback();
}

/** What is stored under `key`, parsed: `{ value }`, `{ corrupt: true }` for text that is not
 *  JSON (or is longer than `maxLen`), or undefined when nothing is stored or storage is
 *  unavailable. For a caller that must tell "nothing stored" from "stored but unreadable", which
 *  loadJSON folds into one fallback. */
export function readJSON(
  key: string,
  maxLen?: number,
): { value: unknown } | { corrupt: true } | undefined {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return undefined;
  }
  if (raw == null) return undefined;
  if (maxLen !== undefined && raw.length > maxLen) return { corrupt: true };
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { corrupt: true };
  }
}

/** Persist a value as JSON (best-effort; quota / unavailable storage is non-fatal). */
export function saveJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota / unavailable — ignore
  }
}

/** Delete a stored key (best-effort, like saveJSON). */
export function removeJSON(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // unavailable — ignore
  }
}

/** What each localStorage key holds, in words, for the list of stored data in Settings. Filled
 *  where each key is defined (storedKey), so a renamed key keeps its description. */
export const KEY_LABELS: Record<string, string> = {};

/** A localStorage key, recorded with what it holds. */
export function storedKey(key: string, label: string): string {
  KEY_LABELS[key] = label;
  return key;
}

/** The sizer's persisted problem (bound pair, band, chosen L) — defined here so the
 *  bench-wide "clear all" can wipe it without importing the component. */
export const SIZER_KEY = storedKey('gmid.sizer', 'the sizer’s last problem');

/** Every key under which this app keeps something in localStorage. */
export const APP_KEY_PREFIX = 'gmid.';

/** What this app keeps in localStorage: each key with the length of its stored text (UTF-16 code
 *  units, counted as two bytes each, the way browsers measure the quota). Empty when storage is
 *  unavailable. */
export function storedKeys(): { key: string; bytes: number }[] {
  const out: { key: string; bytes: number }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(APP_KEY_PREFIX)) continue;
      out.push({ key, bytes: 2 * (key.length + (localStorage.getItem(key)?.length ?? 0)) });
    }
  } catch {
    // unavailable: nothing can be listed, and nothing is stored
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** Remove every key this app keeps in localStorage, except those in `keep`. */
export function removeAppKeys(keep: readonly string[] = []): void {
  for (const { key } of storedKeys()) if (!keep.includes(key)) removeJSON(key);
}
