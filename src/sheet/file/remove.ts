// A sheet without one of its entries, with its design: what goes with the entry, and what takes over from it.
//
// Pure; zero DOM.

import { FINGER } from '../lines';
import { PATH_SEP } from '../types';
import { addressAt } from './address';
import {
  at,
  entryOf,
  inNewNames,
  isWithin,
  keysOf,
  listOf,
  namesIn,
  stated,
  withEntry,
  withRenamed,
} from './entries';
import { fieldAt, fieldsOf, widthFrom } from './fields';
import {
  QUANTITIES,
  type FilePlaced,
  type FileSheet,
  type FileSized,
  type FileTransistor,
} from './form';
import { heldAt, isOfPart, readdressed, withHeld } from './held';
import { nodeOfVoltage, nodeVoltage, withReads } from './names';
import {
  filled,
  fitted,
  inDesign,
  inSheet,
  isNamedAfter,
  withPart,
  withoutUnread,
  type Pair,
} from './pair';
import type { EntryPath } from './text';
import { factorField } from './typed';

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
 * The pair without a transistor. Another one that has its size takes over what sizes it: the length, the
 * gm/ID and any other quantity that the removed one states. That is the first second placement of it, or
 * else the first one that is tied to its width and length. The other transistors that take a width or a
 * length from the removed one then take it from that one.
 *
 * With no such partner, a quantity that is the same as one of the removed transistor keeps what that one
 * states for it, such as the length. Several of them still have one value. Any other statement that reads the
 * removed one goes, so it is open. A width of 4 times that of M0 is open without M0.
 */
function withoutTransistor(pair: Pair, index: number): Pair {
  const before = pair.sheet;
  const { design } = pair;
  const gone = at(before, ['transistors', index]) as Partial<FileSized>;
  const { name, Wf, region, headroom, simplifications } = gone;
  let next = withEntry(before, ['transistors', index], undefined);
  if (typeof name !== 'string' || namesIn(next, 'part').includes(name))
    return { sheet: next, design };

  const isSize = (key: string): boolean => QUANTITIES.includes(key) && !OF_ITS_PLACE.has(key);
  const isOnTable = (other: Partial<FileSized>, one: Partial<FileSized> = gone): boolean =>
    other.type === one.type &&
    design.tables?.[String(other.name)] === design.tables?.[String(one.name)];
  const inFields = listOf(filled(pair), 'transistors') as Partial<FileSized & FilePlaced>[];
  /** What the removed one states, in the sheet or in the design. */
  const whole = inFields[index];
  /** The transistor that one matches, whose finger width it has where it states none. */
  const matchOf = (t: Partial<FileSized & FilePlaced>) => {
    const partner = t.placed ?? widthFrom(t.W)?.of;
    const of = partner === undefined ? undefined : inFields.find((x) => x.name === partner);
    return of && (t.placed !== undefined || isOnTable(t, of)) ? of : undefined;
  };
  /** The transistors that have the finger width of the removed one without saying so. */
  const followers = inFields.filter(
    (t) => t.placed === undefined && t.Wf === undefined && matchOf(t) === whole,
  );
  /** The one that states the finger width of the removed one. */
  let holder: typeof whole | undefined = whole;
  for (let left = inFields.length; holder && holder.Wf === undefined; left--)
    holder = left ? matchOf(holder) : undefined;
  // They say it from here on, and so they keep the finger width.
  if (holder === whole)
    for (const t of followers)
      next = withEntry(next, [...entryOf(next, 'part', t.name)!, FINGER], `${name}.${FINGER}`);
  const sizes = Object.fromEntries(Object.entries(gone).filter(([key]) => isSize(key)));
  const isSame = (said: unknown, quantity: string): boolean =>
    typeof said === 'string' && said.trim() === `${name}.${quantity}`;
  /** What the design holds for the removed one, at the address of another one. */
  const moved = (to: string, takes: (rest: string) => boolean): Pair['design'] =>
    readdressed(design, (address, isPart) => {
      if (!isOfPart(address, name, isPart)) return address;
      const next = to + address.slice(name.length);
      const isHeld = keysOf(heldAt(design, next)).length > 0;
      return takes(address.slice(name.length + PATH_SEP.length)) && !isHeld ? next : undefined;
    });

  const all = listOf(next, 'transistors') as Partial<FileSized & FilePlaced>[];
  // A second placement comes first, because it has the region and the headroom of the removed one. If it
  // followed a tied transistor, it would get those of that one.
  const second = all.findIndex((t) => t.placed === name);
  const tied = all.findIndex(
    (t) =>
      isSame(t.W, 'W') &&
      (isSame(t.L, 'L') || (t.L !== undefined && t.L === gone.L)) &&
      isOnTable(t),
  );
  const partner = second >= 0 ? second : tied;
  if (partner >= 0) {
    const { placed, ...own } = all[partner];
    const heirName = String(own.name);
    // A second placement can't state a table, a region or a headroom, so it has those of the first one.
    const rest = placed === undefined ? {} : { region, headroom, simplifications };
    // A transistor that is tied to the width of the removed one can have a finger width of its own.
    const hasFinger = placed !== undefined || isSame(own.Wf, FINGER);
    const taken = withRenamed(
      { transistors: [{ ...rest, ...sizes, ...(hasFinger ? { Wf } : {}) } as FileTransistor] },
      { part: new Map([[name, heirName]]) },
    ).transistors[0];
    const kept = Object.entries(own).filter(([key, said]) => !isSame(said, key));
    const heir = ['transistors', partner];
    next = withEntry(next, heir, stated(Object.entries({ ...taken, ...Object.fromEntries(kept) })));
    const isShared = (q: string): boolean =>
      q === FINGER ? hasFinger : q === 'W' || q === 'L' || (isSize(q) && Object.hasOwn(whole, q));
    next = withHeir(next, name, heir, isShared);
    const keeps = new Set(kept.map(([key]) => key));
    return {
      sheet: next,
      design: moved(heirName, (rest) =>
        rest === ''
          ? placed !== undefined
          : rest === FINGER
            ? hasFinger
            : !keeps.has(rest) && !OF_ITS_PLACE.has(rest),
      ),
    };
  }

  let numbers = moved('', () => false);
  /** The first transistor that takes over what the removed one states for a quantity. */
  const first = new Map<string, string>();
  for (const { path, text } of statementsOn(next, name)) {
    const [read] = quantitiesRead(text, name);
    const isAlone = isSame(text, read) && Object.hasOwn(whole, read);
    const by: unknown = gone[read as keyof FileSized];
    const isOfSheet = by !== undefined && !quantitiesRead(String(by), name).length;
    const heir = first.get(read);
    if (isAlone && heir !== undefined) next = withEntry(next, path, `${heir}.${read}`);
    else if (isAlone && isOfSheet) next = withEntry(next, path, by);
    else if (isAlone && by === undefined) {
      next = withEntry(next, path, undefined);
      numbers = withHeld(numbers, addressAt(next, path), heldAt(design, `${name}.${read}`));
      if (path[0] === 'transistors')
        first.set(read, String(at(next, [...path.slice(0, 2), 'name'])));
    } else if (path[0] === 'transistors') {
      const factor = factorIn(next, path);
      const left = { sheet: withEntry(next, path, undefined), design: numbers };
      ({ sheet: next, design: numbers } = withoutUnread(left, factor));
      // Without its width, it no longer matches the one that has the finger width.
      const part = path.slice(0, 2);
      const isFollower = followers.some((t) => t.name === at(next, [...part, 'name']));
      if (path[2] === 'W' && isFollower && holder && holder !== whole)
        next = withEntry(next, [...part, FINGER], `${String(holder.name)}.${FINGER}`);
    }
  }
  return { sheet: next, design: numbers };
}

/** The name of the factor that has its field at a width, such as `m_M5` in `m_M5*M6.W`. */
export function factorIn(file: FileSheet, path: EntryPath): string | undefined {
  if (path[0] !== 'transistors' || path[2] !== 'W') return undefined;
  const times = widthFrom(at(file, path))?.times;
  const name = String(at(file, [...path.slice(0, 2), 'name']));
  return isNamedAfter(times, factorField(name)) ? times : undefined;
}

/** The pair without a block. The first second copy of it states what the removed one stated, at its own
 *  nodes, and the other copies follow that one. Both have the same sizes, so a width or a length that is
 *  taken from a transistor in the removed one then comes from the copy. */
function withoutBlock(pair: Pair, index: number): Pair {
  const { name, ref, placed, params, simplifications } = listOf(pair.sheet, 'blocks')[index];
  const { sheet: next, design } = inSheet(pair, ['blocks', index], undefined);
  const copies = listOf(next, 'blocks');
  const copy = copies.findIndex((block) => name !== undefined && block.placed === name);
  if (copy < 0 || namesIn(next, 'part').includes(name)) return { sheet: next, design };
  const { placed: _, ...own } = copies[copy];
  const heir = ['blocks', copy];
  const to = String(own.name);
  const taken = stated(Object.entries({ ...own, ref, placed, params, simplifications }));
  return {
    sheet: withHeir(withEntry(next, heir, taken), name!, heir, (quantity) =>
      /\.[WL]$/.test(quantity),
    ),
    design: readdressed(design, (address, isPart) =>
      isOfPart(address, name!, isPart) ? to + address.slice(name!.length) : address,
    ),
  };
}

/**
 * The pair in which each node that takes the voltage of `node` is held by itself. The first one gets what
 * holds `node` now, and the others take the voltage of that one.
 */
export function withoutFollowers(pair: Pair, node: string): Pair {
  const { imposed = {} } = pair.sheet;
  const followers = Object.keys(imposed).filter(
    (other) => other !== node && nodeOfVoltage(String(imposed[other])) === node,
  );
  const [first, ...others] = followers;
  if (first === undefined) return pair;
  const next = others.reduce(
    (to, other) => inSheet(to, ['imposed', other], nodeVoltage(first)),
    inSheet(pair, ['imposed', first], imposed[node]),
  );
  return inDesign(next, nodeVoltage(first), heldAt(pair.design, nodeVoltage(node)));
}

/** The pair without what a field states, in the sheet and in the design. A value that has its name from the
 *  field goes too, unless something else reads it. */
export function withoutStatement(pair: Pair, path: EntryPath): Pair {
  const { sheet } = pair;
  const field = fieldAt(sheet, path);
  const said = at(sheet, path);
  const name = factorIn(sheet, path) ?? (field && isNamedAfter(said, field) ? said : undefined);
  const from = path[0] === 'imposed' ? withoutFollowers(pair, String(path[1])) : pair;
  const next = inDesign(inSheet(from, path, undefined), addressAt(sheet, path), {});
  return withoutUnread(next, name as string | undefined);
}

/** The pair without an entry, and without what only that entry needs (`remove`). */
export function without(pair: Pair, path: EntryPath): Pair {
  const { sheet: file } = pair;
  const [list, index] = path.length === 2 ? path : [];
  const key = path[path.length - 1];
  if (key === 'headroom' || key === 'simplifications')
    return withPart(pair, key, path.slice(0, -1), undefined);
  if (fieldAt(file, path)) return withoutStatement(pair, path);
  /** The names that the sheet has only for a number of this entry. */
  const own = fieldsOf(file).flatMap(({ path: way, field }): string[] => {
    const name = factorIn(file, way) ?? at(file, way);
    const isOwn = isNamedAfter(name, field) || factorIn(file, way) !== undefined;
    return isWithin(way, path) && isOwn ? [String(name)] : [];
  });
  let next =
    list === 'transistors'
      ? withoutTransistor(pair, index as number)
      : list === 'blocks'
        ? withoutBlock(pair, index as number)
        : inSheet(pair, path, undefined);
  for (const name of own) {
    // The value of a component goes with it, also where an equation reads it.
    const value = list === 'elements' ? entryOf(next.sheet, 'value', name) : undefined;
    next = value ? inDesign(inSheet(next, value, undefined), name, {}) : withoutUnread(next, name);
  }
  next = { ...next, design: fitted(next.design, file, next.sheet) };
  if (path[0] !== 'blocks') return next;
  const uses = (sheet: FileSheet, name: unknown): boolean =>
    listOf(sheet, 'blocks').some((block) => block.ref === name);
  const copies = listOf(next.sheet, 'sheets');
  const kept = copies.filter(({ name }) => !uses(file, name) || uses(next.sheet, name));
  return kept.length < copies.length
    ? inSheet(next, ['sheets'], kept.length ? kept : undefined)
    : next;
}
