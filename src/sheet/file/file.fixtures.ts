// The two example sheets that the tests of the sheet file read: a complete OTA with five transistors,
// and a two-stage OTA that is built from blocks and carries one of them.

import { readFileSync } from 'node:fs';
import type { FileSheet } from './form';

const textOf = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');

export const EXAMPLES = {
  'five-transistor-ota': textOf('five-transistor-ota'),
  'two-stage-ota': textOf('two-stage-ota'),
} as const;

/** A copy of an example as data, which a test can change. */
export const example = (name: keyof typeof EXAMPLES): FileSheet =>
  JSON.parse(EXAMPLES[name]) as FileSheet;

/** Numbers between 0 and 1 that are the same in each run. */
export function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
