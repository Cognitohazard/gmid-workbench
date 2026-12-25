// The content of a loaded table or of a sheet as one short string: what a stored value that rests on it
// is compared by, and what the app's table identity is built from.
//
// Pure; zero DOM.

import type { AnyTable, DeviceTable, TableHeader } from './types';
import { conditionOf } from './condition';
import { columnOf, storedReads } from './read';
import { DESCRIPTIVE_KEYS, isObject } from './sheet/types';

/** A 32-bit FNV-1a hash, fed text and columns in order. */
export class ContentHash {
  #h = 0x811c9dc5;

  #step(x: number): void {
    this.#h = Math.imul(this.#h ^ x, 0x01000193);
  }

  text(s: string): this {
    for (let i = 0; i < s.length; i++) this.#step(s.charCodeAt(i));
    return this;
  }

  column(a: Float64Array): this {
    // byteLength is a multiple of 8, so a u32 view covers every byte; one step per
    // 32-bit word instead of per byte keeps the megabyte-scale hash cheap at boot.
    const w = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >>> 2);
    for (let i = 0; i < w.length; i++) this.#step(w[i]);
    return this;
  }

  toString(): string {
    return (this.#h >>> 0).toString(36);
  }
}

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
  if (!isObject(v)) return JSON.stringify(v) ?? 'null';
  return `{${Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${contentText(v[k])}`)
    .join(',')}}`;
}

/** A table's identity as its hash reads it. A condition with a text corner and a numeric
 *  temperature spells them exactly as hashes did before conditions were records, so a stored table
 *  keeps its hash; any other dimension is appended, in name order, only when present. A condition
 *  without both spells all its entries, in name order, as JSON. */
function identityOf(t: AnyTable): string {
  const device = t.id.device;
  const byName = Object.entries(conditionOf(t.id)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const { corner, temp } = conditionOf(t.id);
  if (typeof corner !== 'string' || typeof temp !== 'number')
    return `${device}|${JSON.stringify(byName)}|`;
  const rest = byName.filter(([n]) => n !== 'corner' && n !== 'temp');
  return `${device}|${corner}|${temp}|${rest.length ? `${JSON.stringify(rest)}|` : ''}`;
}

const MEMO = new WeakMap<DeviceTable, string>();

/**
 * A hash of a table's identity, its metadata, and the full contents of every axis and quantity
 * column: sampling would let two tables that differ only in the interior share one. Two imports of
 * one file give one hash. A table is never modified once imported, so its hash is made once.
 */
export function tableContentHash(t: AnyTable): string {
  if (t.facts) return t.facts.contentHash;
  const hit = MEMO.get(t);
  if (hit !== undefined) return hit;
  // ALL metadata participates: two tables with identical grids but different scalar
  // metadata (W, AVT, ABETA, fco, polarity, …) size and budget differently. Property order is stable
  // for parsed and structured-clone-restored tables, so the JSON text is deterministic here.
  // Except the record of which identity fields were filled in: two copies of one file, one that
  // declares the corner `tt` (or the device name) it is read as and one that leaves it to the
  // default, hold the same table. A declared temperature is different: it is metadata of its own
  // (`meta.temp`), so a copy that declares `# temp: 27` has another hash.
  // The reading of the gate capacitance columns follows from the columns, so a table stored before
  // that reading existed keeps its hash.
  const { filled: _filled, gateCapacitance: _gate, ...meta } = t.meta;
  const h = new ContentHash().text(`${identityOf(t)}${JSON.stringify(meta)}`);
  const { axes, quantities } = t.grid;
  for (const a of axes) h.text(`${a.name}:${a.values.length}`).column(a.values);
  // Each value as the file gave it, whatever form its column is stored in, and after them the
  // coordinates of every point: a design that was saved with a hash finds its table by it.
  for (const k of [...quantities.keys(), ...axes.map((a) => a.name)]) {
    const values = columnOf(t.grid, k)!;
    h.text(`${k}:${values.length}`).column(values);
  }
  const out = h.toString();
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
    facts: { contentHash: tableContentHash(t), storedReads: storedReads(t.grid) },
  };
}
