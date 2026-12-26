// The sheets of the library as they were in format version 2, without their notes. A designer can have a
// copy of one in a browser or in a file, so the tests of the conversion open each of them.

import { readFileSync } from 'node:fs';
import { withBlockSheets } from './oldblocks';
import type { OldSheet } from './oldsheet';

const text = readFileSync(new URL('./fixtures/older-library.json', import.meta.url), 'utf8');

/** Each older sheet by its path without the extension, such as `otas/five-transistor-ota`. */
export const OLDER_LIBRARY: ReadonlyMap<string, OldSheet> = new Map(
  Object.entries(JSON.parse(text) as Record<string, OldSheet>),
);

/** One older sheet with the sheets of its blocks in it, free to change. */
export const wholeOlder = (path: string): OldSheet =>
  structuredClone(withBlockSheets(OLDER_LIBRARY.get(path)!, OLDER_LIBRARY));
