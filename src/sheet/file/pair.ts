// A sheet with the design that holds its numbers, as a designer sees and changes the two together.
//
// Each field of the screen is a key of the sheet, such as ['transistors', 2, 'gm_id']. The sheet holds what is
// the same in every design there: a tie, an expression, or the name of a value. A number for the field stands
// in the design, at the address of the field or under the name that the sheet has there.
//
// Pure; zero DOM.

import { FINGER } from '../lines';
import { isObject, nameAt, PATH_SEP } from '../types';
import { addressAt, blockIn, fieldPath, insideOf, targetIn } from './address';
import {
  appended,
  at,
  entryOf,
  keysOf,
  namesIn,
  nodesOf,
  readsOf,
  stated,
  withEntry,
} from './entries';
import {
  FILE_VERSION,
  type DesignValue,
  type FileDesign,
  type FileParam,
  type FileProject,
  type FileSheet,
  type FileSimplification,
} from './form';
import {
  asByAddress,
  asRequirement,
  asValue,
  heldAt,
  joined,
  readdressed,
  withHeld,
  withOfPart,
  type Joined,
  type OfPart,
} from './held';
import type { EntryPath } from './text';
import { freeName, type Field, type TypedNumber } from './typed';

export interface Pair {
  readonly sheet: FileSheet;
  readonly design: FileDesign;
}

/** A sheet with a design that has no numbers yet. `name` is the one that the library has for the sheet. */
export const emptyPair = (sheet: FileSheet, name = sheet.title): Pair => ({
  sheet,
  design: { formatVersion: FILE_VERSION, title: sheet.title, sheet: name },
});

/** What a design says without any number for the sheet. */
const NO_NUMBER: ReadonlySet<string> = new Set<keyof FileDesign>([
  ...(['formatVersion', 'title', 'sheet', 'tables', 'found', 'metadata'] as const),
]);

/** Whether a design has no number for its sheet yet. It can already name the tables. */
export const isEmpty = (design: FileDesign): boolean =>
  Object.entries(design).every(
    ([key, held]) =>
      NO_NUMBER.has(key) || held === undefined || (isObject(held) && !keysOf(held).length),
  );

/** The two parts of a pair in one file, as it is stored and as a colleague gets it. */
export const projectOf = ({ sheet, design }: Pair): FileProject => ({
  formatVersion: FILE_VERSION,
  sheets: [{ name: design.sheet, sheet }],
  designs: [design],
});

/** The pair with `to` at `path` in the sheet, or without that entry where `to` is undefined. */
export const inSheet = (pair: Pair, path: EntryPath, to: unknown): Pair => ({
  ...pair,
  sheet: withEntry(pair.sheet, path, to),
});

/** The pair with something else for the number at an address. */
export const inDesign = (pair: Pair, address: string, held: DesignValue): Pair => ({
  ...pair,
  design: withHeld(pair.design, address, held),
});

/** The pair with another value at the path of one, where a key can be undefined to leave it out. */
export const withParam = (pair: Pair, path: EntryPath, param: object): Pair =>
  inSheet(pair, path, stated(Object.entries(param)));

// ---------------------------------------------------------------------------------------------
// What stands in a field
// ---------------------------------------------------------------------------------------------

/** What stands in a field: what the sheet says there, and what the design holds for it. */
export interface Stated extends Joined {
  /** What the sheet has there, such as `M1.W`, `VDD` or `find`. Absent where the design gives a number. */
  readonly by?: string | number;
  /** The value of the sheet that the field reads by its name, or that it is a field of. */
  readonly param?: FileParam;
  /** The path of that value. */
  readonly paramAt?: EntryPath;
  /** Where the number of the field stands in the design, or would stand. */
  readonly address: string;
  /** The name that the calculation has for that number. */
  readonly name: string;
  /** What the design holds, for a change of it. `value` and the two ranges are what the sheet and the design
   *  say together. */
  readonly held: DesignValue;
}

/** What stands in the field at `path`. */
export function statedAt({ sheet, design }: Pair, path: EntryPath): Stated {
  const isValue = path[0] === 'params';
  const by = (at(sheet, isValue ? [...path.slice(0, 2), 'value'] : path) ?? undefined) as
    string | number | undefined;
  const entry = isValue ? path.slice(0, 2) : entryOf(sheet, 'value', by);
  const found = (entry?.[0] === 'params' ? at(sheet, entry) : undefined) as FileParam | undefined;
  const param = isObject(found) ? found : undefined;
  const address = param ? String(param.name) : addressAt(sheet, path);
  const held = heldAt(design, address);
  return {
    ...joined(param ?? { value: by }, held),
    ...(by === undefined ? {} : { by }),
    ...(param ? { param, paramAt: entry } : {}),
    address,
    name: param ? address : nameAt(address),
    held,
  };
}

/** The keys of a value that say no more than what was typed in its field. */
const TYPED_KEYS: readonly string[] = ['name', 'owner', 'value', 'unit', 'displayUnit'];

/** Whether a value of the sheet says something beside its number, such as a label. */
export const saysMore = (param: FileParam): boolean =>
  keysOf(param).some((key) => !TYPED_KEYS.includes(key));

// ---------------------------------------------------------------------------------------------
// The numbers in their fields
// ---------------------------------------------------------------------------------------------

/** A value of the sheet with what its design holds for it. */
const filledParam = (param: FileParam, held: DesignValue): FileParam =>
  stated(
    Object.entries({ ...param, ...joined(param, held), note: param.note ?? held.note }),
  ) as unknown as FileParam;

/**
 * The sheet with everything that its design holds in the field or at the part that it is for, as the screen
 * shows the two. The paths are those of the sheet. A number for a value in a block stands in the entry of the
 * block. What the sheet sets itself stays, and so does what the design has for something that is not there.
 */
export function filled({ sheet, design }: Pair): FileSheet {
  let file = sheet;
  const put = (path: EntryPath, held: unknown): void => {
    if (held !== undefined && (at(sheet, path) ?? undefined) === undefined)
      file = withEntry(file, path, held);
  };
  for (const [address, entry] of Object.entries(design.values ?? {})) {
    const path = fieldPath(sheet, address);
    const held = asValue(entry);
    if (path?.[0] === 'params') {
      const param = path.slice(0, 2);
      file = withEntry(file, param, filledParam(at(sheet, param) as FileParam, held));
    } else if (path) put(path, held.value);
  }
  put([FINGER], design.Wf);
  for (const [id, entry] of Object.entries(design.requirements ?? {})) {
    const path = entryOf(sheet, 'requirement', id);
    if (!path) continue;
    const { limit, kind, sigmas } = asRequirement(entry);
    put([...path, 'rhs'], limit);
    put([...path, 'sigmas'], sigmas);
    if (kind) file = withEntry(file, [...path, 'kind'], kind);
  }
  for (const [address, table] of Object.entries(design.tables ?? {})) {
    const path = entryOf(sheet, 'part', address);
    if (path) put([...path, 'device'], table);
  }
  for (const key of ['headroom', 'simplifications'] as const)
    for (const [address, held] of Object.entries(asByAddress<unknown>(design[key]))) {
      const path = partPath(sheet, address);
      if (path) put([...path, key], held);
    }
  put(['sigmas'], design.sigmas);
  return file;
}

/** The path in the sheet that something at a path of the design is for, or undefined where the sheet has no
 *  such place. */
export function placeInSheet(
  sheet: FileSheet,
  [key, of, ...rest]: EntryPath,
): EntryPath | undefined {
  const address = String(of ?? '');
  if (key === 'values') {
    const field = fieldPath(sheet, address);
    const isEnd = rest.length > 1;
    const from = isEnd && field?.[0] === 'params' ? field.slice(0, 2) : field;
    return from && [...from, ...(isEnd ? rest : [])];
  }
  if (key === 'requirements') {
    const path = entryOf(sheet, 'requirement', address);
    return path && [...path, rest[0] === 'kind' || rest[0] === 'sigmas' ? rest[0] : 'rhs'];
  }
  if (key === 'tables') return partPath(sheet, address.split(PATH_SEP)[0]);
  if (key !== 'headroom' && key !== 'simplifications') return [key];
  const path = partPath(sheet, address);
  return path && [...path, key, ...rest];
}

/** The path of a part, or of the whole sheet at an empty address. */
const partPath = (sheet: FileSheet, address: string): EntryPath | undefined =>
  address === '' ? [] : entryOf(sheet, 'part', address);

// ---------------------------------------------------------------------------------------------
// What holds for a part
// ---------------------------------------------------------------------------------------------

/** The headroom or the simplifications at a part, or of the whole sheet at an empty path. */
export const ofPart = <K extends keyof OfPart>(
  pair: Pair,
  key: K,
  part: EntryPath,
): OfPart[K] | undefined => at(filled(pair), [...part, key]) as OfPart[K] | undefined;

/** Whether a headroom or some simplifications read the sheet, so that they stand there. */
const readsSheet = (held: OfPart[keyof OfPart]): boolean => {
  const isText = (x: unknown): boolean => typeof x === 'string';
  return Array.isArray(held)
    ? held.some((s: FileSimplification) => isText(at(s, ['vds'])))
    : isText(held.min);
};

/** The pair with another headroom or other simplifications at a part. A number belongs to the design, and
 *  an expression to the sheet. */
export function withPart<K extends keyof OfPart>(
  { sheet, design }: Pair,
  key: K,
  part: EntryPath,
  held: OfPart[K] | undefined,
): Pair {
  const address = part.length ? String(at(sheet, [...part, 'name'])) : '';
  const isOfSheet = held !== undefined && readsSheet(held);
  return {
    sheet: withEntry(sheet, [...part, key], isOfSheet ? held : undefined),
    design: withOfPart(design, key, address, isOfSheet ? undefined : held),
  };
}

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/** The pair with a name for the number in the field at `path`, which the sheet then has there. The sheet
 *  needs one where it says more of the number than the field does, such as a label or another unit. */
export function named(
  pair: Pair,
  path: EntryPath,
  { name, owner, unit, displayUnit }: Field,
  says: Partial<Pick<FileParam, 'label' | 'note'>> = {},
): Pair {
  const { sheet, design } = pair;
  const address = addressAt(sheet, path);
  const free = freeName(name, new Set(namesIn(sheet, 'value').map(String)));
  const param = stated(Object.entries({ name: free, ...says, owner, unit, displayUnit }));
  return {
    sheet: withEntry(appended(sheet, 'params', param as unknown as FileParam), path, free),
    design: withHeld(withHeld(design, address, {}), free, heldAt(design, address)),
  };
}

/**
 * The pair with a typed number for the field at `path`, in the design. An expression or a tie that the sheet
 * has there goes. The name of a value stays, so the number is the one of that value. The sheet gets a name for
 * the number only where it was typed in another unit than the one of the field.
 */
export function withNumber(
  pair: Pair,
  path: EntryPath,
  field: Field,
  { value, units }: TypedNumber,
): Pair {
  const { by, param, paramAt, address, held } = statedAt(pair, path);
  if (param) {
    const isAsBefore = !units && param.value === undefined;
    const own = isAsBefore
      ? pair
      : withParam(pair, paramAt!, { ...param, ...units, value: undefined });
    return inDesign(own, address, { ...held, value });
  }
  // The sheet says which nodes are held, and which results the design must reach.
  const isListed = path[0] === 'imposed' || path[0] === 'required';
  const from =
    isListed || by !== undefined ? inSheet(pair, path, isListed ? null : undefined) : pair;
  const next = inDesign(from, address, { ...held, value });
  if (!units) return next;
  const isOfResult =
    units.unit === field.unit || (field.unit === undefined && units.displayUnit === 'dB');
  return path[0] === 'checks' && isOfResult
    ? inSheet(next, [...path.slice(0, 2), 'displayUnit'], units.displayUnit)
    : named(next, path, { ...field, ...units });
}

/** Whether `name` is the one that `named` gives the number in a field. */
export const isNamedAfter = (name: unknown, field: Field): boolean =>
  typeof name === 'string' &&
  (name === field.name ||
    (name.startsWith(field.name) && /^_\d+$/.test(name.slice(field.name.length))));

/** The pair without the value `name` and its number, if nothing in the sheet reads it any more and it says
 *  nothing beside a number. */
export function withoutUnread({ sheet, design }: Pair, name: string | undefined): Pair {
  const path = entryOf(sheet, 'value', name);
  if (path?.[0] !== 'params' || readsOf(sheet, name!) > 0) return { sheet, design };
  if (saysMore(at(sheet, path) as FileParam)) return { sheet, design };
  return {
    sheet: withEntry(sheet, path, undefined),
    design: withHeld(design, name!, {}),
  };
}

// ---------------------------------------------------------------------------------------------
// What is no longer there
// ---------------------------------------------------------------------------------------------

/** Whether a sheet has something at an address, which is that of a part with `isPart`. */
function has(sheet: FileSheet, address: string, isPart: boolean): boolean {
  if (isPart && entryOf(sheet, 'part', address)) return true;
  const inside = blockIn(sheet, address);
  if (inside) {
    const inner = insideOf(sheet, inside.block);
    return !!inner && has(inner, inside.rest, isPart);
  }
  const to = isPart ? undefined : targetIn(sheet, address);
  return !!to && !('refused' in to);
}

/** The design without what it holds for something that `before` has and `after` has not. */
export const fitted = (design: FileDesign, before: FileSheet, after: FileSheet): FileDesign =>
  readdressed(design, (address, isPart) =>
    has(before, address, isPart) && !has(after, address, isPart) ? undefined : address,
  );

/** The sheet without each supply whose node went with the change from `before` to `after`. */
export function withSuppliesFitted(before: FileSheet, after: FileSheet): FileSheet {
  const { supplies } = after;
  if (!Array.isArray(supplies)) return after;
  const [were, are] = [before, after].map(({ supplies: _, ...file }) => nodesOf(file as FileSheet));
  const left = supplies.filter((node) => !were.has(node) || are.has(node));
  if (left.length === supplies.length) return after;
  return withEntry(after, ['supplies'], left.length ? left : undefined);
}
