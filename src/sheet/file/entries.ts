// A sheet file as data: the entry at a path, the lists, and the names of what a sheet has. Each function
// that changes something gives a new file. A damaged file gives no exception here.
//
// Pure; zero DOM.

import { isObject } from '../types';
import {
  FILE_VERSION,
  withTexts,
  type FileBlock,
  type FileCheck,
  type FileCopy,
  type FileDesign,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FileSheet,
  type FileTransistor,
  type FileUnsupported,
} from './form';
import { withReads, type NameKind } from './names';
import type { EntryPath } from './text';

// ---------------------------------------------------------------------------------------------
// The file as data
// ---------------------------------------------------------------------------------------------

/** The lists of a sheet, with what each one holds. */
export interface Lists {
  params: FileParam;
  blocks: FileBlock;
  transistors: FileTransistor;
  elements: FileElement | FileUnsupported;
  equations: FileEquation;
  checks: FileCheck;
  sheets: FileCopy;
}

/** Whether some data is a sheet in the format of this file. What is wrong inside it is for the reader. */
export const isSheetFile = (data: unknown): data is FileSheet =>
  isObject(data) && data.formatVersion === FILE_VERSION;

/** The entries of a list, each at its index. A damaged entry has no keys. */
export const listOf = <K extends keyof Lists>(file: FileSheet, key: K): Partial<Lists[K]>[] => {
  const list: unknown = file[key];
  return (Array.isArray(list) ? list.map((x: unknown) => (isObject(x) ? x : {})) : []) as Partial<
    Lists[K]
  >[];
};

/** The keys of an object, and none for anything else. */
export const keysOf = (value: unknown): string[] => (isObject(value) ? Object.keys(value) : []);

/** An object of the entries that hold something. */
export const stated = (entries: readonly (readonly [string, unknown])[]): Record<string, unknown> =>
  Object.fromEntries(entries.filter(([, held]) => held !== undefined));

/** What the file has at `path`, or undefined where it has nothing there. */
export const at = (value: unknown, path: EntryPath): unknown =>
  path.reduce<unknown>(
    (v, step) =>
      (Array.isArray(v) || isObject(v)) && Object.hasOwn(v, step)
        ? (v as Record<string | number, unknown>)[step]
        : undefined,
    value,
  );

/** Whether the first steps of `path` are those of `start`. */
export const isWithin = (path: EntryPath, start: EntryPath): boolean =>
  start.every((step, i) => path[i] === step);

/** `value` with `to` at `path`, or without that entry where `to` is undefined. A list or an object that
 *  loses its last entry goes too, unless it is itself an entry of a list. */
function put(value: unknown, path: EntryPath, to: unknown): unknown {
  const [step, ...rest] = path;
  if (step === undefined) return to;
  const item = put(at(value, [step]), rest, to);
  if (typeof step === 'number') {
    const list = Array.isArray(value) ? [...(value as unknown[])] : [];
    if (item === undefined && !rest.length) list.splice(step, 1);
    else list[step] = item ?? {};
    return list.length ? list : undefined;
  }
  const entries = isObject(value) ? Object.entries(value) : [];
  const next = stated(
    entries.some(([key]) => key === step)
      ? entries.map(([key, was]) => [key, key === step ? item : was])
      : [...entries, [step, item]],
  );
  return Object.keys(next).length ? next : undefined;
}

/** The sheet, or the design, with `to` at `path`, or without that entry where `to` is undefined. */
export const withEntry = <T extends FileSheet | FileDesign>(
  file: T,
  path: EntryPath,
  to: unknown,
): T => (put(file, path, to) ?? {}) as T;

/** The sheet with one more entry at the end of a list. */
export const appended = <K extends keyof Lists>(
  file: FileSheet,
  key: K,
  entry: Lists[K],
): FileSheet => withEntry(file, [key, listOf(file, key).length], entry);

// ---------------------------------------------------------------------------------------------
// The names
// ---------------------------------------------------------------------------------------------

/** Shows each name in a sheet to `see`. The metadata can name what the sheet no longer has, and so can the
 *  values that the tool found. */
export function eachName(
  { metadata: _, found: __, ...file }: FileSheet,
  see: (name: string, of: NameKind, quantity: string) => void,
): void {
  const seen = (name: string, of: NameKind, quantity = ''): string => {
    see(name, of, quantity);
    return name;
  };
  withTexts(file, (text, names) =>
    names === 'expression' ? withReads(text, seen) : seen(text, names),
  );
}

/** Every node that the sheet names. */
export function nodesOf(file: FileSheet): Set<string> {
  const nodes = new Set<string>();
  eachName(file, (name, of) => void (of === 'node' && nodes.add(name)));
  return nodes;
}

/** What has a name of its own in a sheet, and the lists that hold it. */
export const LISTS_OF = {
  value: ['params', 'equations'],
  part: ['transistors', 'elements', 'blocks'],
  requirement: ['checks'],
} as const satisfies Record<string, readonly (keyof Lists)[]>;

export type Entries = keyof typeof LISTS_OF;

/** The name of an entry. A requirement has it in `id`, which is the drain current of a transistor. */
const nameOf = (kind: Entries, entry: { name?: unknown; id?: unknown }): unknown =>
  kind === 'requirement' ? entry.id : entry.name;

/** The name of each entry of one kind, in the order of the lists. */
export const namesIn = (file: FileSheet, kind: Entries): unknown[] =>
  LISTS_OF[kind].flatMap((list) => listOf(file, list).map((entry) => nameOf(kind, entry)));

/** Where a sheet has the entry with a name. */
export function entryOf(
  file: FileSheet,
  kind: Entries,
  name: unknown,
): [keyof Lists, number] | undefined {
  if (typeof name !== 'string') return undefined;
  for (const list of LISTS_OF[kind]) {
    const i = listOf(file, list).findIndex((entry) => nameOf(kind, entry) === name);
    if (i >= 0) return [list, i];
  }
  return undefined;
}

/** How often a name is in a list. */
export const count = (names: readonly unknown[], name: string): number =>
  names.filter((x) => x === name).length;

/** The new name for each old one. */
export type NewNames = Partial<Readonly<Record<NameKind, ReadonlyMap<string, string>>>>;

/** The expression with new names in place of the old ones. */
export const inNewNames = (expression: string, names: NewNames): string =>
  withReads(expression, (name, kind) => names[kind]?.get(name) ?? name);

/** The sheet with new names, everywhere that it has the old ones. */
export const withRenamed = <S extends Partial<FileSheet>>(file: S, names: NewNames): S =>
  withTexts(file, (text, of) =>
    of === 'expression' ? inNewNames(text, names) : (names[of]?.get(text) ?? text),
  );

/** How many places of a sheet read a value, without the entry that defines it. */
export function readsOf(file: FileSheet, value: string): number {
  let found = 0;
  eachName(file, (name, of) => void (of === 'value' && name === value && found++));
  return found - count(namesIn(file, 'value'), value);
}

/** The name of the sheet that a block is. A second copy of a block is the sheet of the first one. */
export const refOf = (file: FileSheet, { ref, placed }: Partial<FileBlock>): string | undefined =>
  ref ?? listOf(file, 'blocks').find((b) => b.name === placed)?.ref;

/** The sheet that a block is. */
export function sheetOf(file: FileSheet, block: Partial<FileBlock>): FileSheet | undefined {
  const name = refOf(file, block);
  const sheet = listOf(file, 'sheets').find((copy) => copy.name === name)?.sheet;
  return isObject(sheet) ? sheet : undefined;
}
