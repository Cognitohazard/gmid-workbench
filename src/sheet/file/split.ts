// A sheet file that has numbers, taken apart into a sheet without numbers and the design that holds them.
//
// Two steps do it, for the sheet and for the sheet of each block. The first one takes out each number, with
// everything else that belongs to a design. The second one leaves out each name that is in the sheet only
// because the tool needed one for a typed number, such as `gm_id_M1`. The number then stands at the address
// of its field, `M1.gm_id`.
//
// Pure; zero DOM.

import { FINGER } from '../lines';
import { FILE_VERSION, PATH_SEP, isObject } from '../types';
import { addressAt, blockIn, insideOf, numberOf, targetIn, wordsOf } from './address';
import { at, entryOf, keysOf, listOf, readsOf, stated, withEntry } from './entries';
import { RATIO, fieldsOf, ownName } from './fields';
import {
  FIND,
  type DesignRequirement,
  type DesignValue,
  type FileBlock,
  type FileDesign,
  type FileHeadroom,
  type FileParam,
  type FileSheet,
  type FileSimplification,
} from './form';
import { short } from './held';
import { reads } from './names';
import type { EntryPath } from './text';
import { sheetFinger, type Field } from './typed';

/** Something in a sheet that belongs to a design. */
export interface Moved {
  /** The way to it in the sheet. */
  readonly path: EntryPath;
  /** The way to it in the design of the sheet that has it. */
  readonly to: EntryPath;
  readonly held: unknown;
  /** What stays in its place: null for a node whose number the design gives. */
  readonly stays?: null;
}

/** The fields that a typed number can stand in, with a finger width for the whole sheet. */
const fieldsIn = (file: FileSheet): { path: EntryPath; field: Field }[] => [
  ...fieldsOf(file),
  ...(file[FINGER] === undefined ? [] : [{ path: [FINGER], field: sheetFinger }]),
];

/** Everything in a sheet that belongs to a design, without the sheets of its blocks. */
function movedFrom(file: FileSheet): Moved[] {
  const moved: Moved[] = [];
  const move = (path: EntryPath, to: EntryPath, as?: unknown, stays?: null): void => {
    const held = as ?? at(file, path);
    if (held !== undefined) moved.push({ path, to, held, ...(stays === null ? { stays } : {}) });
  };
  const fields = fieldsIn(file);
  /** Whether a part of the circuit has the value. The tool finds any other one in each design. */
  const isOfPart = (name: string): boolean =>
    fields.some(
      ({ path }) =>
        path[0] !== 'required' && path[0] !== 'checks' && reads(String(at(file, path)), name),
    );

  listOf(file, 'params').forEach(({ name, value }, i) => {
    if (typeof name !== 'string') return;
    const [path, to] = [
      ['params', i],
      ['values', name],
    ];
    for (const end of ['min', 'max']) {
      const way = ['operatingRange', end];
      const number = numberOf(at(file, [...path, ...way]));
      if (number !== undefined) move([...path, ...way], [...to, ...way], number);
    }
    const number = numberOf(value);
    // What the sheet calculates, or lets the tool find in each design, stays there with its range.
    if (value === FIND ? !isOfPart(name) : number === undefined && value !== undefined) return;
    move([...path, 'value'], [...to, 'value'], number);
    move([...path, 'range'], [...to, 'range']);
  });
  for (const { path } of fields) {
    const [list, i] = path;
    const number = numberOf(at(file, path));
    const address = addressAt(file, path);
    if (list === FINGER) {
      if (number !== undefined || at(file, path) === FIND) move(path, [FINGER], number);
    } else if (number === undefined) continue;
    else if (list === 'imposed' || list === 'required') {
      move(path, ['values', address, 'value'], number, null);
      // The number is what the value comes to, so the design types it and nothing is left to find.
      const of = entryOf(file, 'value', address);
      if (of?.[0] === 'params' && at(file, [...of, 'value']) === FIND)
        move([...of, 'value'], ['values', address, 'value'], number);
    } else if (list !== 'checks') move(path, ['values', address, 'value'], number);
    // A result that is compared with 0 has no limit that a designer types.
    else if (number !== 0)
      move(path, ['requirements', String(at(file, [list, i, 'id'])), 'limit'], number);
  }
  listOf(file, 'checks').forEach(({ id }, i) =>
    move(['checks', i, 'sigmas'], ['requirements', String(id), 'sigmas']),
  );

  /** What holds for a part, or for the whole sheet at an empty address. */
  const moveOwn = (path: EntryPath, address: string, held: object): void => {
    const { headroom, simplifications: list } = held as Partial<FileSheet>;
    const min = numberOf(headroom?.min);
    if (min !== undefined) move([...path, 'headroom'], ['headroom', address], { ...headroom, min });
    const vdsOf = (s: FileSimplification): unknown => (isObject(s) ? s.vds : undefined);
    if (Array.isArray(list) && list.every((s) => !vdsOf(s) || numberOf(vdsOf(s)) !== undefined)) {
      const plain = list.map((s) => (vdsOf(s) ? { ...(s as object), vds: numberOf(vdsOf(s)) } : s));
      move([...path, 'simplifications'], ['simplifications', address], plain);
    }
  };
  moveOwn([], '', file);
  for (const list of ['transistors', 'blocks'] as const)
    listOf(file, list).forEach((part, i) => {
      const name = String(part.name);
      moveOwn([list, i], name, part);
      move([list, i, 'device'], ['tables', name]);
      if (list === 'blocks')
        for (const way of keysOf(at(part, ['devices'])))
          move([list, i, 'devices', way], ['tables', `${name}${PATH_SEP}${way}`]);
    });
  for (const key of ['sigmas', 'goal', 'found'] as const) move([key], [key]);
  move(['metadata', 'sweeps'], ['metadata', 'sweeps']);
  return moved;
}

/** Everything in a sheet and in the sheets of its blocks that belongs to a design. */
export const movedOf = (file: FileSheet): Moved[] => [
  ...movedFrom(file),
  ...listOf(file, 'sheets').flatMap(({ sheet }, i) =>
    isObject(sheet)
      ? movedOf(sheet).map((m) => ({ ...m, path: ['sheets', i, 'sheet', ...m.path] }))
      : [],
  ),
];

/** The sheet without what belongs to a design. */
export const withoutMoved = (file: FileSheet, moved: readonly Moved[]): FileSheet =>
  moved.reduce((sheet, { path, stays }) => withEntry(sheet, path, stays), file);

/** The keys of a design whose words in a sentence are others. */
const WORDS: Readonly<Record<string, string>> = {
  ...{ operatingRange: 'operating range', tables: 'table', [FINGER]: 'finger width' },
  ...{ sigmas: 'number of sigmas', found: 'list of found values' },
};

/** Why something of a design can't stay in a sheet that has one. */
export function movedText({ to: [key, address = '', part], held }: Moved): string {
  const [of, isWhole] = [String(address), address === ''];
  const what = ((): string => {
    if (key === 'values' && part === 'value')
      return `${wordsOf(of)} is ${held === FIND ? 'marked with find' : 'a number'}`;
    if (key === 'requirements' && part === 'limit') return `The limit of ${of} is a number`;
    const says =
      key === 'values' || key === 'requirements'
        ? `${WORDS[String(part)] ?? String(part)} of ${wordsOf(of)}`
        : `${WORDS[String(key)] ?? String(key)}${isWhole ? '' : ` of ${of}`}`;
    return `The ${says} ${says.startsWith('simplifications') ? 'are' : 'is'} in the sheet`;
  })();
  return `${what}, and this sheet has a design. Move it to the design.`;
}

// ---------------------------------------------------------------------------------------------
// The two parts
// ---------------------------------------------------------------------------------------------

/** A design while it is made: each value and each requirement as an entry, and what holds for a part by the
 *  address of the part. */
interface Loose extends Omit<
  FileDesign,
  'values' | 'requirements' | 'headroom' | 'simplifications'
> {
  values?: Record<string, DesignValue>;
  requirements?: Record<string, DesignRequirement>;
  headroom?: Record<string, FileHeadroom>;
  simplifications?: Record<string, FileSimplification[]>;
}

/** A sheet without numbers, what its design has, and the address of each value whose name is gone. */
interface Parted {
  readonly sheet: FileSheet;
  readonly design: Partial<Loose>;
  readonly unnamed: ReadonlyMap<string, string>;
}

/** An object with other keys, or without those that get none. */
const withKeys = <T>(
  held: Readonly<Record<string, T>> | undefined,
  to: (key: string) => string | undefined,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(held ?? {}).flatMap(([key, value]) => {
      const next = to(key);
      return next === undefined ? [] : [[next, value]];
    }),
  );

/** The names of a sheet that the tool made for the number in a field that nothing else reads, with the path
 *  of the field. */
function madeNames(sheet: FileSheet, design: Partial<Loose>): Map<string, EntryPath> {
  const made = new Map<string, EntryPath>();
  for (const { path, field } of fieldsIn(sheet)) {
    const name = path[0] === FINGER ? sheet[FINGER] : ownName(sheet, path, field);
    if (typeof name !== 'string' || at(sheet, path) !== name || readsOf(sheet, name) !== 1)
      continue;
    const definition = entryOf(sheet, 'value', name);
    if (definition?.[0] !== 'params') continue;
    const param = at(sheet, definition) as FileParam;
    // The requirement says that its limit is in decibels, so a result without a unit is a ratio.
    const isRatio = path[0] === 'checks' && param.unit === RATIO && param.displayUnit === 'dB';
    const isUnit = param.unit === field.unit || (field.unit === undefined && isRatio);
    const isSame = param.owner === field.owner && isUnit;
    if (!isSame || param.value !== undefined || (param as { range?: object }).range) continue;
    // A limit and the finger width of a sheet are a number and nothing else in a design.
    const isBare = path[0] === 'checks' || path[0] === FINGER;
    const { value: _, ...others } = design.values?.[name] ?? {};
    if (isBare && (param.label ?? param.note ?? Object.keys(others)[0]) !== undefined) continue;
    if (!at(param, ['operatingRange'])) made.set(name, path);
  }
  return made;
}

/** The parts without the names that only a typed number has. */
function withoutMade({ sheet, design }: Omit<Parted, 'unnamed'>): Parted {
  const made = madeNames(sheet, design);
  const unnamed = new Map([...made].map(([name, path]) => [name, addressAt(sheet, path)]));
  const values = { ...design.values };
  const requirements = { ...design.requirements };
  let left = sheet;
  let Wf = design.Wf;
  for (const [name, path] of made) {
    const [list, i] = path;
    const { note, displayUnit } = at(sheet, entryOf(sheet, 'value', name)!) as FileParam;
    const held = stated(Object.entries({ ...values[name], note })) as DesignValue;
    delete values[name];
    if (list === FINGER) Wf = held.value as number;
    else if (list === 'checks') {
      const id = String(at(sheet, [list, i, 'id']));
      if (held.value !== undefined)
        requirements[id] = { limit: held.value as number, ...requirements[id] };
      if (displayUnit !== undefined && at(sheet, [list, i, 'displayUnit']) === undefined)
        left = withEntry(left, [list, i, 'displayUnit'], displayUnit);
    } else if (Object.keys(held).length) values[unnamed.get(name)!] = held;
    left = withEntry(left, path, list === 'imposed' || list === 'required' ? null : undefined);
  }
  for (const name of made.keys()) left = withEntry(left, entryOf(left, 'value', name)!, undefined);

  const addressOf = (name: string): string => unnamed.get(name) ?? name;
  const { goal, found, metadata } = design;
  const sweeps = metadata?.sweeps;
  return {
    sheet: left,
    unnamed,
    design: {
      ...{ ...design, values, requirements },
      ...(Wf === undefined ? {} : { Wf }),
      ...(isObject(goal)
        ? { goal: mapped(goal, (of) => addressOf(String(of))) as typeof goal }
        : {}),
      ...(found ? { found: { ...found, values: withKeys(found.values, addressOf) } } : {}),
      ...(isObject(sweeps)
        ? { metadata: { ...metadata, sweeps: withKeys(sweeps, addressOf) } }
        : {}),
    },
  };
}

const mapped = (held: object, to: (value: unknown) => unknown): object =>
  Object.fromEntries(Object.entries(held).map(([key, value]) => [key, to(value)]));

/** A block of an earlier file. `device` is the table of its transistors that have none of their own, and
 *  `devices` has the table of single ones by the path to each: `ref`, or `X.ref` for one in its block X. */
export interface EarlierBlock extends FileBlock {
  device?: string;
  devices?: Record<string, string>;
}

/** The device of each transistor of a file that names one, by the address of the transistor. An entry of a
 *  sheet further out goes before one further in, and a block gives its device to each transistor in it that
 *  has none. */
function tablesOf(
  file: FileSheet,
  given: ReadonlyMap<string, string> = new Map(),
  around?: string,
  isBlock = false,
): [string, string][] {
  const isThere = ({ placed, testbench }: { placed?: unknown; testbench?: boolean }): boolean =>
    placed === undefined && !(isBlock && testbench);
  const text = (held: unknown): string | undefined => (typeof held === 'string' ? held : undefined);
  return [
    ...listOf(file, 'transistors').flatMap((t): [string, string][] => {
      const device = given.get(String(t.name)) ?? text(at(t, ['device'])) ?? around;
      return isThere(t) && device !== undefined ? [[String(t.name), device]] : [];
    }),
    ...(listOf(file, 'blocks') as Partial<EarlierBlock>[]).flatMap((b) => {
      const prefix = `${String(b.name)}${PATH_SEP}`;
      const inner = at(file, ['sheets', copyOf(file, b.ref), 'sheet']);
      if (!isThere(b) || !isObject(inner)) return [];
      const outer = [...given].flatMap(([way, device]): [string, string][] =>
        way.startsWith(prefix) ? [[way.slice(prefix.length), device]] : [],
      );
      const own = Object.entries(b.devices ?? {});
      const device = given.get(String(b.name)) ?? b.device ?? around;
      const inside = tablesOf(
        inner as unknown as FileSheet,
        new Map([...own, ...outer]),
        device,
        true,
      );
      return inside.map(([way, held]): [string, string] => [prefix + way, held]);
    }),
  ];
}

/** The index of the copy that a block names. */
const copyOf = (file: FileSheet, ref: string | undefined): number =>
  listOf(file, 'sheets').findIndex(({ name }) => ref !== undefined && name === ref);

/** Whether a sheet that is used as a block still has what an address names. The sheet around it does not see
 *  the test bench, and what only the test bench reads is nothing there. */
function isSeen(view: FileSheet, address: string): boolean {
  const to = targetIn(view, address, true);
  if (!to || 'refused' in to) return false;
  if ('block' in to) {
    const inner = insideOf(view, to.block);
    return !!inner && isSeen(inner, to.rest);
  }
  const [list, i] = to.path;
  if (list === 'params') return readsOf(view, address) > 0;
  return list !== 'required' || Object.hasOwn(view.required ?? {}, String(i));
}

/** Whether a sheet that is used as a block has the requirement, the transistor or the block. */
function isThere(view: FileSheet, kind: 'requirement' | 'part', address: string): boolean {
  if (entryOf(view, kind, address)) return true;
  const inside = blockIn(view, address);
  const inner = inside && insideOf(view, inside.block);
  return !!inner && isThere(inner, kind, inside.rest);
}

/** The two parts of a sheet. The design has what the sheets of the blocks had, for each place of a block. */
function partsOf(file: FileSheet): Parted {
  const moved = movedFrom(file);
  let sheet = withoutMoved(file, moved);
  let design = moved.reduce<unknown>(
    (held, { to, held: x }) => withEntry(held as FileSheet, to, x),
    {},
  ) as Partial<Loose>;
  const copies = listOf(file, 'sheets').map((copy) =>
    isObject(copy.sheet) ? partsOf(copy.sheet) : undefined,
  );
  copies.forEach((parts, i) => {
    if (parts) sheet = withEntry(sheet, ['sheets', i, 'sheet'], parts.sheet);
  });

  listOf(file, 'blocks').forEach((block, i) => {
    const parts = copies[copyOf(file, block.ref)];
    if (!parts) return;
    const { unnamed, design: own } = parts;
    const prefix = `${String(block.name)}${PATH_SEP}`;
    const inner = (name: string): string => unnamed.get(name) ?? name;
    const outer = (key: string): string =>
      key.startsWith(prefix) ? prefix + inner(key.slice(prefix.length)) : key;
    const ties = at(sheet, ['blocks', i, 'params']);
    if (isObject(ties)) sheet = withEntry(sheet, ['blocks', i, 'params'], withKeys(ties, inner));
    const values = withKeys(design.values, outer);

    // What the sheet around a block gives goes before the number in the sheet of the block.
    const given = new Set(keysOf(block.params).map(inner));
    const view = insideOf(sheet, i)!;
    const part = (address: string): string | undefined =>
      address === ''
        ? String(block.name)
        : isThere(view, 'part', address)
          ? prefix + address
          : undefined;
    const { simplifications = {}, headroom } = own;
    const both = [design.simplifications?.[String(block.name)], simplifications['']];
    const declared = [
      ...new Map(both.flatMap((x) => x ?? []).map((s) => [JSON.stringify(s), s])).values(),
    ];
    design = {
      ...design,
      values: {
        ...withKeys(own.values, (address) =>
          given.has(address) || !isSeen(view, address) ? undefined : prefix + address,
        ),
        ...(own.Wf === undefined ? {} : { [prefix + FINGER]: { value: own.Wf } }),
        ...values,
      },
      requirements: {
        ...design.requirements,
        ...withKeys(own.requirements, (id) =>
          isThere(view, 'requirement', id) ? prefix + id : undefined,
        ),
      },
      headroom: { ...design.headroom, ...withKeys(headroom, part) },
      simplifications: {
        ...design.simplifications,
        ...withKeys(simplifications, part),
        ...(declared.length ? { [String(block.name)]: declared } : {}),
      },
    };
  });
  return withoutMade({ sheet, design });
}

/** What holds for a part, or the one thing that holds for the whole design. */
const byPart = (held: object | undefined): unknown => (held ? short(held, '') : undefined);

/**
 * Takes a sheet file apart into a sheet without numbers and its first design. `name` is the name of the sheet
 * that the design gives. The numbers in the sheet of a block go to the design, for each place of the block
 * that doesn't get them from the sheet around it.
 */
export function split(
  file: FileSheet,
  name = file.title,
): { readonly sheet: FileSheet; readonly design: FileDesign } {
  const { sheet, design } = partsOf(file);
  const tables = Object.fromEntries(tablesOf(file));
  const parts = {
    ...{ formatVersion: FILE_VERSION, title: file.title, sheet: name },
    values: mapped(design.values ?? {}, (held) => short(held as object, 'value')),
    requirements: mapped(design.requirements ?? {}, (held) => short(held as object, 'limit')),
    ...{ tables, Wf: design.Wf },
    headroom: byPart(design.headroom),
    simplifications: byPart(design.simplifications),
    ...{ sigmas: design.sigmas, goal: design.goal, found: design.found, metadata: design.metadata },
  };
  const isStated = (held: unknown): boolean => !isObject(held) || Object.keys(held).length > 0;
  const held = Object.entries(parts).filter(([, x]) => isStated(x));
  return { sheet, design: stated(held) as unknown as FileDesign };
}
