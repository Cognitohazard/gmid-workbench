// A sheet without one of its entries: what goes with the entry, and what takes over from it.
//
// Pure; zero DOM.

import {
  at,
  entryOf,
  inNewNames,
  isWithin,
  listOf,
  namesIn,
  stated,
  withEntry,
  withRenamed,
  type NewNames,
} from './entries';
import { fieldsOf, ownName, withFieldNames, withoutUnread } from './fields';
import {
  QUANTITIES,
  type FilePlaced,
  type FileSheet,
  type FileSized,
  type FileTransistor,
} from './form';
import { withReads } from './names';
import type { EntryPath } from './text';

/** What a transistor states about its place in the circuit and not about its size. */
const OF_ITS_PLACE: ReadonlySet<string> = new Set(['vds', 'vsb']);

/**
 * The sheet without a transistor. Another one that has its size takes over what sizes it: the length, the
 * gm/ID and any other quantity that the removed one states. That is the first second placement of it, or
 * else the first one that is tied to its width and length. The other transistors that take a width or a
 * length from the removed one then take it from that one.
 *
 * With no such partner, a quantity that is the same as one of the removed transistor keeps what that one
 * states for it, such as the length. Any other statement that reads the removed one goes, so it is open.
 * A width of 4 times that of M0 is open without M0.
 */
function withoutTransistor(file: FileSheet, index: number): FileSheet {
  const gone = at(file, ['transistors', index]) as Partial<FileSized>;
  const { name, type, device, region, headroom, simplifications } = gone;
  let next = withEntry(file, ['transistors', index], undefined);
  if (typeof name !== 'string' || namesIn(next, 'part').includes(name)) return next;

  const sizes = Object.fromEntries(
    Object.entries(gone).filter(([key]) => QUANTITIES.includes(key) && !OF_ITS_PLACE.has(key)),
  );
  const isSame = (said: unknown, quantity: string): boolean =>
    typeof said === 'string' && said.trim() === `${name}.${quantity}`;
  /** The quantities of the removed transistor that a text reads. */
  const readOf = (text: string): string[] => {
    const found: string[] = [];
    withReads(text, (part, of, quantity) => {
      if (of === 'part' && part === name) found.push(quantity.slice(1));
      return part;
    });
    return found;
  };

  const all = listOf(next, 'transistors') as Partial<FileSized & FilePlaced>[];
  // A second placement comes first, because it has the region and the headroom of the removed one. If it
  // followed a tied transistor, it would get those of that one.
  const second = all.findIndex((t) => t.placed === name);
  const tied = all.findIndex(
    (t) =>
      isSame(t.W, 'W') &&
      (isSame(t.L, 'L') || (t.L !== undefined && t.L === gone.L)) &&
      t.type === type &&
      t.device === device,
  );
  const partner = second >= 0 ? second : tied;
  const heir = String(all[partner]?.name);
  const names: NewNames = { part: new Map([[name, heir]]) };
  if (partner >= 0) {
    const { placed, ...own } = all[partner];
    // A second placement can't state a table, a region or a headroom, so it has those of the first one.
    const rest = placed === undefined ? {} : { device, region, headroom, simplifications };
    const taken = withRenamed({ transistors: [{ ...rest, ...sizes } as FileTransistor] }, names)
      .transistors[0];
    const kept = Object.entries(own).filter(([key, said]) => !isSame(said, key));
    const states = stated(Object.entries({ ...taken, ...Object.fromEntries(kept) }));
    next = withEntry(next, ['transistors', partner], states);
    for (const [i, t] of all.entries())
      if (i !== partner && t.placed === name)
        next = withEntry(next, ['transistors', i, 'placed'], heir);
  }

  const shared = ['W', 'L', ...Object.keys(sizes)];
  for (const { path } of fieldsOf(next)) {
    const [list, i, key] = path;
    const text = at(next, path);
    if (!['transistors', 'blocks'].includes(String(list)) || typeof text !== 'string') continue;
    const read = readOf(text);
    if (!read.length) continue;
    const follows = partner >= 0 && !(list === 'transistors' && i === partner);
    const same = isSame(text, read[0]) ? sizes[read[0]] : undefined;
    if (follows && read.every((quantity) => shared.includes(quantity)))
      next = withEntry(next, path, inNewNames(text, names));
    else if (same !== undefined && !readOf(String(same)).length) next = withEntry(next, path, same);
    else if (list === 'transistors') next = withEntry(next, ['transistors', i, key], undefined);
  }
  return next;
}

/** The sheet without an entry, and without what only that entry needs (`remove`). */
export function without(file: FileSheet, path: EntryPath): FileSheet {
  const isTransistor = path[0] === 'transistors' && path.length === 2;
  let next = isTransistor
    ? withoutTransistor(file, path[1] as number)
    : withEntry(file, path, undefined);
  const owned = fieldsOf(file)
    .filter((f) => isWithin(f.path, path))
    .map(({ path: way, field }) => ownName(file, way, field));
  for (const own of owned) {
    const value = path[0] === 'elements' ? entryOf(next, 'value', own) : undefined;
    next = value ? withEntry(next, value, undefined) : withoutUnread(next, own);
  }
  next = withFieldNames(next, owned);
  if (path[0] !== 'blocks') return next;
  const uses = (sheet: FileSheet, name: unknown): boolean =>
    listOf(sheet, 'blocks').some((block) => block.ref === name);
  const copies = listOf(next, 'sheets');
  const kept = copies.filter(({ name }) => !uses(file, name) || uses(next, name));
  return kept.length < copies.length
    ? withEntry(next, ['sheets'], kept.length ? kept : undefined)
    : next;
}
