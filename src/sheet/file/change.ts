// Changes to a sheet and its design, one for each thing that a designer does: type a value, add or remove a
// part, rename. A number goes to the design, and a name, a tie or an expression goes to the sheet. Each
// function gives a new pair and leaves the one it was given as it is, so the earlier pair undoes the change.
// Labels, notes, metadata and the order of the entries stay.
//
// A change that would make the file wrong gives the reason and no pair. The reader of the file finds
// what is wrong with a key. Beside it, only the names are checked here, because the reader leaves two
// entries with one name to validation. A sheet that is not finished is not wrong: an equation can read
// a name that nothing defines yet, and it can hold a mistake.
//
// An entry has the same path here as in a finding of the reader, such as ['transistors', 2, 'gm_id'].
// A path holds for one sheet only, because a later change can move the entry. So each change gives the
// path of its entry in the new sheet.
//
// Pure; zero DOM.

import type { Fix } from '../../expr/typing';
import { formatDisplay } from '../../units';
import { countStatements, type StatementPlace } from '../count';
import { GROUND, idSepProblem, isObject, PATH_SEP, type CheckOp } from '../types';
import { addressAt, fieldPath, limitOf, numberOf, wordsOf } from './address';
import { choicesOf } from './choices';
import {
  appended,
  at,
  count,
  eachName,
  entryOf,
  inNewNames,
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
  isFinger,
  ownName,
  isDrainHeld,
  resultsOf,
  unitsIn,
  unitsOfNumber,
  widthFrom,
  withEquation,
  withExpression,
} from './fields';
import {
  BOTH_WAYS,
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
import {
  heldAt,
  isOfPart,
  readdressed,
  requirementAt,
  withHeld,
  withRequirement,
  withTable,
} from './held';
import { withLimits } from './limits';
import { nodeOfVoltage, nodeRead, nodeVoltage, reads, type NameKind } from './names';
import { canBeFound, leadOf, outsideWords, tiedInputs, untiedInputs } from './outside';
import {
  filled,
  fitted,
  inDesign,
  inSheet,
  named,
  ofPart,
  saysMore,
  statedAt,
  withNumber,
  withParam,
  withPart,
  withoutUnread,
  withSuppliesFitted,
  type Pair,
} from './pair';
import { withFingersKept } from './keptfingers';
import { fingerToFind, readSheet } from './read';
import { lineReader } from './reads';
import { factorIn, without, withoutFollowers, withoutStatement } from './remove';
import type { EntryPath } from './text';
import { lengthTie, untied, widthTie, withLengthsTied, withWidths } from './ties';
import {
  componentField,
  factorField,
  freeName,
  isNamedAfter,
  limitField,
  readEquation,
  readRequirement,
  readTolerance,
  readTyped,
  turned,
  type Field,
  type Refused,
  type RequirementLine,
  type Typed,
} from './typed';

/** The pair after a change, with the path of the entry that it is about. */
interface Made {
  readonly pair: Pair;
  readonly path: EntryPath;
}

/** The pair after a change, or why it is not made. A refusal can offer the change that is clearly meant
 *  instead, with the line that states it. */
export type Change = Made | (Refused & { readonly fixes?: readonly (Fix & Made)[] });

// ---------------------------------------------------------------------------------------------
// What is refused
// ---------------------------------------------------------------------------------------------

const GONE = { refused: 'This entry is no longer in the sheet.' };

/** Whether `path` goes through an entry that a list of the sheet doesn't have. */
const isGone = (pair: Pair, path: EntryPath): boolean => {
  const file = filled(pair);
  return path.some(
    (step, i) => typeof step === 'number' && at(file, path.slice(0, i + 1)) === undefined,
  );
};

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
    const read = [block.params, block.ports].flatMap(keysOf);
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
function accepted(before: Pair, after: Pair, path: EntryPath): Change {
  if (path[0] === 'sheets' && path.length > 3)
    return { refused: 'Change the sheet of a block by itself, and then put it into this one.' };
  const sheet = withSuppliesFitted(before.sheet, after.sheet);
  const pair = { sheet, design: fitted(after.design, before.sheet, sheet) };
  const [known, found] = [before, pair].map((p) => readSheet(p.sheet, p.design).findings);
  const messages = new Set(known.map((f) => f.message));
  const address = fieldAt(after.sheet, path) && addressAt(after.sheet, path);
  const isHere = (f: (typeof found)[number]): boolean =>
    f.inDesign ? f.path[1] === address : isWithin(f.path, path);
  const wrong = found.find(
    (f) => !messages.has(f.message) && (found.length > known.length || isHere(f)),
  );
  const refused =
    nameProblem(before.sheet, sheet) ?? wrong?.message ?? lostInBlock(before.sheet, sheet);
  return refused === undefined ? { pair, path } : { refused };
}

/** The change from `before` to `after`, with the limits that follow it, or why it is not made. */
export function changed(before: Pair, after: Pair | Refused, path: EntryPath): Change {
  const next = 'refused' in after ? after : withLimits(before, after);
  return 'refused' in next ? next : accepted(before, next, path);
}

// ---------------------------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------------------------

/** Gives each transistor at `ways` one table, such as `bias.ref` for one in a block. Without `table`, the
 *  tool takes one of the type of each transistor. */
export function setTable(pair: Pair, ways: readonly string[], table: string): Change {
  const paths = ways.map((way) => entryOf(pair.sheet, 'part', way.split(PATH_SEP)[0]));
  const path = paths.at(-1);
  if (!path || paths.includes(undefined)) return GONE;
  const design = ways.reduce((next, way) => withTable(next, way, table || undefined), pair.design);
  return changed(pair, { ...pair, design }, path);
}

/** Sets a key as it stands in the file, such as a label, the kind of a requirement or the node of a
 *  terminal. Without `value` the key goes. A design says for itself whether a requirement is critical, and it
 *  holds the headroom, the simplifications and the title that it has with its sheet. */
export function setKey(pair: Pair, path: EntryPath, value: unknown): Change {
  if (isGone(pair, path)) return GONE;
  const { sheet, design } = pair;
  const [list, i, key] = path;
  const own = path.findIndex((step) => step === 'headroom' || step === 'simplifications');
  if (own >= 0) {
    const [part, rest] = [path.slice(0, own), path.slice(own + 1)];
    const which = path[own] as 'headroom' | 'simplifications';
    const next = at(
      withEntry({ held: ofPart(pair, which, part) } as never, ['held', ...rest], value),
      ['held'],
    );
    return changed(pair, withPart(pair, which, part, next as never), path);
  }
  if (list === 'checks' && key === 'kind') {
    const id = String(at(sheet, [list, i, 'id']));
    const kind = value === at(sheet, path) ? undefined : (value as FileCheck['kind']);
    return changed(pair, { sheet, design: withRequirement(design, id, { kind }) }, path);
  }
  if (list === 'checks' && key === 'id' && typeof value === 'string') {
    const [was, is] = [String(at(sheet, path)), value].map(limitOf);
    const renamed = readdressed(design, (address) => (address === was ? is : address));
    return changed(pair, inSheet({ sheet, design: renamed }, path, value), path);
  }
  if (path.length === 1 && list === 'title' && typeof value === 'string')
    return changed(pair, withTitle(pair, value), path);
  return changed(pair, inSheet(pair, path, value), path);
}

/** The region that a transistor of the sheet must be in. A second placement has the one of the first. */
export function regionOf(sheet: FileSheet, name: string): NonNullable<FileSized['region']> {
  const entry = (of: string) =>
    at(sheet, entryOf(sheet, 'part', of) ?? []) as Partial<FileSized & FilePlaced> | undefined;
  const t = entry(name);
  return (t?.placed === undefined ? t : entry(t.placed))?.region ?? 'saturation';
}

/** Marks a transistor to conduct both ways, or takes the mark away. A current turns round only in triode, so a
 *  transistor that must be in saturation must be in triode then. A second placement keeps the region of the first. */
export function setBothWays(pair: Pair, name: string, isMarked: boolean): Change {
  const path = entryOf(pair.sheet, 'part', name);
  if (!path) return GONE;
  const marked = inSheet(pair, [...path, BOTH_WAYS], isMarked || undefined);
  const isSaturated =
    regionOf(pair.sheet, name) === 'saturation' &&
    at(pair.sheet, [...path, 'placed']) === undefined;
  const next = isMarked && isSaturated ? inSheet(marked, [...path, 'region'], 'triode') : marked;
  return changed(pair, next, path);
}

/** Exchanges the drain and the source of a transistor. */
export function swapEnds(pair: Pair, name: string): Change {
  const path = entryOf(pair.sheet, 'part', name);
  if (!path) return GONE;
  const [d, s] = ['d', 's'].map((end) => at(pair.sheet, [...path, end]));
  return changed(pair, inSheet(inSheet(pair, [...path, 'd'], s), [...path, 's'], d), path);
}

/** The pair with another title. The design has the one of its sheet until it gets one of its own. A sheet of
 *  a library keeps the name that it has there. */
const withTitle = ({ sheet, design }: Pair, title: string): Pair => {
  const isSame = design.title === sheet.title;
  return {
    sheet: { ...sheet, title },
    design: {
      ...design,
      ...(isSame ? { title } : {}),
      ...(design.sheet === sheet.title ? { sheet: title } : {}),
    },
  };
};

// ---------------------------------------------------------------------------------------------
// A field
// ---------------------------------------------------------------------------------------------

/**
 * Puts what a designer typed into the field at `path`: a number with a prefix and a unit, an expression,
 * or `find`, with which the tool finds the number. An empty text clears the field.
 *
 * A number goes to the design. Where the sheet has the name of a value in the field, it is the number of that
 * value, so everything else that reads the value follows. Where the sheet has an expression or a tie, the
 * number takes its place. A field that is cleared loses its number, or else its expression.
 *
 * An expression goes to the sheet, and the number of the field goes. The name of a value stays, as an
 * equation, where something else reads it, such as a transistor that is tied to this one. It also stays for a
 * value with a label or a note. A choice that gets an expression is an equation too.
 */
export function typeValue(pair: Pair, path: EntryPath, text: string): Change {
  if (isGone(pair, path)) return GONE;
  const next = withTyped(pair, path, text);
  const name = path[0] === 'params' && at(pair.sheet, [...path.slice(0, 2), 'name']);
  const now = 'refused' in next ? undefined : entryOf(next.sheet, 'value', name);
  return changed(pair, next, now?.[0] === 'equations' ? now : path);
}

const hasRange = (name: string): Refused => ({
  refused: `${name} has a range, so it takes a number. Remove the range first.`,
});

/** Why the tool finds no spec: a supply, a load, a limit or a voltage that the design must reach. */
const IS_GIVEN: Refused = {
  refused: "This value is given, so the tool can't find it. Type a number.",
};
const MUST_COVER: Refused = { refused: 'It must work over a range, so type it.' };

const NOT_A_RATIO: Refused = { refused: 'The ratio must be above 0.' };

/** Why no expression stands in a range that the tool searches: it is in the design, which has only numbers. */
const NUMBER_ALONE: Refused = {
  refused: 'The tool searches in this range, so each end is a number. Type a number.',
};

/** Whether a number can't be that of a value, because the value is the factor of a width that a transistor
 *  takes from another one. */
const isNoRatio = (file: FileSheet, param: FileParam | undefined, value: number): boolean =>
  !!param &&
  value <= 0 &&
  listOf(file, 'transistors').some((t) => widthFrom(at(t, ['W']))?.times === param.name);

/** Why the tool can't find a value that stands outside the circuit, or undefined where it can. */
function notToFind(pair: Pair, [list, key]: EntryPath): Refused | undefined {
  const { lines } = readSheet(pair.sheet, pair.design);
  const file = filled(pair);
  const words = lines && outsideWords(file, lines);
  const word =
    list === 'imposed'
      ? words?.ofVoltage(String(key))
      : words?.ofElement(at(file, [list, key]) as FileElement);
  return word && canBeFound(word) ? undefined : IS_GIVEN;
}

/** The pair with a typed text in the field at `path`, or why it can't be there. */
function withTyped(pair: Pair, path: EntryPath, text: string): Pair | Refused {
  const { sheet } = pair;
  const typed = text.trim();
  if (isDrainHeld(path)) return withDrainHeld(pair, path, typed);
  if (path[path.length - 2] === 'headroom') return withLeast(pair, path.slice(0, -2), typed);
  const [list, index, ...rest] = path;
  if (list === 'imposed') {
    // An input that has the voltage of the other one moves together with it.
    const lead = leadOf(sheet, String(index));
    const isApart = !rest.length && (typed === FIND || reads(typed, lead, 'node'));
    if (lead !== index && !isApart) return withTyped(pair, [list, lead, ...rest], typed);
  }
  const end = endAt(path);
  if (end) return withEnd(pair, end, typed);
  if (path[0] === 'checks' && path[2] === 'rhs' && typed === NONE)
    return withRequirementOf(pair, path, { kind: NONE });
  if (path[0] === 'checks' && path[2] === 'tolPct') {
    const read = typed === '' ? { tolPct: undefined } : readTolerance(typed);
    return 'refused' in read ? read : withRequirementOf(pair, path, read);
  }
  if (list === 'transistors' && widthFrom(at(sheet, path))) {
    // The factor of a width that was taken from another transistor goes with that width.
    const factor = factorIn(sheet, path);
    if (factor === undefined || !reads(typed, factor))
      return withTyped(withoutUnread(inSheet(pair, path, undefined), factor), path, typed);
  }

  const field = fieldAt(sheet, path) ?? valueField(sheet, path);
  if (!field) return withKey(pair, path, typed);
  if (typed === '') return withoutNumber(pair, path);
  if (typed === FIND) {
    const of = at(sheet, [...path.slice(0, 2), 'name']);
    if (isFinger(path)) return { refused: fingerToFind(of === undefined ? '' : String(of)) };
    return withFind(pair, path, field);
  }
  const read = readNumber(typed, unitsAt(pair, path, field));
  if ('refused' in read) return read;
  if ('expression' in read) return withExpressionAt(pair, path, read.expression);
  const { param } = statedAt(pair, path);
  if (isNoRatio(sheet, param, read.value)) return NOT_A_RATIO;
  const next = withNumber(pair, path, field, read);
  // A requirement that the design left out counts again as soon as it has a limit.
  const isOut = path[0] === 'checks' && at(filled(pair), [...path.slice(0, 2), 'kind']) === NONE;
  return isOut ? withRequirementOf(next, path, { kind: undefined }) : next;
}

/** Reads the text of a number for the design. An expression that reads no name, such as `20u/2`, is the
 *  number that it gives. */
function readNumber(text: string, units: Parameters<typeof readTyped>[1]): Typed {
  const read = readTyped(text, units);
  const value = 'expression' in read ? numberOf(read.expression) : undefined;
  return value === undefined ? read : { value };
}

/** What a designer types for a requirement that the design doesn't need. */
const NONE = 'none';

/** The pair with something else that the design says of the requirement at `path`. */
function withRequirementOf(
  { sheet, design }: Pair,
  path: EntryPath,
  over: Parameters<typeof withRequirement>[2],
): Pair {
  const id = String(at(sheet, [...path.slice(0, 2), 'id']));
  return { sheet, design: withRequirement(design, id, over) };
}

/** The field for the number of a value that the sheet has by name. */
const valueField = (sheet: FileSheet, path: EntryPath): Field | undefined => {
  if (path[0] !== 'params' || path[2] !== 'value') return undefined;
  const { name, owner, ...rest } = at(sheet, path.slice(0, 2)) as FileParam;
  return { name, owner, ...unitsIn(rest) };
};

/** The unit in which a number in a field is read, and the one that it is shown in. */
function unitsAt(pair: Pair, path: EntryPath, field: Field): ReturnType<typeof unitsIn> {
  const { param } = statedAt(pair, path);
  return param?.unit !== undefined ? unitsIn(param) : field;
}

/** The pair without the number of a field, or without the expression that stands there. */
function withoutNumber(pair: Pair, path: EntryPath): Pair {
  const { sheet, design } = pair;
  const { param, paramAt, address, by, held } = statedAt(pair, path);
  const [list, name, key] = path;
  const { value: _, ...others } = held;
  // A transistor without a finger width of its own has that of the sheet, also where it read a choice.
  if (isFinger(path)) return withoutStatement(pair, path);
  if (param) {
    // A choice that nothing reads and that has no number says nothing.
    if (list === 'params' && param.owner === 'choice' && readsOf(sheet, address) === 0)
      return inDesign(inSheet(pair, paramAt!, undefined), address, {});
    const from =
      param.value === undefined ? pair : inSheet(pair, [...paramAt!, 'value'], undefined);
    return inDesign(from, address, others);
  }
  if (list === 'required' || (list === 'transistors' && key !== 'L'))
    return inDesign(withoutStatement(pair, path), address, others);
  if (list === 'imposed') {
    // The inputs of a pair stay together, and a node that has no other voltage stays held. Only the number is
    // left to set then.
    if (hasFollowers(pair, String(name)))
      return inDesign(inSheet(pair, path, null), address, others);
    const free = withoutStatement(pair, path);
    const isLeft = isOpenNode(free, String(name));
    return inDesign(isLeft ? inSheet(pair, path, null) : free, address, others);
  }
  const from = by === undefined ? pair : inSheet(pair, path, undefined);
  return { ...from, design: withHeld(design, address, others) };
}

/** Whether nothing gives the voltage that a node of the sheet itself has from outside. */
function isOpenNode({ sheet, design }: Pair, node: string): boolean {
  const { lines } = readSheet(sheet, design);
  if (!lines) return false;
  const { left, oneTerminal } = countStatements(lines);
  return (
    left.some(
      ({ at: { sheet: block, list, name } }) => !block && list === 'imposed' && name === node,
    ) || oneTerminal.some(({ wires }) => wires?.[0] === node)
  );
}

/** Whether another held node has the voltage of `node`. */
const hasFollowers = ({ sheet }: Pair, node: string): boolean =>
  keysOf(sheet.imposed).some((other) => other !== node && leadOf(sheet, other) === node);

/** The pair in which the tool finds the value of a field, or why it can't. */
function withFind(pair: Pair, path: EntryPath, field: Field): Pair | Refused {
  const { param, paramAt, address, by, held, operatingRange } = statedAt(pair, path);
  const isOutside = path[0] === 'imposed' || path[0] === 'elements';
  if ((param ?? field).owner === 'spec' || path[0] === 'imposed') {
    const why = isOutside ? notToFind(pair, path) : IS_GIVEN;
    if (why) return why;
    if (operatingRange) return MUST_COVER;
  }
  if (path[0] === 'imposed') {
    // The other input of a pair keeps its number.
    const next = inSheet(withoutFollowers(pair, String(path[1])), path, null);
    const own = nodeVoltage(String(path[1]));
    return withoutNamed(
      inDesign(next, own, { ...heldAt(next.design, own), value: FIND }),
      by,
      field,
    );
  }
  // The value of a component is a choice once the tool finds it.
  const from = param
    ? withParam(pair, paramAt!, { ...param, value: undefined, owner: 'choice' })
    : by === undefined
      ? pair
      : inSheet(pair, path, undefined);
  return inDesign(from, address, { ...held, value: FIND });
}

/** The pair without a value that has its name from a field, if nothing reads it any more. */
const withoutNamed = (pair: Pair, name: unknown, field: Field): Pair =>
  isNamedAfter(name, field) ? withoutUnread(pair, String(name)) : pair;

/** The pair with an expression in a field, or why it takes none. */
function withExpressionAt(pair: Pair, path: EntryPath, expression: string): Pair | Refused {
  const { param, paramAt, address, held, range, operatingRange } = statedAt(pair, path);
  const [list, name, key] = path;
  const isRanged = !!(range ?? operatingRange);
  const isOther = !param || !reads(expression, address);
  if (list === 'params') {
    if (param!.owner === 'choice')
      return isRanged ? hasRange(address) : asEquation(pair, address, expression);
    return inDesign(inSheet(pair, [...paramAt!, 'value'], expression), address, {
      ...held,
      value: undefined,
    });
  }
  /** The expression alone in the field. */
  const alone = (from: Pair): Pair => {
    const own = addressAt(from.sheet, path);
    const factor = factorIn(from.sheet, path);
    const next = inDesign(inSheet(from, path, expression), own, {});
    const field = fieldAt(from.sheet, path)!;
    return factor === undefined
      ? withoutNamed(next, param?.name, field)
      : withoutUnread(next, factor);
  };
  if (list === 'imposed' && isOther) {
    if (isRanged) return hasRange(wordsOf(address));
    // The inputs of a pair stay together, so the others now take the voltage of this one.
    const others = param ? (tiedNodes(pair, String(name))?.slice(1) ?? []) : [];
    const next = others.reduce(
      (to, other) => inSheet(to, ['imposed', other], nodeVoltage(String(name))),
      pair,
    );
    return alone(next);
  }
  if (!param) return isRanged ? hasRange(wordsOf(address)) : alone(pair);
  // The transistors that take their length from this one still follow it.
  const isLength = list === 'transistors' && key === 'L';
  if (isLength && lengthTie(pair.sheet, name as number) !== undefined) return alone(pair);
  const from = isLength ? { ...pair, sheet: withLengthsTied(pair.sheet, name as number) } : pair;
  if (!isOther) return alone(from);
  if (isRanged) return hasRange(address);
  return readsOf(from.sheet, address) > 1 || saysMore(param)
    ? asEquation(from, address, expression)
    : alone(from);
}

/** The pair with an equation in place of the value `name`. */
const asEquation = ({ sheet, design }: Pair, name: string, expression: string): Pair => ({
  sheet: withEquation(sheet, name, expression),
  design: withHeld(design, name, {}),
});

/** The inputs that one value holds with this node, which comes first, or undefined where it is held alone. */
function tiedNodes(pair: Pair, node: string): string[] | undefined {
  const { lines } = readSheet(pair.sheet, pair.design);
  const nodes = lines && tiedInputs(filled(pair), lines).find((tied) => tied.includes(node));
  return nodes && [node, ...nodes.filter((other) => other !== node)];
}

/** The pair with a text in a key that is no number of a design, such as an equation or a tolerance. */
function withKey(pair: Pair, path: EntryPath, text: string): Pair | Refused {
  if (text === '') return inSheet(pair, path, undefined);
  const { sheet } = pair;
  const units = unitsOfNumber(sheet, path);
  const typed = units ? readTyped(text, units) : { expression: text };
  if ('refused' in typed) return typed;
  if ('value' in typed) return inSheet(pair, path, typed.value);
  return path[0] === 'equations' && path[2] === 'expr'
    ? { ...pair, sheet: withExpression(sheet, path.slice(0, 2), typed.expression) }
    : inSheet(pair, path, typed.expression);
}

// ---------------------------------------------------------------------------------------------
// The ends of a range
// ---------------------------------------------------------------------------------------------

/** One end of a range, with the path of the field that has the range. */
interface RangeEnd {
  readonly field: EntryPath;
  readonly key: 'range' | 'operatingRange';
  readonly end: 'min' | 'max';
}

/** The end of a range that a path leads to. The range of a value stands beside its number. */
function endAt(path: EntryPath): RangeEnd | undefined {
  const [key, end] = path.slice(-2);
  if (path.length < 4 || (key !== 'range' && key !== 'operatingRange')) return undefined;
  const field = path[0] === 'params' ? [...path.slice(0, 2), 'value'] : path.slice(0, -2);
  return { field, key, end: end as RangeEnd['end'] };
}

/** The pair with a typed text at one end of a range, or why it can't be there. */
function withEnd(pair: Pair, { field: path, key, end }: RangeEnd, text: string): Pair | Refused {
  const field = fieldAt(pair.sheet, path) ?? valueField(pair.sheet, path);
  if (!field) return GONE;
  const { param, paramAt, address, held } = statedAt(pair, path);
  const typed = text === '' ? undefined : readNumber(text, unitsAt(pair, path, field));
  if (typed && 'refused' in typed) return typed;
  const expression = typed && 'expression' in typed ? typed.expression : undefined;
  if (key === 'range' && expression !== undefined) return NUMBER_ALONE;
  if (!param && expression !== undefined) {
    // The sheet has the range then, so it needs a name for the value.
    const next = named(pair, path, field);
    const to = entryOf(next.sheet, 'value', at(next.sheet, path))!;
    return withEnd(next, { field: [...to, 'value'], key, end }, text);
  }
  const number = typed && 'value' in typed ? typed : undefined;
  if (number && isNoRatio(pair.sheet, param, number.value)) return NOT_A_RATIO;
  const ends = stated(Object.entries({ ...held[key], [end]: number?.value }));
  const next = inDesign(pair, address, {
    ...held,
    // A value that the design must work over is given, so the tool has no range to look for it in.
    ...(key === 'operatingRange' && text !== '' ? { range: undefined } : {}),
    [key]: keysOf(ends).length ? ends : undefined,
  });
  if (!param) return next;
  const { range: _, ...given } = param as FileParam & { range?: unknown };
  const isGiven = key === 'operatingRange' && text !== '' && param.owner !== 'spec';
  const own = { ...(isGiven ? { ...given, owner: 'spec' } : param), ...number?.units };
  return inSheet(withParam(next, paramAt!, own), [...paramAt!, key, end], expression);
}

// ---------------------------------------------------------------------------------------------
// The choices that may change
// ---------------------------------------------------------------------------------------------

const NO_NUMBER: Refused = {
  refused: 'The tool finds this value, so there is no number to hold.',
};
const NOT_SET: Refused = { refused: 'This choice has no number yet, so there is none to hold.' };
const LAST_ONE: Refused = {
  refused: 'At least one choice has to change. With none, This design has the answer.',
};

/** Holds the number of the choice at `address`, or lets it change in a question about the topology. The last
 *  choice that can change stays free. */
export function hold(pair: Pair, address: string, isHeld: boolean): Change {
  const { lines } = readSheet(pair.sheet, pair.design);
  const choices = lines ? choicesOf(pair, lines) : [];
  const choice = choices.find((c) => c.address === address);
  if (!choice) return GONE;
  if (isHeld) {
    if (choice.value === FIND) return NO_NUMBER;
    if (choice.value === undefined) return NOT_SET;
    if (choices.every((c) => c === choice || c.isHeld)) return LAST_ONE;
  }
  const held = { ...heldAt(pair.design, address), held: isHeld || undefined };
  return changed(pair, inDesign(pair, address, held), choice.path);
}

// ---------------------------------------------------------------------------------------------
// The headroom and the simplifications
// ---------------------------------------------------------------------------------------------

/** The pair in which a simplification holds V_DS at a typed value. V_DS is a size here, so a number loses
 *  its sign. Without a text, the simplification holds V_DS at V_GS. */
function withDrainHeld(pair: Pair, path: EntryPath, text: string): Pair | Refused {
  const [part, index] = [path.slice(0, -3), Number(path[path.length - 2])];
  const list = ofPart(pair, 'simplifications', part) ?? [];
  const said = list[index];
  const name = typeof said === 'string' ? said : said.name;
  const typed = text === '' ? undefined : readNumber(text, { unit: 'V' });
  if (typed && 'refused' in typed) return typed;
  const vds = typed && ('value' in typed ? Math.abs(typed.value) : typed.expression);
  const next = vds === undefined ? name : { name, vds };
  return withPart(
    pair,
    'simplifications',
    part,
    list.map((s, i) => (i === index ? next : s)),
  );
}

/** The pair with another least headroom at a part. */
function withLeast(pair: Pair, part: EntryPath, text: string, kind?: FileCheck['kind']) {
  const typed = readNumber(text, { unit: 'V' });
  if ('refused' in typed) return typed;
  const min = 'expression' in typed ? typed.expression : typed.value;
  const present = ofPart(pair, 'headroom', part);
  return withPart(pair, 'headroom', part, { min, kind: kind ?? present?.kind ?? 'critical' });
}

// ---------------------------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------------------------

/** Adds an entry to a list, at its end or before the entry `index`. The numbers in its fields go to the
 *  design. */
export function add<K extends keyof Lists>(
  pair: Pair,
  list: K,
  entry: K extends 'elements' ? Lists[K] | Omit<FileElement, 'value'> : Lists[K],
  index = listOf(pair.sheet, list).length,
): Change {
  const present: unknown = pair.sheet[list];
  const entries: unknown[] = Array.isArray(present) ? [...(present as unknown[])] : [];
  entries.splice(index, 0, entry);
  const path = [list, index];
  const file = withEntry(pair.sheet, [list], entries);
  const value = valueField(file, [...path, 'value']);
  const fields = value ? [{ path: [...path, 'value'], field: value }] : fieldsOf(file);
  const numbers = fields.flatMap(({ path: way, field }) => {
    const value = at(file, way);
    // A result that is compared with 0 has no limit that a designer types.
    const isNumber = typeof value === 'number' && !(list === 'checks' && value === 0);
    return isWithin(way, path) && isNumber ? [{ way, field, value }] : [];
  });
  const next = numbers.reduce(
    (to, { way, field, value }) => withNumber(to, way, field, { value }),
    { ...pair, sheet: file },
  );
  return changed(pair, next, path);
}

/**
 * Removes an entry with its numbers. An equation or a requirement that reads it stays, and waits for the
 * designer. The value of a component always goes. The copy of a sheet goes with its last block. The path of
 * a field removes what it states, so something else can take its place.
 *
 * A transistor with the size of a removed one takes over what the designer typed for it
 * (`withoutTransistor`).
 */
export function remove(pair: Pair, path: EntryPath): Change {
  const isThere =
    at(filled(pair), path) !== undefined ||
    (fieldAt(pair.sheet, path) && keysOf(statedAt(pair, path).held).length > 0);
  return isThere ? changed(pair, without(pair, path), path.slice(0, -1)) : GONE;
}

/**
 * Puts what a designer typed into the factor of a width that a transistor takes from another one, such as
 * the 4 of `4*M6.W`. A number stands in the width itself. `find` stands in a value with a name, as in
 * `m_M5*M6.W`, because the range to look in belongs to it. A number then goes there too. Without a text the
 * two widths are equal.
 */
export function typeFactor(pair: Pair, index: number, text: string): Change {
  const { sheet } = pair;
  const path = ['transistors', index, 'W'];
  const tie = widthTie(sheet, index);
  if (!tie) return GONE;
  const { of, times } = tie;
  const definition = entryOf(sheet, 'value', times);
  const param = definition?.[0] === 'params' ? (at(sheet, definition) as FileParam) : undefined;
  const factor = text.trim();
  const typed = factor === FIND ? { value: FIND } : readTyped(factor, unitsIn(param));
  if ('refused' in typed) return typed;
  if (param && 'value' in typed) return typeValue(pair, [...definition!, 'value'], text);
  if ('value' in typed && Number(typed.value) <= 0) return NOT_A_RATIO;
  if (factor === FIND) {
    const { name, ...field } = factorField(String(at(sheet, ['transistors', index, 'name'])));
    const free = freeName(name, new Set(namesIn(sheet, 'value').map(String)));
    const next = inSheet(
      { ...pair, sheet: appended(sheet, 'params', { name: free, ...field } as FileParam) },
      path,
      `${free}*${of}.W`,
    );
    return changed(pair, inDesign(next, free, { value: FIND }), path);
  }
  const isOne = factor === '' || Number(factor) === 1;
  const width = isOne ? `${of}.W` : `${factorText(factor)}*${of}.W`;
  return changed(pair, withTyped(pair, path, width), path);
}

/** The statements of each conflict in the sheet. */
const conflictsIn = ({ sheet, design }: Pair): (readonly StatementPlace[])[] => {
  const { lines } = readSheet(sheet, design);
  return lines ? countStatements(lines).tooMany.map(({ statements }) => statements) : [];
};

/**
 * Gives each transistor of `indices` that takes its sizes from another one sizes of its own (ties.ts).
 *
 * Without the tie, the circuit can already set what a transistor gets from the other one. The output of a
 * mirror has its gate voltage from the diode and its current from KCL, so its gm/ID would say the same
 * thing twice. Such a quantity stays out, and the width follows from the others.
 */
export function untie(pair: Pair, indices: readonly number[]): Change {
  const before = conflictsIn(pair).length;
  let next = untied(pair, indices);
  for (const i of indices) {
    const own = at(filled(pair), ['transistors', i]) as Partial<FileSized> | undefined;
    const kept = ['L', 'W', ...keysOf(own)];
    /** What the transistor got from the other one, where it is part of a new conflict. */
    const twice = (): string | undefined => {
      const conflicts = conflictsIn(next);
      if (conflicts.length <= before) return undefined;
      return conflicts.flat().flatMap((place) => {
        const [of, key] = quantityIn(place);
        return of === own?.name && key && !kept.includes(key) ? [key] : [];
      })[0];
    };
    for (let key = twice(); key; key = twice()) next = without(next, ['transistors', i, key]);
  }
  return changed(pair, withFingersKept(pair, next, true), ['transistors']);
}

/** The transistor and the quantity that a statement is about, where it is one of a transistor of the
 *  sheet. */
const quantityIn = ({ sheet, list, name, key }: StatementPlace): (string | undefined)[] =>
  sheet || list !== 'transistors' ? [] : [name, key];

/** Gives each input a value of its own where one value holds `node` and the other inputs of its pair. Each
 *  one starts with the same number and the same range, so the design stays the one before. */
export function untieInputs(pair: Pair, node: string): Change {
  const nodes = tiedNodes(pair, node);
  if (!nodes) return GONE;
  // The one that has the value keeps it.
  const { imposed } = pair.sheet;
  const lead = nodes.find((n) => nodeOfVoltage(String(imposed![n])) === undefined) ?? node;
  const { by, param, held } = statedAt(pair, ['imposed', lead]);
  const others = nodes.filter((n) => n !== lead);
  const next = others.reduce((to, other) => {
    const path = ['imposed', other];
    // The ends of a range that read the sheet stand there, so the value of the input needs a name.
    const ranged = param && 'operatingRange' in param ? param.operatingRange : undefined;
    const own = inDesign(inSheet(to, path, null), nodeVoltage(other), held);
    if (!ranged) return param || by === undefined ? own : inSheet(to, path, by);
    const withName = named(own, path, fieldAt(own.sheet, path)!);
    const at_ = entryOf(withName.sheet, 'value', withName.sheet.imposed![other])!;
    return inSheet(withName, [...at_, 'operatingRange'], ranged);
  }, pair);
  return changed(pair, next, ['imposed', others[0]]);
}

/** Gives an input the voltage of the other one of its pair, so a designer moves both together. An input
 *  that takes the voltage of `node` already then takes that of the other one too. */
export function tieInputs(pair: Pair, node: string): Change {
  const { lines } = readSheet(pair.sheet, pair.design);
  const untied = lines && untiedInputs(filled(pair), lines);
  const nodes = tiedNodes(pair, node) ?? [node];
  const other = nodes.map((n) => untied?.get(n)).find((n) => n !== undefined);
  if (other === undefined) return GONE;
  const { by, param } = statedAt(pair, ['imposed', other]);
  const said = param ? by : nodeVoltage(other);
  const next = nodes.reduce(
    (to, n) => inSheet(withoutStatement(to, ['imposed', n]), ['imposed', n], said),
    pair,
  );
  // The order of the nodes in the sheet stays.
  const { imposed } = next.sheet;
  const inOrder = Object.fromEntries(keysOf(pair.sheet.imposed).map((n) => [n, imposed![n]]));
  return changed(pair, inSheet(next, ['imposed'], inOrder), ['imposed', other]);
}

/** Gives each transistor that nothing sizes yet its width [m] of `widths`, by its name (ties.ts). */
export const takeWidths = (pair: Pair, widths: Readonly<Record<string, number>>): Change =>
  changed(pair, withWidths(pair, widths), ['transistors']);

/** Puts numbers in SI units, or `find`, in the place of values by their addresses, or takes a number out.
 *  An address that the sheet doesn't have is left out. */
export function setNumbers(
  pair: Pair,
  numbers: Readonly<Record<string, number | typeof FIND | undefined>>,
): Change {
  let next = pair;
  let path: EntryPath = [];
  for (const [at, value] of Object.entries(numbers)) {
    const field = fieldPath(pair.sheet, at);
    if (!field) continue;
    path = field;
    const { param, paramAt, address, held } = statedAt(next, field);
    // The sheet can say itself that the tool finds a value.
    if (param?.value !== undefined)
      next = withParam(next, paramAt!, { ...param, value: undefined });
    next = inDesign(next, address, { ...held, value });
  }
  return changed(pair, next, path);
}

/** Requires at least or at most the number of a quantity or of an equation, such as `M1.gm_gds`, in the place of the
 *  number itself. A number that has a name in the sheet keeps it, because something else can read it too. */
export function requireInstead(pair: Pair, name: string, op: CheckOp): Change {
  const path = fieldPath(pair.sheet, name);
  const { by, held: { value } = {} } = path ? statedAt(pair, path) : {};
  if (typeof value !== 'number') return GONE;
  if (typeof by === 'string') {
    const without = setKey(pair, path!, undefined);
    return 'pair' in without ? typeRequirement(without.pair, `${name} ${op} ${by}`) : without;
  }
  const left = typeValue(pair, path!, '');
  const made = 'pair' in left ? typeRequirement(left.pair, `${name} ${op} ${value}`) : left;
  if (!('pair' in made)) return made;
  // A typed limit is in the unit of its result, and this number is in SI units.
  const { address, held } = statedAt(made.pair, [...made.path, 'rhs']);
  return changed(pair, inDesign(made.pair, address, { ...held, value }), made.path);
}

/** Says what the value in a field is, such as "supply". The sheet then has a name for the value. A field
 *  with an expression stays as it is. */
export function typeWord(pair: Pair, path: EntryPath, word: string): Change {
  const { by, paramAt } = statedAt(pair, path);
  const label = word.trim() || undefined;
  if (paramAt) return setKey(pair, [...paramAt, 'label'], label);
  const field = by === undefined ? fieldAt(filled(pair), path) : undefined;
  return field && label
    ? changed(pair, named(pair, path, field, { label }), path)
    : changed(pair, pair, path);
}

/** Puts the numbers of an example into a design that has none. The sheet can differ from the one that the
 *  example is for, so what is only in that one stays out. A table that the design names stays. */
export function takeExample(pair: Pair, example: Pair): Change {
  const { sheet, design } = pair;
  const taken = fitted(example.design, example.sheet, sheet);
  const { title, sheet: name } = design;
  const tables = { ...taken.tables, ...design.tables };
  const next = { ...taken, title, sheet: name, ...(keysOf(tables).length ? { tables } : {}) };
  return changed(pair, { sheet, design: next }, []);
}

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/**
 * Renames a value or an equation, a part or a node everywhere in the sheet and in its design, also in the
 * expressions and in the places on the canvas. A component and its value keep one name. A requirement that has
 * its name from its result follows.
 */
export function rename(pair: Pair, kind: NameKind, from: string, to: string): Change {
  const { sheet: file, design } = pair;
  if (kind === 'node' && (from === GROUND || isGround(to))) return { refused: SECOND_GROUND };
  const path =
    kind === 'node' ? (nodesOf(file).has(from) ? [] : undefined) : entryOf(file, kind, from);
  if (!path) return { refused: `This sheet has no ${from}.` };
  if (from === to) return { pair, path };
  const problem = unreadableName(to);
  if (problem) return { refused: problem };

  // An equation reads the value of a component by the name of the component.
  const isComponent =
    kind !== 'node' &&
    listOf(file, 'elements').some(
      (e) => e.name === from && [undefined, from].includes((e as { value?: string }).value),
    );
  const kinds: readonly NameKind[] = isComponent ? ['part', 'value'] : [kind];
  const names: Partial<Record<NameKind, Map<string, string>>> = {};
  for (const k of kinds) {
    if (k === 'node' ? nodesOf(file).has(to) : namesIn(file, k).includes(to))
      return { refused: TAKEN[k](to) };
    names[k] = new Map([[from, to]]);
  }
  // A value that has the name of its field follows, such as `m_M5` for the width ratio of M5.
  const values = new Set([...namesIn(file, 'value').map(String), to]);
  const fields = fieldsOf(withRenamed(file, names));
  for (const [i, { path: way, field }] of fieldsOf(file).entries()) {
    const own = ownName(file, way, field);
    const wanted = fields[i].field.name;
    if (!entryOf(file, 'value', own) || wanted === field.name || names.value?.has(own!)) continue;
    const name = freeName(wanted, values);
    (names.value ??= new Map()).set(own!, name);
    values.add(name);
  }
  const renamed = withRenamed(file, names);
  const ids = namesIn(file, 'requirement').map(String);
  const taken = new Set(ids);
  const newId = new Map<string, string>();
  for (const [i, { id, lhs, op }] of listOf(file, 'checks').entries()) {
    const [was, now] = [lhs, at(renamed, ['checks', i, 'lhs'])].map((of) =>
      limitField(String(of), op!),
    );
    if (was.name === now.name || !isNamedAfter(id, was)) continue;
    newId.set(id!, freeName(now.name, taken));
    taken.add(newId.get(id!)!);
  }
  const sheet = listOf(renamed, 'checks').reduce<FileSheet>((next, { id }, i) => {
    const name = newId.get(id!);
    return name === undefined ? next : withEntry(next, ['checks', i, 'id'], name);
  }, renamed);

  const limits = new Map([...newId].map(([id, name]) => [limitOf(id), limitOf(name)]));
  const moved = readdressed(design, (address, isPart) => {
    const own = isPart ? undefined : (limits.get(address) ?? names.value?.get(address));
    if (own !== undefined) return own;
    if (names.part && isOfPart(address, from, isPart)) return to + address.slice(from.length);
    return names.node && nodeOfVoltage(address) === from ? nodeVoltage(to) : address;
  });
  const goal = isObject(moved.goal)
    ? Object.fromEntries(
        Object.entries(moved.goal).map(([end, of]) => [end, inNewNames(String(of), names)]),
      )
    : undefined;
  const next = goal ? ({ ...moved, goal } as typeof moved) : moved;
  return accepted(pair, { sheet, design: next }, path);
}

/** Puts the name `to` in place of a name that nothing defines, everywhere that the sheet reads it. */
export function replaceMissing(pair: Pair, name: string, to: string): Change {
  if (entryOf(pair.sheet, 'value', name)) return { refused: TAKEN.value(name) };
  const sheet = withRenamed(pair.sheet, { value: new Map([[name, to]]) });
  return changed(pair, { ...pair, sheet }, []);
}

// ---------------------------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------------------------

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
 * note, and its limit where only that is typed again. The number of the limit goes to the design.
 *
 * `headroom >= 50 mV` is the headroom of every transistor in saturation, and `M9.headroom` that of M9.
 * The file has a key for each of them, and `row` can be the path of such a key. A line with the headroom
 * on its right side, such as `2*V_t <= headroom`, is read from there.
 */
export function typeRequirement(pair: Pair, line: string, row?: EntryPath): Change {
  const { sheet: file } = pair;
  const read = readRequirement(line);
  if ('refused' in read) return read;
  if (row && at(filled(pair), row) === undefined) return GONE;
  const { limit: right = '' } = read;
  const isTurned = !headroomPlace(file, read.lhs) && headroomPlace(file, right);
  const { lhs, op, limit = '', tolPct } = isTurned ? turned({ ...read, limit: right }) : read;
  const place = headroomPlace(file, lhs);
  if (place) return 'refused' in place ? place : typeHeadroom(pair, place, { lhs, op, limit }, row);

  const isCheck = row?.[0] === 'checks';
  const base = row && !isCheck ? without(pair, row) : pair;
  const path = isCheck ? row : ['checks', listOf(file, 'checks').length];
  const present = (isCheck ? at(file, row) : { kind: kindAt(pair, row) }) as Partial<FileCheck>;
  const rhs = [...path, 'rhs'];
  if (present.lhs === lhs && present.op === op) {
    const next = typeValue(pair, rhs, limit);
    return 'pair' in next
      ? { ...next, pair: withRequirementOf(next.pair, path, { tolPct }) }
      : next;
  }

  // The limit of another result, or on its other side, is another value.
  const { units } = resultsOf(file)(lhs);
  if (limit === FIND) return IS_GIVEN;
  const typed = limit === '' ? undefined : readNumber(limit, units);
  if (typed && 'refused' in typed) return typed;
  const field = limitField(lhs, op, units);
  const id = idFor(file, field, isCheck ? present : undefined);
  const { displayUnit, tolPct: ofSheet, ...kept } = present;
  // A result that is compared with 0 has no limit that a designer types.
  const number = typed && 'value' in typed ? typed : undefined;
  const isZero = number?.value === 0;
  const check = stated(
    Object.entries({
      ...kept,
      id,
      lhs,
      op,
      rhs: typed && 'expression' in typed ? typed.expression : isZero ? 0 : undefined,
      displayUnit: present.lhs === lhs ? displayUnit : undefined,
      tolPct: op === '==' ? ofSheet : undefined,
    }),
  );
  const cleared = isCheck ? withoutStatement(base, rhs) : base;
  const { kind, sigmas } = isCheck ? requirementAt(pair.design, present.id!) : {};
  const said = {
    sheet: withEntry(cleared.sheet, path, check),
    design: withRequirement(
      isCheck
        ? withRequirement(cleared.design, present.id!, {
            limit: undefined,
            tolPct: undefined,
            kind: undefined,
            sigmas: undefined,
          })
        : cleared.design,
      id,
      { tolPct, kind: kind === NONE ? undefined : kind, sigmas },
    ),
  };
  return changed(pair, number && !isZero ? withNumber(said, rhs, field, number) : said, path);
}

/** The id of a requirement whose limit has the field `field`. The requirement `present`, which it replaces, keeps an id
 *  that does not come from its result and its sign. */
function idFor(file: FileSheet, field: Field, present?: Partial<FileCheck>): string {
  if (present && !isNamedAfter(present.id, limitField(String(present.lhs), present.op!)))
    return present.id!;
  const ids = namesIn(file, 'requirement').map(String);
  return freeName(field.name, new Set(ids.filter((id) => id !== present?.id)));
}

/** Gives the requirement at `path` another sign. Its limit, its label and its kind stay. The tolerance goes, because only
 *  a `==` has one. */
export function setSign(pair: Pair, path: EntryPath, op: CheckOp): Change {
  if (isGone(pair, path)) return GONE;
  const { sheet, design } = pair;
  const { tolPct: _, ...check } = at(sheet, path) as FileCheck;
  if (op === check.op) return changed(pair, pair, path);
  const { units } = resultsOf(sheet)(check.lhs);
  const [was, is] = [check.op, op].map((sign) => limitField(String(check.lhs), sign, units));
  const id = idFor(sheet, is, check);
  const [from, to] = [check.id, id].map(limitOf);
  const moved = readdressed(design, (address) => (address === from ? to : address));
  const next = {
    sheet: withEntry(sheet, path, { ...check, id, op }),
    design: withRequirement(moved, id, { tolPct: undefined }),
  };
  // A limit with a label has a name in the sheet, which follows from the sign too.
  const { rhs } = check;
  if (!isNamedAfter(rhs, was) || entryOf(sheet, 'value', rhs)?.[0] !== 'params')
    return changed(pair, next, path);
  const named = rename(
    next,
    'value',
    String(rhs),
    freeName(is.name, new Set(namesIn(sheet, 'value').map(String))),
  );
  return 'pair' in named ? changed(pair, named.pair, path) : named;
}

/** Whether the requirement at `row` is critical or advisory. A new one is critical. */
const kindAt = (pair: Pair, row: EntryPath = []): FileCheck['kind'] =>
  (at(filled(pair), [...row, 'kind']) as FileCheck['kind'] | undefined) ?? 'critical';

/** The change that a line about headroom makes at `place` (`headroomPlace`), or why it states none. */
function typeHeadroom(
  pair: Pair,
  place: EntryPath,
  { lhs, op, limit = '' }: RequirementLine,
  row?: EntryPath,
): Change {
  if (limit === '') return { refused: 'Write a limit, such as headroom >= 50 mV.' };
  const by = (path: EntryPath): Change => changed(pair, withHeadroom(pair, path, limit, row), path);
  const lineFor = (name: string): Fix => ({
    line: `${name} >= ${limit}`,
    use: `${name} >= ${limit}`,
  });
  const isLeast = op === '>=';

  const { name, placed } = at(pair.sheet, place.slice(0, -1)) as Partial<FilePlaced>;
  if (placed !== undefined) {
    const refused = `${name} has the headroom of ${placed}. Write ${placed}.headroom.`;
    const first = entryOf(pair.sheet, 'part', placed);
    return first && isLeast
      ? refusedFor(refused, lineFor(`${placed}.headroom`), by([...first, 'headroom']))
      : { refused };
  }
  return isLeast ? by(place) : refusedFor('Headroom needs a lower limit.', lineFor(lhs), by(place));
}

/** The pair with a headroom at `place`, and without the requirement that its line replaces. A headroom
 *  that is there already stays critical or advisory. */
function withHeadroom(
  pair: Pair,
  place: EntryPath,
  limit: string,
  row?: EntryPath,
): Pair | Refused {
  const isOther = row !== undefined && !(isWithin(row, place) && row.length === place.length);
  const part = place.slice(0, -1);
  const kind = kindAt(pair, ofPart(pair, 'headroom', part) ? place : row);
  return withLeast(isOther ? without(pair, row) : pair, part, limit, kind);
}

/**
 * Adds the equation that a line states, such as `T0 = beta*A_ea`, or puts it in place of the equation at
 * `row`. A new one stands under the equation that reads it (`MissingName`), else at the end. A value that
 * is still open, such as that of R1, gets the equation in place of a number.
 *
 * A line at `row` with another name and the same expression renames the equation everywhere. With another
 * expression too it is another equation, so what reads the old name keeps it.
 *
 * A line with one number, such as `CL = 10 pF`, states a value and no equation. The sheet has its name, and
 * the design its number.
 */
export function typeEquation(pair: Pair, line: string, row?: EntryPath): Change {
  const { sheet: file } = pair;
  const read = readEquation(line);
  if ('refused' in read) return read;
  if (row && at(file, row) === undefined) return GONE;
  const { name, expr } = read;
  const refused = ofCircuit(file, name);
  if (refused) return { refused };
  const present = row && (at(file, row) as Partial<FileEquation>);
  if (present?.name !== undefined && present.name !== name && present.expr === expr)
    return rename(pair, 'value', present.name, name);
  const replaced = row && withExpression(file, row, expr);
  if ('value' in readTyped(expr)) {
    const old = replaced && (at(replaced, row) as FileEquation);
    return typeNumber(pair, row ? inSheet(pair, row, undefined) : pair, name, expr, old);
  }
  if (replaced)
    return changed(pair, { ...pair, sheet: withEntry(replaced, [...row, 'name'], name) }, row);
  const component = componentPath(file, name);
  const definition = component ? undefined : entryOf(file, 'value', name);
  const path = component ?? (definition?.[0] === 'params' ? [...definition, 'value'] : undefined);
  const value = path && statedAt(pair, path).value;
  const end = listOf(file, 'equations').length;
  if (path && (value === undefined || value === FIND))
    return component
      ? changed(pair, withExpressionAt(pair, path, expr), path)
      : changed(pair, asEquation(pair, name, expr), ['equations', end]);
  if (path) return { refused: TAKEN.value(name) };
  const place = lineReader(file).missing.find((m) => m.name === name);
  return add(pair, 'equations', { name, expr }, place?.index ?? end);
}

/** The path of the value of a component that an equation reads by the name of the component. */
function componentPath(file: FileSheet, name: string): EntryPath | undefined {
  const i = listOf(file, 'elements').findIndex((e) => e.name === name && e.kind !== 'unsupported');
  return i < 0 || entryOf(file, 'value', name) ? undefined : ['elements', i, 'value'];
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

/**
 * The change from `pair` to `rest` with a number as the value `name`. `rest` is the pair without the
 * equation `old`, which the number replaces. A component of that name gets the number. A value that has
 * a number already keeps it, because a line adds a value and its field changes it.
 */
function typeNumber(
  pair: Pair,
  rest: Pair,
  name: string,
  text: string,
  { name: was, label, unit, note }: Partial<FileEquation> = {},
): Change {
  let next = rest;
  let path = componentPath(rest.sheet, name);
  if (!path && !entryOf(rest.sheet, 'value', name)) {
    const value = { name, label, owner: 'choice', unit: was === name ? unit : undefined, note };
    const param = stated(Object.entries(value)) as unknown as FileParam;
    next = { ...rest, sheet: appended(rest.sheet, 'params', param) };
  }
  const definition = entryOf(next.sheet, 'value', name);
  if (definition?.[0] === 'equations') return { refused: TAKEN.value(name) };
  path ??= [...definition!, 'value'];
  const { param, value: present } = statedAt(next, path);
  const typed = changed(pair, withTyped(next, path, text), path);
  if (present === undefined || present === FIND) return typed;
  const { unit: of, displayUnit } = param
    ? unitsIn(param)
    : componentField(at(next.sheet, path.slice(0, 2)) as FileElement);
  const shown =
    typeof present === 'number' ? formatDisplay(present, of, displayUnit, false, true) : present;
  const fix = { line: `${name} = ${text}`, use: text };
  return refusedFor(`${name} is ${String(shown)} already.`, fix, typed);
}
