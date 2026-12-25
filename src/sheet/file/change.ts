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

import type { Fix } from '../../expr/typing';
import { formatDisplay } from '../../units';
import { countStatements, type StatementPlace } from '../count';
import { GROUND, idSepProblem } from '../types';
import {
  appended,
  at,
  count,
  eachName,
  entryOf,
  isWithin,
  keysOf,
  listOf,
  namesIn,
  nodesOf,
  readsOf,
  sheetOf,
  stated,
  withEntry,
  withRenamed,
  type Entries,
  type Lists,
} from './entries';
import {
  factorText,
  fieldAt,
  fieldsOf,
  isDrainHeld,
  ownName,
  resultsOf,
  unitsIn,
  unitsOfNumber,
  widthFrom,
  withEquation,
  withExpression,
  withFieldNames,
  withLimits,
  withNamed,
  withNumber,
  withoutUnread,
  type TypedValue,
} from './fields';
import {
  FIND,
  refusedName,
  unreadableName,
  type FileCheck,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FilePlaced,
  type FileSheet,
  type FileSized,
} from './form';
import { nodeRead, reads, type NameKind } from './names';
import { canBeFound, outsideWords, tiedInputs, untiedInputs } from './outside';
import { readSheet } from './read';
import { lineReader } from './reads';
import { without } from './remove';
import type { EntryPath } from './text';
import { lengthTie, untied, widthTie, withLengthsTied, withWidths } from './ties';
import {
  componentField,
  factorField,
  freeName,
  limitField,
  namedValue,
  nodeField,
  readEquation,
  readRequirement,
  readTyped,
  turned,
  type Refused,
  type RequirementLine,
  type Typed,
  type TypedNumber,
} from './typed';

/** The file after a change, with the path of the entry that it is about. */
interface Made {
  readonly file: FileSheet;
  readonly path: EntryPath;
}

/** The file after a change, or why it is not made. A refusal can offer the change that is clearly meant
 *  instead, with the line that states it. */
export type Change = Made | (Refused & { readonly fixes?: readonly (Fix & Made)[] });

// ---------------------------------------------------------------------------------------------
// What is refused
// ---------------------------------------------------------------------------------------------

const GONE = { refused: 'This entry is no longer in the sheet.' };

/** Whether `path` goes through an entry that a list of the sheet doesn't have. */
const isGone = (file: FileSheet, path: EntryPath): boolean =>
  path.some((step, i) => typeof step === 'number' && at(file, path.slice(0, i + 1)) === undefined);

/** Why a requirement can't have a name. The report joins its name to others with these separators. */
function requirementProblem(name: string): string | undefined {
  const wrong = idSepProblem(name);
  return wrong && refusedName(name, wrong, name.replaceAll(wrong, '-'));
}

/** Whether a name stands for the reference node in a netlist, which reads `GND` as `gnd`. */
const isGround = (node: string): boolean => node.toLowerCase() === GROUND;
const SECOND_GROUND = `${GROUND} is the node at 0 V, and no other node can have its name.`;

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
      const problem = kind === 'requirement' ? requirementProblem(name) : unreadableName(name);
      if (problem && !old.includes(name)) return problem;
    }
  }
  const nodes = nodesOf(before);
  const added = [...nodesOf(after)].filter((node) => !nodes.has(node));
  if (added.some((node) => node !== GROUND && isGround(node))) return SECOND_GROUND;
  return added.map(unreadableName).find((problem) => problem !== undefined);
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
  const refused = nameProblem(before, after) ?? wrong?.message ?? lostInBlock(before, after);
  return refused === undefined ? { file: after, path } : { refused };
}

/** The change from `before` to `after`, with the limits that follow it, or why it is not made. */
function changed(before: FileSheet, after: FileSheet | Refused, path: EntryPath): Change {
  const next = 'refused' in after ? after : withLimits(before, after);
  return 'refused' in next ? next : accepted(before, next, path);
}

// ---------------------------------------------------------------------------------------------
// The changes
// ---------------------------------------------------------------------------------------------

/** Sets a key as it stands in the file, such as a label, the kind of a requirement or the node of a
 *  terminal. Without `value` the key goes. */
export const setKey = (file: FileSheet, path: EntryPath, value: unknown): Change =>
  isGone(file, path) ? GONE : changed(file, withEntry(file, path, value), path);

/**
 * Puts what a designer typed into the field at `path`: a number with a prefix and a unit, an expression,
 * or `find`, with which the tool finds the number. An empty text clears the field.
 *
 * A number gets a name in `params` (typed.ts). Where the field reads a value that has a name already,
 * the number goes there, so everything else that reads it follows. A field that is cleared first gets
 * a value of its own. `find` stands where the number would stand, and at a node that is fed from outside
 * it stands in `imposed` itself.
 *
 * A quantity of a transistor that is cleared is no longer stated, and neither is a required voltage. A
 * length that others take from this transistor stays theirs too, so it is open for all of them.
 *
 * An expression takes the place of the number in the field. The name of the number stays, as an
 * equation, where something else reads it, such as a transistor that is tied to this one. It also stays
 * for a component, because an equation can read `R1`, and for a number with a label or a note. A choice
 * that gets an expression is an equation too.
 */
export function typeValue(file: FileSheet, path: EntryPath, text: string): Change {
  if (isGone(file, path)) return GONE;
  const next = withTyped(file, path, text);
  const name = path[0] === 'params' && at(file, [...path.slice(0, 2), 'name']);
  const now = 'refused' in next ? undefined : entryOf(next, 'value', name);
  return changed(file, next, now?.[0] === 'equations' ? now : path);
}

const hasRange = (name: string): Refused => ({
  refused: `${name} has a range, so it takes a number. Remove the range first.`,
});

/** The keys of a value that say no more than what was typed in its field. */
const TYPED_KEYS: readonly string[] = ['name', 'owner', 'value', 'unit', 'displayUnit'];

/** Why the tool finds no spec: a supply, a load, a limit or a voltage that the design must reach. */
const IS_GIVEN: Refused = {
  refused: "This value is given, so the tool can't find it. Type a number.",
};
const MUST_COVER: Refused = { refused: 'It must work over a range, so type it.' };

const NOT_A_RATIO: Refused = { refused: 'The ratio must be above 0.' };

/** Whether a value is the factor of a width that a transistor takes from another one. */
const isRatio = (file: FileSheet, name: unknown): boolean =>
  listOf(file, 'transistors').some((t) => widthFrom(at(t, ['W']))?.times === name);

/** Why the tool can't find a value that stands outside the circuit, or undefined where it can. */
function notToFind(
  file: FileSheet,
  [list, key]: EntryPath,
  param?: FileParam,
): Refused | undefined {
  const { lines } = readSheet(file);
  const words = lines && outsideWords(file, lines);
  const word =
    list === 'imposed'
      ? words?.ofVoltage(String(key))
      : words?.ofElement(at(file, [list, key]) as FileElement);
  if (!word || !canBeFound(word)) return IS_GIVEN;
  return param && 'operatingRange' in param ? MUST_COVER : undefined;
}

/** The sheet with a typed text in the field at `path`, or why it can't be there. */
function withTyped(file: FileSheet, path: EntryPath, text: string): FileSheet | Refused {
  const field = fieldAt(file, path);
  if (!field) return withoutName(file, path, text);
  const [list, index, key] = path;
  if (list === 'transistors' && key === 'W' && widthFrom(at(file, path))) {
    // The factor of a width that was taken from another transistor goes with that width.
    const factor = ownName(file, path, field);
    if (factor !== undefined && !reads(text, factor))
      return withTyped(withoutUnread(withEntry(file, path, undefined), factor), path, text);
  }

  const definition = entryOf(file, 'value', at(file, path));
  const param = definition?.[0] === 'params' ? (at(file, definition) as FileParam) : undefined;
  const isMark = text.trim() === FIND;
  const units = param?.unit === undefined ? field : unitsIn(param);
  const typed: Exclude<Typed, TypedNumber> | TypedValue =
    text.trim() === '' ? {} : isMark ? { value: FIND } : readTyped(text, units);
  if ('refused' in typed) return typed;

  const isComponent = list === 'elements';
  const own = definition && ownName(file, path, field);
  if (list === 'imposed' && definition && own === undefined && !('value' in typed)) {
    // Without a number, the inputs of a pair stay one value. An expression that reads that value stands in
    // the field alone.
    const nodes = tiedNodes(file, String(index));
    const shared = String(at(file, path));
    const isRead = 'expression' in typed && reads(typed.expression, shared);
    if (nodes && !isRead) {
      const isRanged = param && ('range' in param || 'operatingRange' in param);
      if ('expression' in typed && isRanged) return hasRange(shared);
      return withTyped(withOwnVoltage(file, nodes), path, text);
    }
  }
  const isSpec = (param ?? field).owner === 'spec';
  if (isMark && (isSpec || list === 'imposed')) {
    const why = isComponent || list === 'imposed' ? notToFind(file, path, param) : IS_GIVEN;
    if (why) return why;
    if (!isComponent) return withoutUnread(withEntry(file, path, FIND), own);
    // The value of a component is a choice once the tool finds it.
    return param
      ? withEntry(file, definition!, { ...withNumber(param, { value: FIND }), owner: 'choice' })
      : withNamed(file, path, { ...field, owner: 'choice' }, { value: FIND });
  }
  const isKept =
    own !== undefined &&
    (isComponent ||
      readsOf(file, own) > 1 ||
      keysOf(param).some((key) => !TYPED_KEYS.includes(key)));

  // The transistors that take their length from this one still follow it when it holds no number.
  const isLength = list === 'transistors' && key === 'L' && !!param;
  const tied =
    isLength && lengthTie(file, index as number) === undefined
      ? withLengthsTied(file, index as number)
      : file;
  if ('expression' in typed && tied !== file) return withTyped(tied, path, text);

  if (!('expression' in typed)) {
    const isStatement = (list === 'transistors' && tied === file) || list === 'required';
    const isEmptied = isKept || isComponent || list === 'checks' || tied !== file;
    if (!('value' in typed) && (isStatement || !isEmptied)) {
      const next = withoutUnread(withEntry(file, path, undefined), own);
      return withFieldNames(next, [own]);
    }
    return param
      ? withEntry(file, definition!, withNumber(param, typed))
      : withNamed(file, path, field, typed);
  }

  const { expression } = typed;
  const isOther = own !== undefined && !reads(expression, own);
  if (isOther && param && ('range' in param || 'operatingRange' in param)) return hasRange(own);
  if (isOther && isKept) return withEquation(file, own, expression);
  if (isComponent && own === undefined) {
    const named = withNamed(file, path, field);
    return withEquation(named, String(at(named, path)), expression);
  }
  return withoutUnread(withEntry(file, path, expression), own);
}

/** The inputs that one value holds with this node, which comes first, or undefined where it is held alone. */
function tiedNodes(file: FileSheet, node: string): string[] | undefined {
  const { lines } = readSheet(file);
  const nodes = lines && tiedInputs(file, lines).find((tied) => tied.includes(node));
  return nodes && [node, ...nodes.filter((other) => other !== node)];
}

/** The sheet in which `nodes`, which one value holds, have a value of their own, with the name of the first
 *  one. It says what the earlier value says, also the range that the design must work over. */
function withOwnVoltage(file: FileSheet, nodes: readonly string[]): FileSheet {
  const [first] = nodes;
  const earlier = String(file.imposed![first]);
  const [list, i] = entryOf(file, 'value', earlier)!;
  const taken = new Set(namesIn(file, 'value').map(String));
  const entry = { ...listOf(file, list)[i], name: freeName(nodeField(first).name, taken) };
  const next = nodes.reduce(
    (sheet, node) => withEntry(sheet, ['imposed', node], entry.name),
    withEntry(file, [list, listOf(file, list).length], entry),
  );
  return withoutUnread(next, earlier);
}

/** The sheet with a typed text in a key whose number has no name: a number of a value or of its range,
 *  or an expression, such as that of an equation. */
function withoutName(file: FileSheet, path: EntryPath, text: string): FileSheet | Refused {
  const [list, index, key] = path;
  if (isDrainHeld(path)) return withDrainHeld(file, path, text);
  const param = path.slice(0, 2);
  const isChoice = list === 'params' && at(file, [list, index, 'owner']) === 'choice';
  const name = String(at(file, [list, index, 'name']));
  if (text.trim() === '') {
    // A choice that nothing reads and that has no number says nothing.
    const isUseless = isChoice && key === 'value' && readsOf(file, name) === 0;
    return withEntry(file, isUseless ? param : path, undefined);
  }
  if (text.trim() === FIND && list === 'params' && key === 'value') {
    const present = at(file, param) as FileParam;
    return present.owner === 'spec'
      ? IS_GIVEN
      : withEntry(file, param, withNumber(present, { value: FIND }));
  }
  const units = unitsOfNumber(file, path);
  const typed = units ? readTyped(text, units) : { expression: text.trim() };
  if ('refused' in typed) return typed;
  if ('expression' in typed) {
    const { expression } = typed;
    if (isChoice && key === 'value')
      return at(file, [list, index, 'range']) === undefined
        ? withEquation(file, name, expression)
        : hasRange(name);
    return list === 'equations' && key === 'expr'
      ? withExpression(file, param, expression)
      : withEntry(file, path, expression);
  }
  if (path[0] === 'params' && typed.value <= 0 && isRatio(file, at(file, [...param, 'name'])))
    return NOT_A_RATIO;
  const next = withEntry(file, path, typed.value);
  if (path[0] !== 'params') return next;
  const { value } = at(next, param) as { value?: number };
  const number = withNumber(at(next, param) as FileParam, { value, units: typed.units });
  if (path[2] !== 'operatingRange' || number.owner === 'spec')
    return withEntry(next, param, number);
  // A value that the design must work over is given, so the tool has no range to look for it in.
  const { range: _, ...given } = number;
  return withEntry(next, param, { ...given, owner: 'spec' });
}

/** The sheet in which a simplification holds V_DS at a typed value. V_DS is a size here, so a number loses
 *  its sign. Without a text, the simplification holds V_DS at V_GS. */
function withDrainHeld(file: FileSheet, path: EntryPath, text: string): FileSheet | Refused {
  const entry = path.slice(0, -1);
  const said = at(file, entry);
  const name = typeof said === 'string' ? said : at(said, ['name']);
  if (text.trim() === '') return withEntry(file, entry, name);
  const typed = readTyped(text, unitsOfNumber(file, path));
  if ('refused' in typed) return typed;
  const vds = 'value' in typed ? Math.abs(typed.value) : typed.expression;
  return withEntry(file, entry, { name, vds });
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
 * Removes an entry. An equation or a requirement that reads it stays, and waits for the designer. A
 * number that was typed in one of its fields goes with it, unless something else reads that number, such
 * as a transistor with the same length. The value of a component always goes. The copy of a sheet goes
 * with its last block.
 *
 * A transistor with the size of a removed one takes over what the designer typed for it
 * (`withoutTransistor`).
 */
export const remove = (file: FileSheet, path: EntryPath): Change =>
  at(file, path) === undefined ? GONE : changed(file, without(file, path), path.slice(0, -1));

/**
 * Puts what a designer typed into the factor of a width that a transistor takes from another one, such as
 * the 4 of `4*M6.W`. A number stands in the width itself. `find` stands in a value with a name, as in
 * `m_M5*M6.W`, because the range to look in belongs to it. A number then goes there too. Without a text the
 * two widths are equal.
 */
export function typeFactor(file: FileSheet, index: number, text: string): Change {
  const path = ['transistors', index, 'W'];
  const tie = widthTie(file, index);
  if (!tie) return GONE;
  const { of, times } = tie;
  const definition = entryOf(file, 'value', times);
  const param = definition?.[0] === 'params' ? (at(file, definition) as FileParam) : undefined;
  const factor = text.trim();
  const typed = factor === FIND ? { value: FIND } : readTyped(factor, unitsIn(param));
  if ('refused' in typed) return typed;
  if (param && 'value' in typed) return typeValue(file, [...definition!, 'value'], text);
  if ('value' in typed && Number(typed.value) <= 0) return NOT_A_RATIO;
  if (factor === FIND) {
    const field = factorField(String(at(file, ['transistors', index, 'name'])));
    const named = namedValue(field, FIND, new Set(namesIn(file, 'value').map(String)));
    return changed(
      file,
      withEntry(appended(file, 'params', named), path, `${named.name}*${of}.W`),
      path,
    );
  }
  const isOne = factor === '' || Number(factor) === 1;
  const width = isOne ? `${of}.W` : `${factorText(factor)}*${of}.W`;
  return changed(file, withTyped(file, path, width), path);
}

/** The statements of each conflict in the sheet. */
const conflictsIn = (file: FileSheet): (readonly StatementPlace[])[] => {
  const { lines } = readSheet(file);
  return lines ? countStatements(lines).tooMany.map(({ statements }) => statements) : [];
};

/**
 * Gives each transistor of `indices` that takes its sizes from another one sizes of its own (ties.ts).
 *
 * Without the tie, the circuit can already set what a transistor gets from the other one. The output of a
 * mirror has its gate voltage from the diode and its current from KCL, so its gm/ID would say the same
 * thing twice. Such a quantity stays out, and the width follows from the others.
 */
export function untie(file: FileSheet, indices: readonly number[]): Change {
  const before = conflictsIn(file).length;
  let next = untied(file, indices);
  for (const i of indices) {
    const own = at(file, ['transistors', i]) as Partial<FileSized> | undefined;
    const kept = ['L', 'W', ...keysOf(own)];
    /** What the transistor got from the other one, where it is part of a new conflict. */
    const twice = (): string | undefined => {
      const conflicts = conflictsIn(next);
      if (conflicts.length <= before) return undefined;
      return conflicts
        .flat()
        .find(
          ({ sheet, list, name, key }) =>
            !sheet && list === 'transistors' && name === own?.name && key && !kept.includes(key),
        )?.key;
    };
    for (let key = twice(); key; key = twice()) next = without(next, ['transistors', i, key]);
  }
  return changed(file, next, ['transistors']);
}

/** Gives each input a value of its own where one value holds `node` and the other inputs of its pair. Each
 *  one starts with the same number and the same range, so the design stays the one before. */
export function untieInputs(file: FileSheet, node: string): Change {
  const [, ...others] = tiedNodes(file, node) ?? [];
  if (!others.length) return GONE;
  const next = others.reduce((sheet, other) => withOwnVoltage(sheet, [other]), file);
  return changed(file, next, ['imposed', others[0]]);
}

/** Gives an input the value of the other one of its pair, so a designer moves both together. An input that
 *  one value already holds with `node` takes that value too. */
export function tieInputs(file: FileSheet, node: string): Change {
  const { lines } = readSheet(file);
  const untied = lines && untiedInputs(file, lines);
  const nodes = tiedNodes(file, node) ?? [node];
  const other = nodes.map((n) => untied?.get(n)).find((n) => n !== undefined);
  if (other === undefined) return GONE;
  const { [node]: own, [other]: shared } = file.imposed!;
  const next = nodes.reduce((sheet, n) => withEntry(sheet, ['imposed', n], shared), file);
  return changed(file, withoutUnread(next, String(own)), ['imposed', other]);
}

/** Gives each transistor that nothing sizes yet its width [m] of `widths`, by its name (ties.ts). */
export const takeWidths = (file: FileSheet, widths: Readonly<Record<string, number>>): Change =>
  changed(file, withWidths(file, widths), ['transistors']);

/**
 * Renames a value or an equation, a part or a node everywhere in the sheet, also in the expressions and
 * in the places on the canvas. A component and its value keep one name. The numbers that were typed in
 * the fields of what is renamed follow, so `gm_id_M1` becomes `gm_id_M5`.
 */
export function rename(file: FileSheet, kind: NameKind, from: string, to: string): Change {
  if (kind === 'node' && (from === GROUND || isGround(to))) return { refused: SECOND_GROUND };
  const path =
    kind === 'node' ? (nodesOf(file).has(from) ? [] : undefined) : entryOf(file, kind, from);
  if (!path) return { refused: `This sheet has no ${from}.` };
  if (from === to) return { file, path };
  const problem = unreadableName(to);
  if (problem) return { refused: problem };

  const isComponent =
    kind !== 'node' &&
    listOf(file, 'elements').some((e) => e.name === from && 'value' in e && e.value === from);
  const kinds: readonly NameKind[] = isComponent ? ['part', 'value'] : [kind];
  const names = {
    value: new Map<string, string>(),
    part: new Map<string, string>(),
    node: new Map<string, string>(),
  };
  for (const k of kinds) {
    if (k === 'node' ? nodesOf(file).has(to) : namesIn(file, k).includes(to))
      return { refused: TAKEN[k](to) };
    names[k].set(from, to);
  }
  // A typed number has the name of its field, and the field can have another name now.
  const taken = new Set([...namesIn(file, 'value').map(String), to]);
  const fields = fieldsOf(withRenamed(file, names));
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
  const next = ids.reduce<FileSheet>(
    (sheet, id, i) => {
      const name = names.value.get(String(id));
      return name === undefined || ids.includes(name)
        ? sheet
        : withEntry(sheet, ['checks', i, 'id'], name);
    },
    withRenamed(file, names),
  );
  return accepted(file, next, path);
}

/** The refusal of a line, with the change that is meant instead, if that one can be made. */
const refusedFor = (refused: string, fix: Fix, meant: Change): Change =>
  'refused' in meant ? { refused } : { refused, fixes: [{ ...fix, ...meant }] };

/** Where the sheet keeps the headroom that a line limits: of every transistor in saturation (`headroom`)
 *  or of one of them (`M9.headroom`). Undefined where the line is about another result, such as an
 *  equation of the designer with that name. */
function headroomPlace(file: FileSheet, lhs: string): EntryPath | Refused | undefined {
  if (lhs === 'headroom') return entryOf(file, 'value', lhs) ? undefined : [lhs];
  const [, name] = /^(\w+)\.headroom$/.exec(lhs) ?? [];
  if (name === undefined) return undefined;
  const part = entryOf(file, 'part', name);
  if (!part) return { refused: `This sheet has no ${name}.` };
  if (part[0] !== 'transistors') return undefined;
  return [...part, 'headroom'];
}

/**
 * Adds the requirement that a line states, such as `T0 >= 45 dB` (typed.ts), or puts it in place of the
 * requirement at `row`. A new one is critical. One that is replaced keeps its label, its kind and its
 * note, and its limit where only that is typed again.
 *
 * `headroom >= 50 mV` is the headroom of every transistor in saturation, and `M9.headroom` that of M9.
 * The sheet has a key for each of them, and `row` can be the path of such a key. A line with the headroom
 * on its right side, such as `2*V_t <= headroom`, is read from there.
 */
export function typeRequirement(file: FileSheet, line: string, row?: EntryPath): Change {
  const read = readRequirement(line);
  if ('refused' in read) return read;
  if (row && at(file, row) === undefined) return GONE;
  const { limit: right = '' } = read;
  const isTurned = !headroomPlace(file, read.lhs) && headroomPlace(file, right);
  const { lhs, op, limit = '' } = isTurned ? turned({ ...read, limit: right }) : read;
  const place = headroomPlace(file, lhs);
  if (place) return 'refused' in place ? place : typeHeadroom(file, place, { lhs, op, limit }, row);

  const isCheck = row?.[0] === 'checks';
  const base = row && !isCheck ? without(file, row) : file;
  const path = isCheck ? row : ['checks', listOf(file, 'checks').length];
  const present = (isCheck ? at(file, row) : { kind: kindAt(file, row) }) as Partial<FileCheck>;
  const rhs = [...path, 'rhs'];
  if (present.lhs === lhs && present.op === op) return typeValue(file, rhs, limit);

  // The limit of another result, or on its other side, is another value.
  const { units } = resultsOf(file)(lhs);
  if (limit === FIND) return IS_GIVEN;
  const typed: Exclude<Typed, TypedNumber> | TypedValue =
    limit === '' ? {} : readTyped(limit, units);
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
  const next = withoutUnread(withEntry(base, path, check), old);
  return changed(file, 'expression' in typed ? next : withNamed(next, rhs, field, typed), path);
}

/** Whether the requirement at `row` is critical or advisory. A new one is critical. */
const kindAt = (file: FileSheet, row: EntryPath = []): unknown =>
  at(file, [...row, 'kind']) ?? 'critical';

/** The change that a line about headroom makes at `place` (`headroomPlace`), or why it states none. */
function typeHeadroom(
  file: FileSheet,
  place: EntryPath,
  { lhs, op, limit }: Required<RequirementLine>,
  row?: EntryPath,
): Change {
  if (limit === '') return { refused: 'Write a limit, such as headroom >= 50 mV.' };
  const by = (path: EntryPath): Change => changed(file, withHeadroom(file, path, limit, row), path);
  const lineFor = (name: string): Fix => ({
    line: `${name} >= ${limit}`,
    use: `${name} >= ${limit}`,
  });
  const isLeast = op === '>=';

  const { name, placed } = at(file, place.slice(0, -1)) as Partial<FilePlaced>;
  if (placed !== undefined) {
    const refused = `${name} has the headroom of ${placed}. Write ${placed}.headroom.`;
    const first = entryOf(file, 'part', placed);
    return first && isLeast
      ? refusedFor(refused, lineFor(`${placed}.headroom`), by([...first, 'headroom']))
      : { refused };
  }
  return isLeast ? by(place) : refusedFor('Headroom needs a lower limit.', lineFor(lhs), by(place));
}

/** The sheet with a headroom at `place`, and without the requirement that its line replaces. A headroom
 *  that is there already stays critical or advisory. */
function withHeadroom(
  file: FileSheet,
  place: EntryPath,
  limit: string,
  row?: EntryPath,
): FileSheet | Refused {
  const typed = readTyped(limit, { unit: 'V' });
  if ('refused' in typed) return typed;
  const isOther = row !== undefined && !(isWithin(row, place) && row.length === place.length);
  const kind = kindAt(file, at(file, place) === undefined ? row : place);
  const min = 'expression' in typed ? typed.expression : typed.value;
  return withEntry(isOther ? without(file, row) : file, place, { min, kind });
}

/**
 * Adds the equation that a line states, such as `T0 = beta*A_ea`, or puts it in place of the equation at
 * `row`. A new one stands under the equation that reads it (`MissingName`), else at the end. A value that
 * is still open, such as that of R1, gets the equation in place of a number.
 *
 * A line at `row` with another name and the same expression renames the equation everywhere. With another
 * expression too it is another equation, so what reads the old name keeps it.
 *
 * A line with one number, such as `CL = 10 pF`, states a value and no equation.
 */
export function typeEquation(file: FileSheet, line: string, row?: EntryPath): Change {
  const read = readEquation(line);
  if ('refused' in read) return read;
  if (row && at(file, row) === undefined) return GONE;
  const { name, expr } = read;
  const refused = ofCircuit(file, name);
  if (refused) return { refused };
  const present = row && (at(file, row) as Partial<FileEquation>);
  if (present?.name !== undefined && present.name !== name && present.expr === expr)
    return rename(file, 'value', present.name, name);
  const replaced = row && withExpression(file, row, expr);
  if ('value' in readTyped(expr)) {
    const old = replaced && (at(replaced, row) as FileEquation);
    const rest = row ? withEntry(file, row, undefined) : file;
    return typeNumber(file, rest, name, expr, old);
  }
  if (replaced) return changed(file, withEntry(replaced, [...row, 'name'], name), row);
  const definition = entryOf(file, 'value', name);
  const isOpen =
    definition?.[0] === 'params' &&
    [undefined, FIND].includes(at(file, [...definition, 'value']) as string | undefined);
  const end = listOf(file, 'equations').length;
  if (isOpen) return changed(file, withEquation(file, name, expr), ['equations', end]);
  const place = lineReader(file).missing.find((m) => m.name === name);
  return add(file, 'equations', { name, expr }, place?.index ?? end);
}

/** Why no equation can define `name`: it belongs to the circuit, which has its own place for it. */
function ofCircuit(file: FileSheet, name: string): string | undefined {
  const read = nodeRead(name);
  if (read)
    return !nodesOf(file).has(read.node)
      ? `This sheet has no node ${read.node}.`
      : read.letter === 'V'
        ? 'Type the voltage at the node.'
        : 'The tool adds up the capacitance of a node.';
  const [part, quantity] = name.split('.');
  const list = entryOf(file, 'part', part)?.[0];
  if (list !== 'transistors' && list !== 'blocks') return undefined;
  if (quantity !== undefined) return `Type it in the row of ${part}.`;
  return `${name} is a ${list === 'blocks' ? 'block' : 'transistor'}.`;
}

/** Puts the name `to` in place of a name that nothing defines, everywhere that the sheet reads it. */
export function replaceMissing(file: FileSheet, name: string, to: string): Change {
  if (entryOf(file, 'value', name)) return { refused: TAKEN.value(name) };
  return changed(file, withRenamed(file, { value: new Map([[name, to]]) }), []);
}

/**
 * The change from `file` to `rest` with a number as the value `name`. `rest` is the sheet without the
 * equation `old`, which the number replaces. A component of that name gets the number. A value that has
 * a number already keeps it, because a line adds a value and its field changes it.
 */
function typeNumber(
  file: FileSheet,
  rest: FileSheet,
  name: string,
  text: string,
  { name: was, label, unit, note }: Partial<FileEquation> = {},
): Change {
  const i = listOf(rest, 'elements').findIndex((e) => e.name === name && 'value' in e);
  const component = rest.elements?.[i] as FileElement | undefined;
  const field = component && componentField(component);
  const isOwn = component?.value === name;
  let next = rest;
  if (!entryOf(rest, 'value', name) && (isOwn || !component)) {
    const units = { unit: (was === name ? unit : undefined) ?? field?.unit };
    const value = { name, label, owner: field?.owner ?? 'choice', ...units, note };
    next = appended(rest, 'params', stated(Object.entries(value)) as unknown as FileParam);
  }
  const definition = entryOf(next, 'value', name);
  if (definition?.[0] === 'equations') return { refused: TAKEN.value(name) };

  const path = isOwn || !definition ? ['elements', i, 'value'] : [...definition, 'value'];
  const by = definition ?? entryOf(next, 'value', at(next, path));
  const entry = by && at(next, by);
  const present = by ? (at(entry, ['value']) ?? at(entry, ['expr'])) : at(next, path);
  const typed = changed(file, withTyped(next, path, text), path);
  if (present === undefined || present === FIND) return typed;
  const { unit: of, displayUnit } = by ? unitsIn(entry) : field!;
  const shown =
    typeof present === 'number' ? formatDisplay(present, of, displayUnit, false, true) : present;
  const fix = { line: `${name} = ${text}`, use: text };
  return refusedFor(`${name} is ${String(shown)} already.`, fix, typed);
}
