// The content of a loaded table or of a sheet as one short string: what a stored value that rests on it
// is compared by, and what the app's table identity is built from.
//
// Pure; zero DOM.

import type { AnyTable, TableHeader } from './types';
import { conditionOf } from './condition';
import { factsOf, valuesHash } from './lookup';
import { DESCRIPTIVE_KEYS, isObject } from './sheet/types';

/**
 * A 64-bit FNV-1a hash of a text, as 16 hexadecimal digits. It is written into files, so the same text
 * must always give the same hash. The hash is kept as two halves of 32 bits, because the product of 64
 * bits has no exact number.
 */
export function textHash(text: string): string {
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let i = 0; i < text.length; i++) {
    low = (low ^ text.charCodeAt(i)) >>> 0;
    // The prime is 2^40 + 0x1b3.
    const product = low * 0x1b3;
    high = (high * 0x1b3 + Math.floor(product / 2 ** 32) + (low << 8)) >>> 0;
    low = product >>> 0;
  }
  return [high, low].map((half) => half.toString(16).padStart(8, '0')).join('');
}

/** `o` without its words, which move no number. A block's parameter or a node can have the name of
 *  such a key, so only the objects that hold words are read this way. */
export const withoutWords = (o: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !DESCRIPTIVE_KEYS.has(k)));

/** `v` as text that is the same for the same content, with the keys of every object in one order. */
export function contentText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(contentText).join(',')}]`;
  if (typeof v === 'number') return String(v);
  if (!isObject(v)) return JSON.stringify(v) ?? 'null';
  return `{${Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${contentText(v[k])}`)
    .join(',')}}`;
}

const MEMO = new WeakMap<AnyTable, string>();

/**
 * A hash of a table's identity, its metadata, and every value (GridFacts.valuesHash): sampling would let two
 * tables that differ only in the interior share one. Two imports of one file give one hash. A table is never
 * modified once imported, so its hash is made once.
 */
export function tableContentHash(t: AnyTable): string {
  const hit = MEMO.get(t);
  if (hit !== undefined) return hit;
  // ALL metadata participates: two tables with identical grids but different scalar
  // metadata (W, AVT, ABETA, fco, polarity, …) size and budget differently.
  // Except the record of which identity fields were filled in: two copies of one file, one that
  // declares the corner `tt` (or the device name) it is read as and one that leaves it to the
  // default, hold the same table. A declared temperature is different: it is metadata of its own
  // (`meta.temp`), so a copy that declares `# temp: 27` has another hash.
  // What the gate capacitance columns hold follows from the columns.
  const { filled: _filled, gateCapacitance: _gate, ...meta } = t.meta;
  const values = t.facts ? t.facts.valuesHash : valuesHash(t.grid);
  const out = textHash(contentText([t.id.device, conditionOf(t.id), meta, values]));
  MEMO.set(t, out);
  return out;
}

/** What `t` says of itself, without its values. */
export function headerOf(t: AnyTable): TableHeader {
  if (t.facts) return t;
  const { axes, shape, quantities } = t.grid;
  return {
    ...t,
    grid: { axes, shape, quantities: new Set(quantities.keys()) },
    facts: factsOf(t),
  };
}
