// Changes to a sheet file, one for each thing that a designer does: type a value, add or remove a part,
// rename. Each function gives a new file and leaves the one it was given as it is, so the earlier file
// undoes the change. Labels, notes, metadata and the order of the entries stay.
//
// A change that would make the file wrong gives the reason and no file. The reader of the file finds
// what is wrong with a key. Beside it, only the names are checked here, because the reader leaves two
// entries with one name to validation. A sheet that is not finished is not wrong: an equation can read
// a name that nothing defines yet, and it can hold a mistake.
//
// An entry has the same path here as in a finding of the reader, such as ['transistors', 2, 'gm_id'].
// A path holds for one file only, because a later change can move the entry. So each change gives the
// path of its entry in the new file.
//
// Pure; zero DOM.

import { LOGIC_WORDS } from '../../expr';
import { namespaceUnit } from '../../namespace';
import { GROUND, IDENTIFIER, PROVIDE_SEP, idSepProblem, isObject, splitProvide } from '../types';
import {
  QUANTITIES,
  reservedName,
  withTexts,
  type FileBlock,
  type FileCheck,
  type FileCopy,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FileSpec,
  type FileSheet,
  type FileTransistor,
  type FileUnsupported,
} from './form';
import { nodeOfVoltage, reads, withJoinedNames, withReads, type NameKind } from './names';
import { readSheet } from './read';
import { rescaled, scaleOf, scaleOfUnit, type Scale } from './scale';
import type { EntryPath } from './text';
import {
  componentField,
  freeName,
  limitField,
  namedValue,
  nodeField,
  quantityField,
  readEquation,
  readRequirement,
  readTyped,
  type Field,
  type Typed,
  type TypedNumber,
  type UnitOf,
} from './typed';

/** The file after a change, with the path of the entry that it is about, or why it is not made. */
export type Change =
  { readonly file: FileSheet; readonly path: EntryPath } | { readonly refused: string };

/** The lists of a sheet, with what each one holds. */
interface Lists {
  params: FileParam;
  blocks: FileBlock;
  transistors: FileTransistor;
  elements: FileElement | FileUnsupported;
  equations: FileEquation;
  checks: FileCheck;
  sheets: FileCopy;
}

// ---------------------------------------------------------------------------------------------
// The file as data
// ---------------------------------------------------------------------------------------------

/** The entries of a list, each at its index. A damaged entry has no keys. */
const listOf = <K extends keyof Lists>(file: FileSheet, key: K): Partial<Lists[K]>[] => {
  const list: unknown = file[key];
  return (Array.isArray(list) ? list.map((x: unknown) => (isObject(x) ? x : {})) : []) as Partial<
    Lists[K]
  >[];
};

const keysOf = (value: unknown): string[] => (isObject(value) ? Object.keys(value) : []);

/** An object of the entries that hold something. */
const stated = (entries: readonly (readonly [string, unknown])[]): Record<string, unknown> =>
  Object.fromEntries(entries.filter(([, held]) => held !== undefined));

const at = (value: unknown, path: EntryPath): unknown =>
  path.reduce<unknown>(
    (v, step) =>
      (Array.isArray(v) || isObject(v)) && Object.hasOwn(v, step)
        ? (v as Record<string | number, unknown>)[step]
        : undefined,
    value,
  );

/** Whether the first steps of `path` are those of `start`. */
const isWithin = (path: EntryPath, start: EntryPath): boolean =>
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

const withEntry = (file: FileSheet, path: EntryPath, to: unknown): FileSheet =>
  (put(file, path, to) ?? {}) as FileSheet;

const appended = <K extends keyof Lists>(file: FileSheet, key: K, entry: Lists[K]): FileSheet =>
  withEntry(file, [key, listOf(file, key).length], entry);

// ---------------------------------------------------------------------------------------------
// The names
// ---------------------------------------------------------------------------------------------

/** Shows each name in a sheet to `see`. The metadata can name what the sheet no longer has. */
function eachName(
  { metadata: _, ...file }: FileSheet,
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

function nodesOf(file: FileSheet): Set<string> {
  const nodes = new Set<string>();
  eachName(file, (name, of) => void (of === 'node' && nodes.add(name)));
  return nodes;
}

/** What has a name of its own in a sheet, and the lists that hold it. */
const LISTS_OF = {
  value: ['params', 'equations'],
  part: ['transistors', 'elements', 'blocks'],
  requirement: ['checks'],
} as const satisfies Record<string, readonly (keyof Lists)[]>;
type Entries = keyof typeof LISTS_OF;

/** The name of an entry. A requirement has it in `id`, which is the drain current of a transistor. */
const nameOf = (kind: Entries, entry: { name?: unknown; id?: unknown }): unknown =>
  kind === 'requirement' ? entry.id : entry.name;

const namesIn = (file: FileSheet, kind: Entries): unknown[] =>
  LISTS_OF[kind].flatMap((list) => listOf(file, list).map((entry) => nameOf(kind, entry)));

/** Where a sheet has the entry with a name. */
function entryOf(file: FileSheet, kind: Entries, name: unknown): [keyof Lists, number] | undefined {
  if (typeof name !== 'string') return undefined;
  for (const list of LISTS_OF[kind]) {
    const i = listOf(file, list).findIndex((entry) => nameOf(kind, entry) === name);
    if (i >= 0) return [list, i];
  }
  return undefined;
}

const count = (names: readonly unknown[], name: string): number =>
  names.filter((x) => x === name).length;

/** How many places of a sheet read a value, without the entry that defines it. */
function readsOf(file: FileSheet, value: string): number {
  let found = 0;
  eachName(file, (name, of) => void (of === 'value' && name === value && found++));
  return found - count(namesIn(file, 'value'), value);
}

const isLegal = (name: string): boolean =>
  IDENTIFIER.test(name) && !name.includes(PROVIDE_SEP) && !LOGIC_WORDS.has(name);

// ---------------------------------------------------------------------------------------------
// What is refused
// ---------------------------------------------------------------------------------------------

const GONE = { refused: 'This entry is no longer in the sheet.' };

/** Whether `path` goes through an entry that a list of the sheet doesn't have. */
const isGone = (file: FileSheet, path: EntryPath): boolean =>
  path.some((step, i) => typeof step === 'number' && at(file, path.slice(0, i + 1)) === undefined);

const illegal = (name: string): string =>
  LOGIC_WORDS.has(name)
    ? reservedName(name)
    : `${name} can't be a name. Use letters, digits and single _, and start with a letter.`;

const TAKEN: Readonly<Record<Entries | 'node', (name: string) => string>> = {
  value: (name) => `${name} is defined already.`,
  part: (name) => `${name} is a part of the circuit already.`,
  node: (name) => `${name} is a node already, and this would join the two.`,
  requirement: (name) => `There is a requirement ${name} already.`,
};

/** What is wrong with a name that a change brings into the sheet. */
function nameProblem(before: FileSheet, after: FileSheet): string | undefined {
  for (const kind of ['value', 'part', 'requirement'] as const) {
    const old = namesIn(before, kind);
    const now = namesIn(after, kind);
    for (const name of now) {
      if (typeof name !== 'string') continue;
      if (count(now, name) > Math.max(1, count(old, name))) return TAKEN[kind](name);
      const isRight = kind === 'requirement' ? !idSepProblem(name) : isLegal(name);
      if (!isRight && !old.includes(name)) return illegal(name);
    }
  }
  const nodes = nodesOf(before);
  const wrong = [...nodesOf(after)].find((node) => !nodes.has(node) && !isLegal(node));
  return wrong === undefined ? undefined : illegal(wrong);
}

/** The sheet that a block is. A second copy of a block is the sheet of the first one. */
function sheetOf(file: FileSheet, { ref, placed }: Partial<FileBlock>): FileSheet | undefined {
  const name = ref ?? listOf(file, 'blocks').find((b) => b.name === placed)?.ref;
  const sheet = listOf(file, 'sheets').find((copy) => copy.name === name)?.sheet;
  return isObject(sheet) ? sheet : undefined;
}

/** What the sheet around a block can name in it. */
const offers = (sheet: FileSheet): ReadonlySet<unknown> =>
  new Set<unknown>([
    ...namesIn(sheet, 'value'),
    ...namesIn(sheet, 'part'),
    ...[sheet.ports, sheet.provides].flatMap((list: unknown) => (Array.isArray(list) ? list : [])),
  ]);

/** Why a changed copy of a sheet doesn't fit its block: this sheet reads a name of the block that the
 *  copy no longer has. */
function lostInBlock(before: FileSheet, after: FileSheet): string | undefined {
  for (const block of listOf(after, 'blocks')) {
    const old = sheetOf(before, block);
    const now = sheetOf(after, block);
    if (!old || !now || old === now) continue;
    const read = [block.params, block.ports, block.devices].flatMap(keysOf);
    eachName(after, (part, of, quantity) => {
      if (of === 'part' && part === block.name && quantity)
        read.push(quantity.slice(1), quantity.split('.')[1]);
    });
    const [known, kept] = [offers(old), offers(now)];
    const lost = read.find((name) => known.has(name) && !kept.has(name));
    if (lost) return `This sheet uses ${lost} of ${block.name}, so ${lost} has to stay there.`;
  }
  return undefined;
}

/** The change from `before` to `after`, or the reason why `after` is wrong where `before` is not. */
function accepted(before: FileSheet, after: FileSheet, path: EntryPath): Change {
  if (path[0] === 'sheets' && path.length > 3)
    return { refused: 'Change the sheet of a block by itself, and then put it into this one.' };
  const known = readSheet(before).findings;
  const found = readSheet(after).findings;
  const messages = new Set(known.map((f) => f.message));
  const wrong = found.find(
    (f) => !messages.has(f.message) && (found.length > known.length || isWithin(f.path, path)),
  );
  const refused = wrong?.message ?? nameProblem(before, after) ?? lostInBlock(before, after);
  return refused === undefined ? { file: after, path } : { refused };
}

// ---------------------------------------------------------------------------------------------
// The fields
// ---------------------------------------------------------------------------------------------

/** The units that an entry states. */
function unitsIn(entry: unknown): UnitOf {
  const [unit, displayUnit] = ['unit', 'displayUnit'].map((key) => at(entry, [key]));
  return {
    unit: typeof unit === 'string' ? unit : undefined,
    displayUnit: typeof displayUnit === 'string' ? displayUnit : undefined,
  };
}

/** What is known of the result of an expression: the units that the sheet states for it, and its scale.
 *  The scale is undefined while the expression reads a name that nothing defines. */
interface Result {
  readonly units: UnitOf;
  readonly scale?: Scale;
}

/** What is known of the result of each expression in the names of a sheet. A name leads to the equation
 *  that defines it, also in the sheet of a block. */
function resultsOf(file: FileSheet): (expr: unknown) => Result {
  const known = new Map<string, Result>();

  const ofPart = (part: string, rest: string): Result => {
    const block = listOf(file, 'blocks').find((b) => b.name === part);
    const sheet = block && sheetOf(file, block);
    if (sheet) return resultsOf(sheet)(rest);
    const unit = namespaceUnit(rest);
    return unit === undefined ? { units: {} } : { units: { unit }, scale: scaleOfUnit(unit) };
  };
  const ofExpression = (expr: string): Result => {
    if (nodeOfVoltage(expr)) return { units: { unit: 'V' }, scale: 'plain' };
    const scale = scaleOf(expr, (name) => ofName(name).scale);
    return { units: scale === undefined || scale === 'plain' ? {} : { unit: scale }, scale };
  };
  const ofEntry = (entry: unknown): Result => {
    const units = unitsIn(entry);
    const by = at(entry, ['expr']) ?? at(entry, ['value']);
    const found: Result = typeof by === 'string' ? ofExpression(by) : { units, scale: 'plain' };
    // An expression such as `dB(x)` says more of its result than a unit beside it.
    return units.unit === undefined || scaleOfUnit(found.units.unit) !== 'plain'
      ? found
      : { units, scale: scaleOfUnit(units.unit) };
  };
  const ofName = (name: string): Result => {
    const inPart = splitProvide(name);
    if (inPart) return ofPart(...inPart);
    const definition = entryOf(file, 'value', name);
    if (!definition) return { units: {} };
    const found = known.get(name);
    if (found) return found;
    // A value that depends on itself has no scale that is known.
    known.set(name, { units: {} });
    const result = ofEntry(at(file, definition));
    known.set(name, result);
    return result;
  };
  return (expr) => {
    if (typeof expr !== 'string') return { units: {}, scale: 'plain' };
    const name = withJoinedNames(expr.trim());
    return IDENTIFIER.test(name) ? ofName(name) : ofExpression(expr);
  };
}

/** The field for a number that gets a name, or undefined where `path` leads to another key. */
function fieldAt(file: FileSheet, path: EntryPath): Field | undefined {
  const [list, i, key, name] = path;
  if (path.length === 2 && list === 'imposed') return nodeField(String(i));
  if (path.length === 2 && list === 'required')
    return nodeField(nodeOfVoltage(String(i)) ?? 'required');
  const entry = at(file, path.slice(0, 2));
  if (!isObject(entry) || typeof i !== 'number') return undefined;
  if (list === 'blocks' && key === 'params' && path.length === 4) {
    const sheet = sheetOf(file, entry as Partial<FileBlock>);
    const param = sheet && listOf(sheet, 'params').find((p) => p.name === name);
    return { ...quantityField(String(entry.name), String(name)), ...unitsIn(param) };
  }
  if (path.length !== 3) return undefined;
  if (list === 'transistors' && QUANTITIES.includes(String(key)))
    return quantityField(String(entry.name), String(key));
  if (list === 'elements' && key === 'value')
    return componentField(entry as unknown as FileElement);
  if (list === 'checks' && key === 'rhs') {
    const { lhs, op } = entry as unknown as FileCheck;
    return limitField(String(lhs), op, resultsOf(file)(lhs).units);
  }
  return undefined;
}

/** Each field of a sheet that states something, with its path. */
function fieldsOf(file: FileSheet): { path: EntryPath; field: Field }[] {
  const paths = [
    ...(['transistors', 'elements', 'checks'] as const).flatMap((list) =>
      listOf(file, list).flatMap((entry, i) => keysOf(entry).map((key) => [list, i, key])),
    ),
    ...(['imposed', 'required'] as const).flatMap((map) =>
      keysOf(file[map]).map((node) => [map, node]),
    ),
    ...listOf(file, 'blocks').flatMap((block, i) =>
      keysOf(block.params).map((name) => ['blocks', i, 'params', name]),
    ),
  ];
  return paths.flatMap((path) => {
    const field = fieldAt(file, path);
    return field ? [{ path, field }] : [];
  });
}

/**
 * The name in the field at `path`, if it is the one that a number typed there gets. A name that the
 * designer chose is none, and neither is that of another field, to which this one is tied.
 */
function ownName(file: FileSheet, path: EntryPath, field: Field): string | undefined {
  const name = at(file, path);
  if (typeof name !== 'string') return undefined;
  if (name === field.name) return name;
  const isNumbered = name.startsWith(field.name) && /^_\d+$/.test(name.slice(field.name.length));
  return isNumbered && !fieldsOf(file).some((f) => f.field.name === name) ? name : undefined;
}

/** The sheet without the typed number `name`, if nothing reads it any more. */
function withoutUnread(file: FileSheet, name: string | undefined): FileSheet {
  const definition = entryOf(file, 'value', name);
  return definition && readsOf(file, name!) === 0 ? withEntry(file, definition, undefined) : file;
}

/** The sheet with a value of its own in the field at `path`. Without `value` it is open. */
function withNamed(
  file: FileSheet,
  path: EntryPath,
  field: Field,
  { value, units }: Partial<TypedNumber> = {},
): FileSheet {
  const definition = entryOf(file, 'value', ownName(file, path, field));
  const { label, note } = (definition ? at(file, definition) : {}) as Partial<FileParam>;
  const rest = definition ? withEntry(file, definition, undefined) : file;
  const taken = new Set(namesIn(rest, 'value').map(String));
  const named = namedValue({ ...field, ...units }, value, taken);
  const entry = stated(Object.entries({ ...named, label, note })) as unknown as FileParam;
  return withEntry(appended(rest, 'params', entry), path, named.name);
}

/** The value with another number, or open. What the tool found for it no longer counts. */
const withNumber = (param: FileParam, { value, units }: Partial<TypedNumber>): FileParam =>
  stated(Object.entries({ ...param, ...units, value, found: undefined })) as unknown as FileParam;

/** The sheet with the equation `name = expr` in place of the value or the equation `name`. */
function withEquation(file: FileSheet, name: string, expr: string): FileSheet {
  const definition = entryOf(file, 'value', name);
  if (definition?.[0] === 'equations') return withEntry(file, [...definition, 'expr'], expr);
  const { label, unit, note } = (definition ? at(file, definition) : {}) as Partial<FileParam>;
  const equation = stated(Object.entries({ name, label, expr, unit, note }));
  return appended(
    definition ? withEntry(file, definition, undefined) : file,
    'equations',
    equation as unknown as FileEquation,
  );
}

/** The keys of a value that say no more than what was typed in its field. */
const TYPED_KEYS: readonly string[] = ['name', 'owner', 'value', 'unit', 'displayUnit', 'found'];

/** The unit of a number that has no name of its own, or undefined for a key that holds no number. */
function unitsOfNumber(file: FileSheet, path: EntryPath): UnitOf | undefined {
  const key = path[path.length - 1];
  if (path[path.length - 2] === 'headroom' && key === 'min') return { unit: 'V' };
  if (path[0] === 'checks' && key === 'tolPct') return {};
  const isEnd = path.length === 4 && ['range', 'operatingRange'].includes(String(path[2]));
  if (path[0] !== 'params' || !(isEnd || path[2] === 'value')) return undefined;
  return unitsIn(at(file, path.slice(0, 2)));
}

/** The numbers of a value on another scale, or undefined where one of them has no number there. */
function onScale(param: FileParam, from: string, to: string): FileParam | undefined {
  const { value, operatingRange, ...rest } = param as Partial<FileSpec>;
  const numbers = [value, operatingRange?.min, operatingRange?.max].map((x) =>
    typeof x === 'number' ? rescaled(x, from, to) : x,
  );
  if (numbers.some((x) => x !== undefined && !Number.isFinite(x))) return undefined;
  const [is, min, max] = numbers;
  const units: UnitOf =
    from === 'dB' ? { unit: to, displayUnit: 'dB' } : { unit: to, displayUnit: undefined };
  return stated(
    Object.entries({
      ...rest,
      ...units,
      value: is,
      operatingRange: operatingRange && stated(Object.entries({ min, max })),
    }),
  ) as unknown as FileParam;
}

/**
 * The sheet after a change, with each typed limit on the scale of its result, or why a limit has no
 * number there. A designer can type `T0 >= 45 dB` before `T0 = dB(x)`, or make a ratio of T0 later. The
 * limit is 45 dB each time. A limit that the designer named stays, and so do an expression and a limit
 * that something else reads, because its number would change there too.
 */
function withLimits(before: FileSheet, after: FileSheet): FileSheet | { refused: string } {
  const was = resultsOf(before);
  const is = resultsOf(after);
  let next = after;
  for (const [i, { lhs }] of listOf(after, 'checks').entries()) {
    const old = was(lhs);
    const { units, scale } = is(lhs);
    if (scale === undefined || scale === old.scale) continue;
    const path = ['checks', i, 'rhs'];
    const field = fieldAt(after, path);
    const name = field && ownName(after, path, field);
    const place = entryOf(after, 'value', name);
    if (place?.[0] !== 'params' || readsOf(after, name!) > 1) continue;
    const limit = at(next, place) as FileParam;
    if (typeof limit.value === 'string') continue;
    // A limit without a unit was typed for the result as it was.
    const from = unitsIn(limit).unit ?? (old.scale && (old.units.unit ?? '1'));
    const to = scale === 'plain' ? (units.unit ?? 'V/V') : scale;
    if (from === undefined || rescaled(1, from, to) === undefined) continue;
    const other = onScale(limit, from, to);
    if (!other)
      return { refused: `The limit of ${String(lhs)} has no value in ${to}. Change it first.` };
    next = withEntry(next, place, other);
  }
  return next;
}

/** The change from `before` to `after`, with the limits that follow it, or why it is not made. */
function changed(before: FileSheet, after: FileSheet, path: EntryPath): Change {
  const next = withLimits(before, after);
  return 'refused' in next ? next : accepted(before, next, path);
}

/** The equation with another expression. A unit that says the scale of the old one goes with it. */
function withExpression(file: FileSheet, path: EntryPath, expr: string): FileSheet {
  const present = at(file, path) as FileEquation;
  const next = withEntry(file, [...path, 'expr'], expr);
  const { unit } = unitsIn(present);
  if (scaleOfUnit(unit) === 'plain') return next;
  const results = resultsOf(file);
  const scale = (x: unknown): Scale | undefined =>
    scaleOf(String(x), (name) => results(name).scale);
  return scale(present.expr) === unit && scale(expr) !== unit
    ? withEntry(next, [...path, 'unit'], undefined)
    : next;
}

// ---------------------------------------------------------------------------------------------
// The changes
// ---------------------------------------------------------------------------------------------

/** Sets a key as it stands in the file, such as a label, the kind of a requirement or the node of a
 *  terminal. Without `value` the key goes. */
export const setKey = (file: FileSheet, path: EntryPath, value: unknown): Change =>
  isGone(file, path) ? GONE : changed(file, withEntry(file, path, value), path);

/**
 * Puts what a designer typed into the field at `path`: a number with a prefix and a unit, or an
 * expression. An empty text clears the field.
 *
 * A number gets a name in `params` (typed.ts). Where the field reads a value that has a name already,
 * the number goes there, so everything else that reads it follows. A field that is cleared first gets
 * a value of its own.
 *
 * An expression takes the place of the number in the field. The name of the number stays, as an
 * equation, where something else reads it, such as a transistor that is tied to this one. It also stays
 * for a component, because an equation can read `R1`, and for a number with a label or a note.
 */
export function typeValue(file: FileSheet, path: EntryPath, text: string): Change {
  if (isGone(file, path)) return GONE;
  const field = fieldAt(file, path);
  if (!field) return typeWithoutName(file, path, text);

  const definition = entryOf(file, 'value', at(file, path));
  const param = definition?.[0] === 'params' ? (at(file, definition) as FileParam) : undefined;
  const typed: Typed | Partial<TypedNumber> =
    text.trim() === '' ? {} : readTyped(text, param?.unit === undefined ? field : unitsIn(param));
  if ('refused' in typed) return typed;

  const isComponent = path[0] === 'elements';
  const own = definition && ownName(file, path, field);
  const isKept =
    own !== undefined &&
    (isComponent ||
      readsOf(file, own) > 1 ||
      keysOf(param).some((key) => !TYPED_KEYS.includes(key)));

  if (!('expression' in typed)) {
    const isCleared = !('value' in typed) && !isKept && !isComponent && path[0] !== 'checks';
    const next = isCleared
      ? withoutUnread(withEntry(file, path, undefined), own)
      : param
        ? withEntry(file, definition!, withNumber(param, typed))
        : withNamed(file, path, field, typed);
    return changed(file, next, path);
  }

  const { expression } = typed;
  const isOther = own !== undefined && !reads(expression, own);
  if (isOther && param && ('range' in param || 'operatingRange' in param))
    return { refused: `${own} has a range, so it takes a number. Remove the range first.` };
  if (isOther && isKept) return changed(file, withEquation(file, own, expression), path);
  if (isComponent && own === undefined) {
    const named = withNamed(file, path, field);
    return changed(file, withEquation(named, String(at(named, path)), expression), path);
  }
  return changed(file, withoutUnread(withEntry(file, path, expression), own), path);
}

/** Puts what a designer typed into a key whose number has no name: a number of a value or of its range,
 *  or an expression, such as that of an equation. */
function typeWithoutName(file: FileSheet, path: EntryPath, text: string): Change {
  if (text.trim() === '') return setKey(file, path, undefined);
  const units = unitsOfNumber(file, path);
  const typed = units ? readTyped(text, units) : { expression: text.trim() };
  if ('refused' in typed) return typed;
  if ('expression' in typed) {
    const { expression } = typed;
    return path[0] === 'equations' && path[2] === 'expr'
      ? changed(file, withExpression(file, path.slice(0, 2), expression), path)
      : setKey(file, path, expression);
  }
  const next = withEntry(file, path, typed.value);
  if (path[0] !== 'params') return changed(file, next, path);
  const param = path.slice(0, 2);
  const { value } = at(next, param) as { value?: number };
  const number = withNumber(at(next, param) as FileParam, { value, units: typed.units });
  return changed(file, withEntry(next, param, number), path);
}

/** Adds an entry to a list, at its end or before the entry `index`. A number in a field of it gets a
 *  name, and a component without a value gets an open one. */
export function add<K extends keyof Lists>(
  file: FileSheet,
  list: K,
  entry: K extends 'elements' ? Lists[K] | Omit<FileElement, 'value'> : Lists[K],
  index = listOf(file, list).length,
): Change {
  const present: unknown = file[list];
  const entries: unknown[] = Array.isArray(present) ? [...(present as unknown[])] : [];
  entries.splice(index, 0, entry);
  const path = [list, index];
  let next = withEntry(file, [list], entries);
  if (list === 'elements' && !('value' in entry || 'nodes' in entry))
    next = withNamed(next, [...path, 'value'], componentField(entry as FileElement));
  for (const { path: way, field } of fieldsOf(next)) {
    const value = at(next, way);
    if (isWithin(way, path) && typeof value === 'number')
      next = withNamed(next, way, field, { value });
  }
  return changed(file, next, path);
}

/**
 * Removes an entry. What reads it stays, and waits for the designer. A number that was typed in one of
 * its fields goes with it, unless something else reads that number, such as a transistor with the same
 * length. The value of a component always goes. The copy of a sheet goes with its last block.
 */
export function remove(file: FileSheet, path: EntryPath): Change {
  if (at(file, path) === undefined) return GONE;
  let next = withEntry(file, path, undefined);
  for (const { path: way, field } of fieldsOf(file)) {
    if (!isWithin(way, path)) continue;
    const own = ownName(file, way, field);
    const value = path[0] === 'elements' ? entryOf(next, 'value', own) : undefined;
    next = value ? withEntry(next, value, undefined) : withoutUnread(next, own);
  }
  if (path[0] === 'blocks') {
    const uses = (sheet: FileSheet, name: unknown): boolean =>
      listOf(sheet, 'blocks').some((block) => block.ref === name);
    const copies = listOf(next, 'sheets');
    const kept = copies.filter(({ name }) => !uses(file, name) || uses(next, name));
    if (kept.length < copies.length)
      next = withEntry(next, ['sheets'], kept.length ? kept : undefined);
  }
  return changed(file, next, path.slice(0, -1));
}

/**
 * Renames a value or an equation, a part or a node everywhere in the sheet, also in the expressions and
 * in the places on the canvas. A component and its value keep one name. The numbers that were typed in
 * the fields of what is renamed follow, so `gm_id_M1` becomes `gm_id_M5`.
 */
export function rename(file: FileSheet, kind: NameKind, from: string, to: string): Change {
  if (kind === 'node' && [from, to].includes(GROUND))
    return { refused: `${GROUND} is the node at 0 V, and no other node can have its name.` };
  const path =
    kind === 'node' ? (nodesOf(file).has(from) ? [] : undefined) : entryOf(file, kind, from);
  if (!path) return { refused: `This sheet has no ${from}.` };
  if (from === to) return { file, path };
  if (!isLegal(to)) return { refused: illegal(to) };

  const isComponent =
    kind !== 'node' &&
    listOf(file, 'elements').some((e) => e.name === from && 'value' in e && e.value === from);
  const kinds: readonly NameKind[] = isComponent ? ['part', 'value'] : [kind];
  const names: Readonly<Record<NameKind, Map<string, string>>> = {
    value: new Map(),
    part: new Map(),
    node: new Map(),
  };
  for (const k of kinds) {
    if (k === 'node' ? nodesOf(file).has(to) : namesIn(file, k).includes(to))
      return { refused: TAKEN[k](to) };
    names[k].set(from, to);
  }
  const renamed = (): FileSheet =>
    withTexts(file, (text, of) =>
      of === 'expression'
        ? withReads(text, (name, k) => names[k].get(name) ?? name)
        : (names[of].get(text) ?? text),
    );

  // A typed number has the name of its field, and the field can have another name now.
  const taken = new Set([...namesIn(file, 'value').map(String), to]);
  const fields = fieldsOf(renamed());
  for (const [i, { path: way, field }] of fieldsOf(file).entries()) {
    const own = ownName(file, way, field);
    const wanted = fields[i].field.name;
    if (!entryOf(file, 'value', own) || wanted === field.name || names.value.has(own!)) continue;
    const name = freeName(wanted, taken);
    names.value.set(own!, name);
    taken.add(name);
  }
  // A requirement that was typed on a line has the name of its limit.
  const ids = namesIn(file, 'requirement');
  const next = ids.reduce<FileSheet>((sheet, id, i) => {
    const name = names.value.get(String(id));
    return name === undefined || ids.includes(name)
      ? sheet
      : withEntry(sheet, ['checks', i, 'id'], name);
  }, renamed());
  return accepted(file, next, path);
}

/**
 * Adds the requirement that a line states, such as `T0 >= 45 dB` (typed.ts), or puts it in place of the
 * requirement `index`. A new one is critical. One that is replaced keeps its label, its kind and its
 * note, and its limit where only that is typed again.
 */
export function typeRequirement(file: FileSheet, line: string, index?: number): Change {
  const read = readRequirement(line);
  if ('refused' in read) return read;
  const { lhs, op, limit = '' } = read;
  const path = ['checks', index ?? listOf(file, 'checks').length];
  if (index !== undefined && isGone(file, path)) return GONE;
  const present = (at(file, path) ?? { kind: 'critical' }) as Partial<FileCheck>;
  const rhs = [...path, 'rhs'];
  if (present.lhs === lhs && present.op === op) return typeValue(file, rhs, limit);

  // The limit of another result, or on its other side, is another value.
  const { units } = resultsOf(file)(lhs);
  const typed: Typed | Partial<TypedNumber> = limit === '' ? {} : readTyped(limit, units);
  if ('refused' in typed) return typed;
  const oldField = fieldAt(file, rhs);
  const old = oldField && ownName(file, rhs, oldField);
  const field = limitField(lhs, op, units);
  const ids = namesIn(file, 'requirement').map(String);
  const id =
    present.id === undefined || present.id === old
      ? freeName(field.name, new Set(ids))
      : present.id;
  const { displayUnit, tolPct, ...kept } = present;
  const check = stated(
    Object.entries({
      ...kept,
      id,
      lhs,
      op,
      rhs: 'expression' in typed ? typed.expression : 0,
      displayUnit: present.lhs === lhs ? displayUnit : undefined,
      tolPct: op === '==' ? tolPct : undefined,
    }),
  );
  const next = withoutUnread(withEntry(file, path, check), old);
  return changed(file, 'expression' in typed ? next : withNamed(next, rhs, field, typed), path);
}

/** Adds the equation that a line states, such as `T0 = beta*A_ea`, or puts it in place of the equation
 *  `index`. What reads the old name of that equation stays as it is. A value that is still open, such
 *  as that of R1, gets the equation in place of a number. */
export function typeEquation(file: FileSheet, line: string, index?: number): Change {
  const read = readEquation(line);
  if ('refused' in read) return read;
  const { name, expr } = read;
  if (index !== undefined) {
    const path = ['equations', index];
    if (isGone(file, path)) return GONE;
    const next = withExpression(file, path, expr);
    return changed(file, withEntry(next, [...path, 'name'], name), path);
  }
  const definition = entryOf(file, 'value', name);
  const isOpen = definition?.[0] === 'params' && at(file, [...definition, 'value']) === undefined;
  const next = isOpen
    ? withEquation(file, name, expr)
    : appended(file, 'equations', { name, expr });
  return changed(file, next, ['equations', listOf(file, 'equations').length]);
}
