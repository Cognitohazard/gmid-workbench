// The check of each key of a sheet file, of a design and of a file that holds several of them: a key that an
// entry can't have, a value of the wrong type, and a key that is missing. A key that is wrong is left out,
// and an entry that says nothing without it goes with it, so the rest can still be shown.
//
// Pure; zero DOM.

import type { QAWarning } from '../../types';
import { MAX_BLOCK_DEPTH, childPath, isObject } from '../types';
import { LISTS_OF } from './entries';
import { DESIGN, PROJECT, SHEET, type EntryKind, type FileCheck, type Shape } from './form';
import type { EntryPath } from './text';

/** One thing that is wrong with a file. `location` is the name of the entry. */
export interface FileFinding extends QAWarning {
  readonly location: string;
  /** The way to the entry, or to the key of it, that is wrong. */
  readonly path: EntryPath;
  /** Whether the way leads through the design, and not through its sheet. */
  readonly inDesign?: boolean;
}

/** An entry of a file, or a key of one. */
export type Place = Pick<FileFinding, 'location' | 'path' | 'inDesign'>;

/** Something that the file states and that the calculation doesn't read yet, with a message that says
 *  so. A sheet with one of them can't be calculated. */
export type NotYet = Place & Pick<FileFinding, 'message'>;

/** Where a value stands: the way to it, the name of its entry, and its own name in a sentence. */
interface Where extends Place {
  readonly says: string;
}

/** An entry as the check has read it: where it stands, its kind, and the entry as written. */
export interface Entry extends Where {
  readonly kind: EntryKind;
  readonly written: object;
  /** The place of each key that a design gives, by the key. */
  readonly given?: Readonly<Record<string, Place>>;
}

/** What is right in a file, or in a part of one, with what is wrong. */
export interface Checked<T> {
  readonly right: T;
  readonly findings: readonly FileFinding[];
  readonly entries: Map<object, Entry>;
  /** Adds a finding. The sheet of a block is read for each of its places, and has each finding once. */
  readonly report: (at: Place, message: string, severity?: FileFinding['severity']) => void;
}

/** Whether `of` has a wrong value at `key`, which the check has left out of it. */
export const hasWrong = (
  entries: Checked<unknown>['entries'],
  of: unknown,
  key: string,
): boolean => {
  const entry = isObject(of) ? entries.get(of) : undefined;
  return !!entry && Object.hasOwn(entry.written, key) && !Object.hasOwn(of as object, key);
};

const WRONG = Symbol('wrong');

const isSheet = (kind: EntryKind): boolean => kind === SHEET;
/** Whether an entry holds lists and names of its own. */
const isWhole = (kind: EntryKind): boolean => [SHEET, DESIGN, PROJECT].includes(kind);

/** The place of a key of an entry. A key of a sheet is an entry of its own. */
export const keyOf = (
  { path, location, inDesign, kind, given }: Omit<Entry, 'written'>,
  ...keys: string[]
): Place =>
  given?.[keys[0]] ?? {
    path: [...path, ...keys],
    location: isWhole(kind) ? childPath(location, String(keys.at(-1))) : location,
    ...(inDesign ? { inDesign } : {}),
  };

const inWords = (x: unknown): string =>
  Array.isArray(x) ? 'a list' : isObject(x) ? 'an object' : x === '' ? 'empty' : String(x);

export function check<T>(raw: Readonly<Record<string, unknown>>, whole: EntryKind): Checked<T> {
  const findings: FileFinding[] = [];
  const entries = new Map<object, Entry>();

  const report: Checked<T>['report'] = (at, message, severity = 'error') => {
    const { path, location, inDesign = whole === DESIGN } = at;
    if (findings.some((f) => f.message === message && String(f.path) === String(path))) return;
    const place = { location, path, ...(inDesign ? { inDesign } : {}) };
    findings.push({ rule: 'sheet-file', severity, message, ...place });
  };

  /** The value without the parts that are wrong, or WRONG where nothing is left of it. `sheet` is
   *  the sheet that holds it. */
  const read = (value: unknown, shape: Shape, at: Where, sheet: Where): unknown => {
    if ('choose' in shape) return read(value, shape.choose(value), at, sheet);
    const wrong = (takes: string, fix?: string): typeof WRONG => {
      report(at, fix ?? `${at.says} is ${inWords(value)}. It takes ${takes}.`);
      return WRONG;
    };
    if ('is' in shape) return shape.is(value) ? value : wrong(shape.takes, shape.fix?.(value));
    if ('list' in shape) {
      if (!Array.isArray(value)) return wrong('a list');
      return value
        .map((item: unknown, i) => {
          const says = `entry ${i + 1} of ${at.says}`;
          return read(item, shape.list, { ...at, path: [...at.path, i], says }, sheet);
        })
        .filter((item) => item !== WRONG);
    }
    if (!isObject(value)) return wrong('an object');
    if ('entry' in shape) return readEntry(value, shape.entry(value), at, sheet);
    // The names in a key of the sheet are entries of their own, such as a node in `imposed`.
    const own = at.path.length === sheet.path.length + 1;
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, item]) => {
        const location = own ? childPath(sheet.location, name) : at.location;
        const here = { path: [...at.path, name], location, says: `${name} in ${at.says}` };
        if (shape.by && read(name, shape.by, here, sheet) === WRONG) return [];
        const right = read(item, shape.names, here, sheet);
        return right === WRONG ? [] : [[name, right]];
      }),
    );
  };

  /** The keys of an entry that are right, or WRONG where one that it needs is not. */
  const readEntry = (
    value: Record<string, unknown>,
    kind: EntryKind,
    at: Where,
    sheet: Where,
  ): unknown => {
    // A project only names its sheets and designs. Each of them is checked with its partner (readProject).
    if (whole === PROJECT && kind !== PROJECT && isWhole(kind)) return value;
    const { noun, keys } = kind;
    // Each copy of a sheet stands three steps further down: `sheets`, its index and `sheet`.
    if (isSheet(kind) && at.path.length / 3 > MAX_BLOCK_DEPTH) {
      report(at, `${at.says} is more than ${MAX_BLOCK_DEPTH} blocks deep. Remove it.`);
      return WRONG;
    }
    // An entry in a list of the sheet has a name of its own. Any other is a part of its entry.
    const i = at.path.length === sheet.path.length + 2 ? at.path.at(-1) : undefined;
    // The nearest sheet is enough to name an entry. The location has the whole way.
    const of = sheet.says && noun !== SHEET.noun ? ` of ${sheet.says}` : '';
    const names = [value.name, value.id, value.title];
    const name = names.find((x) => typeof x === 'string' && x.trim() !== '');
    const where: Where =
      typeof i !== 'number'
        ? at
        : {
            path: at.path,
            location: childPath(sheet.location, String(name ?? at.path.at(-2))),
            says: `${noun} ${String(name ?? i + 1)}${of}`,
          };
    const right: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
      // The sheet in a copy has the name of the copy.
      const isCopied = key === 'sheet' && isObject(item);
      const says = isCopied ? where.says : `${key}${where.says && ` of ${where.says}`}`;
      const here = { ...keyOf({ ...where, kind }, key), says };
      if (!Object.hasOwn(keys, key)) {
        report(here, `${key} is not a key of ${where.says || `a ${noun}`}.`);
        continue;
      }
      const left = read(item, keys[key], here, isWhole(kind) ? where : sheet);
      if (left !== WRONG) right.push([key, left]);
    }
    const out = Object.fromEntries(right);
    const missing = Object.keys(keys).filter(
      (k) =>
        !Object.hasOwn(out, k) &&
        (keys[k].needed === 'where written' ? Object.hasOwn(value, k) : keys[k].needed),
    );
    for (const key of missing)
      if (!Object.hasOwn(value, key))
        report(where, `${where.says || `The ${noun}`} needs the key ${key}.`);
    entries.set(out, { ...where, kind, written: value });
    if (isSheet(kind)) checkNames(out, where);
    // The rest of a sheet can be shown without a title. Any other entry says nothing any more.
    return missing.length && !isWhole(kind) ? WRONG : out;
  };

  /** Says where a part has the name of an earlier one, or a requirement that of an earlier one. Such a
   *  part is left out, because an expression can't tell the two apart. Such a requirement stays, so a
   *  design never passes without it. */
  const checkNames = (sheet: Record<string, unknown>, { says }: Where): void => {
    const isFirst = (list: string, first: Map<unknown, string>, entry: object, name: unknown) => {
      const at = entries.get(entry) as Entry;
      const place = `${Number(at.path.at(-1)) + 1} of ${list}`;
      const earlier = first.get(name);
      if (earlier === undefined) return !!first.set(name, place);
      const both = `Entry ${earlier} and entry ${place}${says && ` in ${says}`}`;
      report(at, `${both} both have the name ${String(name)}. Rename one.`);
      return false;
    };
    const parts = new Map<unknown, string>();
    for (const list of LISTS_OF.part) {
      const entriesOf = sheet[list] as readonly { readonly name: string }[] | undefined;
      if (entriesOf) sheet[list] = entriesOf.filter((e) => isFirst(list, parts, e, e.name));
    }
    const requirements = new Map<unknown, string>();
    for (const c of (sheet.checks ?? []) as readonly FileCheck[])
      isFirst('checks', requirements, c, c.id);
  };

  const top: Where = { path: [], location: '', says: '' };
  return { right: readEntry(raw, whole, top, top) as T, findings, entries, report };
}
