// What differs between two sheets, and the version of a sheet. Both read the same content, so two
// sheets have one version exactly where the list of their differences is empty.
//
// The content is what the designer wrote, as far as a number can depend on it. Words don't count, and
// neither do `metadata`, the values that the tool found and the order of the entries. An expression
// counts in one form, so `20u` is `2e-5`, but `2*x` is not `x*2`. Nothing is calculated here.
//
// Each sheet must hold the sheets of all its blocks. A damaged file gives no exception.
//
// Pure; zero DOM.

import { contentText, textHash, withoutWords } from '../../content';
import { nameRefusal, parse } from '../../expr';
import { isObject, joinedNames } from '../types';
import { at, namesIn, type Lists } from './entries';
import {
  BOTH_WAYS,
  SHEET,
  withTexts,
  type Expression,
  type FileGoal,
  type FileHeadroom,
  type FileSheet,
  type FileSimplification,
  type Naming,
} from './form';
import { withJoinedNames } from './names';
import { rounded } from './scale';
import type { EntryPath } from './text';

/** The number of the rule that gives a sheet its version. The version is stored in files, so a change
 *  that gives any sheet another version raises it. */
const RULE = 1;

/** The keys of a sheet that hold no content. */
const NO_CONTENT: ReadonlySet<string> = new Set(['formatVersion', 'metadata', 'found']);

/** The marks of an entry. One that is false says the same as none. */
const MARKS: ReadonlySet<string> = new Set(['testbench', 'diode', BOTH_WAYS]);

/** What each part of a sheet holds under one name, or as a whole for a part without names. */
interface Parts extends Lists {
  ports: string;
  /** A node, or the empty list of a sheet that says that it has no supply. */
  supplies: string | [];
  imposed: Expression;
  required: Expression;
  feedback: string;
  Wf: Expression;
  headroom: FileHeadroom;
  sigmas: number;
  goal: FileGoal;
  provides: string;
  simplifications: FileSimplification[];
}

interface DifferenceIn<Part extends keyof Parts> {
  /** The key of the sheet that holds the entry, such as `equations`. */
  readonly part: Part;
  /** The name of the entry. Empty for what a sheet has only once, such as its goal. */
  readonly name: string;
  /** The entry as each sheet writes it. Absent where a sheet doesn't have it. */
  readonly one?: Parts[Part];
  readonly other?: Parts[Part];
  /** The way from the entry to each key that differs, such as ['range', 'min']. An entry that only one
   *  sheet has differs as a whole, so it has one way, which is empty. */
  readonly keys: readonly EntryPath[];
  /** What differs inside the sheet of a block, where both have one of that name. */
  readonly inside?: readonly Difference[];
}

/** One entry that differs between two sheets. */
export type Difference = { [Part in keyof Parts]: DifferenceIn<Part> }[keyof Parts];

/** An entry of a sheet: as it is written, and what counts of it. `as` is its name in one form. */
interface Entry {
  readonly name: string;
  readonly as: string;
  readonly written: unknown;
  readonly content: unknown;
}

/** What counts of a node in the tree of an expression. `a || b` and `par(a, b)` are kept apart, because
 *  only the first one is refused for capacitances. */
const inTree = (key: string, value: unknown): unknown => {
  if (key === 'raw') return undefined;
  if (key === 'infix') return true;
  return typeof value === 'number' ? rounded(value) : value;
};

/**
 * An expression as its tree, without the spelling of its numbers. Spaces and brackets that change
 * nothing are not in the tree. A form that the tool refuses stays as it is written, because it has no
 * number: `2n` beside a value `n` is not 2e-9.
 */
function inOneForm(expression: string, isName: (name: string) => boolean): string {
  if (joinedNames(expression).length || nameRefusal(expression, isName)) return expression;
  try {
    return JSON.stringify(parse(withJoinedNames(expression)), inTree);
  } catch {
    return expression;
  }
}

/** The sheet in a copy, or undefined for a damaged one. */
function sheetIn(copy: unknown): FileSheet | undefined {
  const sheet = at(copy, ['sheet']);
  return isObject(sheet) ? (sheet as unknown as FileSheet) : undefined;
}

/** The entries of each part of a sheet, by name. A sheet that is right has one entry of each name. */
function entriesOf(file: FileSheet): Map<string, Map<string, Entry[]>> {
  const values = new Set(namesIn(file, 'value'));
  const asOne = (expression: string): string => inOneForm(expression, (name) => values.has(name));
  const numbersAsOne = (value: unknown): unknown => {
    if (typeof value === 'number') return asOne(String(value));
    if (Array.isArray(value)) return value.map(numbersAsOne);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([k, item]) => [k, numbersAsOne(item)]));
  };
  /** What a part of the sheet holds, with each expression and each number in one form. */
  const contentOf = (part: string, held: unknown): unknown => {
    const change = (text: string, names: Naming) => (names === 'expression' ? asOne(text) : text);
    return numbersAsOne(at(withTexts({ [part]: held }, change), [part]));
  };

  const inList = (part: string, written: unknown): Entry => {
    if (!isObject(written)) {
      const [content] = contentOf(part, [written]) as [unknown];
      return { name: String(written), as: String(content), written, content };
    }
    const name = String(written.name ?? written.id ?? '');
    if (part === 'sheets') {
      const { libraryVersion: _, ...rest } = written;
      const sheet = sheetIn(written);
      const content = sheet ? { ...rest, sheet: versionOf(sheet) } : rest;
      return { name, as: name, written, content };
    }
    const [content] = contentOf(part, [withoutWords(written)]) as [Record<string, unknown>];
    for (const mark of MARKS) if (content[mark] === false) delete content[mark];
    return { name, as: name, written, content };
  };
  const underName = (part: string, name: string, written: unknown): Entry => {
    const [[as, content]] = Object.entries(contentOf(part, { [name]: written }) as object);
    return { name, as, written, content };
  };
  const inPart = (part: string, held: unknown): Entry[] => {
    const shape = Object.hasOwn(SHEET.keys, part) ? SHEET.keys[part] : {};
    // The first simplification that can be calculated applies, so their order counts.
    if ('list' in shape && Array.isArray(held) && part !== 'simplifications')
      // An empty list of supplies says more than no list, which is the same for no other key.
      return part === 'supplies' && !held.length
        ? [{ name: '', as: '', written: held, content: held }]
        : held.map((item) => inList(part, item));
    if ('names' in shape && isObject(held))
      return Object.entries(held).map(([name, item]) => underName(part, name, item));
    return [{ name: '', as: '', written: held, content: contentOf(part, held) }];
  };

  const parts = new Map<string, Map<string, Entry[]>>();
  for (const [part, held] of Object.entries(withoutWords(file))) {
    if (NO_CONTENT.has(part) || held === undefined) continue;
    const named = new Map<string, Entry[]>();
    for (const entry of inPart(part, held))
      named.set(entry.as, [...(named.get(entry.as) ?? []), entry]);
    if (named.size) parts.set(part, named);
  }
  return parts;
}

/** The version of a sheet with the sheets that it holds, as one short text. */
export function versionOf(file: FileSheet): string {
  const content = [...entriesOf(file)].map(([part, named]) => [
    part,
    Object.fromEntries([...named].map(([as, all]) => [as, all.map((entry) => entry.content)])),
  ]);
  return `${RULE}-${textHash(contentText(Object.fromEntries(content)))}`;
}

/** The way to each part of two contents that differs. */
function waysApart(one: unknown, other: unknown): EntryPath[] {
  if (isObject(one) && isObject(other))
    return [...new Set([...Object.keys(one), ...Object.keys(other)])].flatMap((key) =>
      waysApart(at(one, [key]), at(other, [key])).map((way) => [key, ...way]),
    );
  const isMissing = one === undefined || other === undefined;
  const isSame = isMissing ? one === other : contentText(one) === contentText(other);
  return isSame ? [] : [[]];
}

/** The keys of two maps, those of the first one first. */
const keysOfBoth = <K>(one: ReadonlyMap<K, unknown>, other: ReadonlyMap<K, unknown>): K[] => [
  ...new Set([...one.keys(), ...other.keys()]),
];

/**
 * What differs between two sheets: each entry that only one of them has, and each one that they write
 * differently. The entries of each part of the file are paired by their names, so a renamed entry is
 * in the list twice. The parts stand in the order of the file.
 */
export function differencesOf(one: FileSheet, other: FileSheet): Difference[] {
  const [inOne, inOther] = [entriesOf(one), entriesOf(other)];
  const difference = (part: string, a?: Entry, b?: Entry): Difference[] => {
    const keys = a && b ? waysApart(a.content, b.content) : [[]];
    if (!keys.length) return [];
    const sheets = part === 'sheets' ? [sheetIn(a?.written), sheetIn(b?.written)] : [];
    const found = {
      part,
      name: (a ?? b)!.name,
      ...(a && { one: a.written }),
      ...(b && { other: b.written }),
      keys,
      ...(sheets[0] && sheets[1] && { inside: differencesOf(sheets[0], sheets[1]) }),
    };
    return [found as Difference];
  };
  const none = new Map<string, Entry[]>();
  const order = Object.keys(SHEET.keys);
  const parts = keysOfBoth(inOne, inOther).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return parts.flatMap((part) => {
    const [these, those] = [inOne.get(part) ?? none, inOther.get(part) ?? none];
    return keysOfBoth(these, those).flatMap((as) => {
      const [all, others] = [these.get(as) ?? [], those.get(as) ?? []];
      const count = Math.max(all.length, others.length);
      return Array.from({ length: count }, (_, i) => difference(part, all[i], others[i])).flat();
    });
  });
}
