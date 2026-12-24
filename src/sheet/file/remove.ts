// A sheet without one of its entries: what goes with the entry, and what takes over from it.
//
// Pure; zero DOM.

import { FINGER } from '../lines';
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
} from './entries';
import { fieldAt, fieldsOf, ownName, withFieldNames, withoutUnread } from './fields';
import {
  QUANTITIES,
  type FilePlaced,
  type FileSheet,
  type FileSized,
  type FileTransistor,
} from './form';
import { withReads } from './names';
import type { EntryPath } from './text';

/** The quantities of the part `name` that an expression reads, such as `W` or `ref.W`. */
function quantitiesRead(expression: string, name: string): string[] {
  const found: string[] = [];
  withReads(expression, (part, of, quantity) => {
    if (of === 'part' && part === name) found.push(quantity.slice(1));
    return part;
  });
  return found;
}

/** The fields of the transistors and the blocks that read the part `name`, with what each one says. */
const statementsOn = (file: FileSheet, name: string): { path: EntryPath; text: string }[] =>
  fieldsOf(file).flatMap(({ path }) => {
    const text = at(file, path);
    return ['transistors', 'blocks'].includes(String(path[0])) &&
      typeof text === 'string' &&
      quantitiesRead(text, name).length
      ? [{ path, text }]
      : [];
  });

/**
 * The sheet in which the part at `heir` takes the place of a removed one, `name`, for each part that is a
 * second copy of it, and for each transistor and block that takes only quantities from it that both have.
 */
function withHeir(
  file: FileSheet,
  name: string,
  heir: EntryPath,
  isShared: (quantity: string) => boolean,
): FileSheet {
  const to = String(at(file, [...heir, 'name']));
  let next = file;
  for (const [i, { placed }] of listOf(file, heir[0] as 'transistors' | 'blocks').entries())
    if (placed === name) next = withEntry(next, [heir[0], i, 'placed'], to);
  for (const { path, text } of statementsOn(file, name))
    if (!isWithin(path, heir) && quantitiesRead(text, name).every(isShared))
      next = withEntry(next, path, inNewNames(text, { part: new Map([[name, to]]) }));
  return next;
}

/** What a transistor states about its place in the circuit and not about its size. */
export const OF_ITS_PLACE: ReadonlySet<string> = new Set(['vds', 'vsb']);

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
  const { name, type, device, Wf, region, headroom, simplifications } = gone;
  let next = withEntry(file, ['transistors', index], undefined);
  if (typeof name !== 'string' || namesIn(next, 'part').includes(name)) return next;

  const sizes = Object.fromEntries(
    Object.entries(gone).filter(([key]) => QUANTITIES.includes(key) && !OF_ITS_PLACE.has(key)),
  );
  const isSame = (said: unknown, quantity: string): boolean =>
    typeof said === 'string' && said.trim() === `${name}.${quantity}`;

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
  if (partner >= 0) {
    const { placed, ...own } = all[partner];
    // A second placement can't state a table, a region or a headroom, so it has those of the first one.
    const rest = placed === undefined ? {} : { device, region, headroom, simplifications };
    // A transistor that is tied to the width of the removed one can have a finger width of its own.
    const hasFinger = placed !== undefined || isSame(own.Wf, FINGER);
    const taken = withRenamed(
      { transistors: [{ ...rest, ...sizes, ...(hasFinger ? { Wf } : {}) } as FileTransistor] },
      { part: new Map([[name, String(own.name)]]) },
    ).transistors[0];
    const kept = Object.entries(own).filter(([key, said]) => !isSame(said, key));
    const heir = ['transistors', partner];
    next = withEntry(next, heir, stated(Object.entries({ ...taken, ...Object.fromEntries(kept) })));
    const isShared = (q: string): boolean =>
      q === FINGER ? hasFinger : q === 'W' || q === 'L' || Object.hasOwn(sizes, q);
    next = withHeir(next, name, heir, isShared);
  }

  const gave = { ...sizes, Wf };
  for (const { path, text } of statementsOn(next, name)) {
    const [read] = quantitiesRead(text, name);
    const same = isSame(text, read) ? gave[read as keyof typeof gave] : undefined;
    if (same !== undefined && !quantitiesRead(String(same), name).length)
      next = withEntry(next, path, same);
    else if (path[0] === 'transistors') {
      const field = fieldAt(next, path);
      const own = field && ownName(next, path, field);
      next = withoutUnread(withEntry(next, path, undefined), own);
    }
  }
  return next;
}

/** The sheet without a block. The first second copy of it states what the removed one stated, at its own
 *  nodes, and the other copies follow that one. Both have the same sizes, so a width or a length that is
 *  taken from a transistor in the removed one then comes from the copy. */
function withoutBlock(file: FileSheet, index: number): FileSheet {
  const gone = listOf(file, 'blocks')[index];
  const { name, ref, placed, device, params, devices, simplifications } = gone;
  const next = withEntry(file, ['blocks', index], undefined);
  const copies = listOf(next, 'blocks');
  const copy = copies.findIndex((block) => name !== undefined && block.placed === name);
  if (copy < 0 || namesIn(next, 'part').includes(name)) return next;
  const { placed: _, ...own } = copies[copy];
  const heir = ['blocks', copy];
  const taken = { ...own, ref, placed, device, params, devices, simplifications };
  return withHeir(withEntry(next, heir, stated(Object.entries(taken))), name!, heir, (quantity) =>
    /\.[WL]$/.test(quantity),
  );
}

/** The sheet without an entry, and without what only that entry needs (`remove`). */
export function without(file: FileSheet, path: EntryPath): FileSheet {
  const [list, index] = path.length === 2 ? path : [];
  let next =
    list === 'transistors'
      ? withoutTransistor(file, index as number)
      : list === 'blocks'
        ? withoutBlock(file, index as number)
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
