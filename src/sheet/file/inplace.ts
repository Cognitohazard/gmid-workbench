// Two changes that a hint of the screen offers in one step. One types a value that the typed ones fix only
// weakly, in place of one of them. The other says which port a feedback loop outside the sheet drives.
//
// Pure; zero DOM.

import { countStatements } from '../count';
import { flatCircuit, nodesIn } from '../flat';
import type { LinedSheet } from '../lines';
import { treeOf } from '../structure';
import { GROUND } from '../types';
import { fieldPath, numberOf } from './address';
import { changed, setKey, typeValue, type Change } from './change';
import { at, keysOf, listOf } from './entries';
import { fieldAt } from './fields';
import { FIND, type FileSheet } from './form';
import { nodeVoltage, reads } from './names';
import { filled, inDesign, statedAt, withNumber, type Pair } from './pair';
import { readSheet } from './read';
import { withoutStatement } from './remove';
import type { EntryPath } from './text';
import type { Refused } from './typed';

// ---------------------------------------------------------------------------------------------
// A value in place of another one
// ---------------------------------------------------------------------------------------------

const NOT_OPEN: Refused = { refused: 'The design needs this number. Type another one.' };

/** The digits of a number that the tool types, as many as the screen shows. */
const DIGITS = 4;
const shown = (value: number): number => Number(value.toPrecision(DIGITS));

/** Whether the tool searches the whole table or the whole circuit for a value, so it needs no range. */
const needsNoRange = (unit: string | undefined): boolean => unit === 'V' || unit === '1/V';

/** Whether a value of the sheet is a length. The tool finds only a length that a table stores. */
const isLength = (sheet: FileSheet, name: string): boolean =>
  listOf(sheet, 'transistors').some((t) => {
    const length = at(t, ['L']);
    return typeof length === 'string' && reads(length, name);
  });

/** How many things a designer still has to do before the sheet describes one design. */
function openThings({ sheet, design }: Pair): number {
  const { lines } = readSheet(sheet, design);
  if (!lines) return Infinity;
  const { left, tooMany, noRange, unread, choices } = countStatements(lines);
  return left.length + tooMany.length + noRange.length + unread.length + choices;
}

/** The pair without the typed number at `path`, so that the rest of the sheet gives it. A statement about a result
 *  or a transistor goes. Anything else is a value of its own, so the tool finds it. */
function opened(pair: Pair, path: EntryPath): Pair | Refused {
  const { param, unit = param?.unit, address, value, range } = openedAt(pair, path);
  const isLengthHere = path[0] === 'transistors' && path[2] === 'L';
  if (isLengthHere || (param && isLength(pair.sheet, address))) return NOT_OPEN;
  const isStatement = !param && (path[0] === 'required' || path[0] === 'transistors');
  const next = typeValue(pair, path, isStatement ? '' : FIND);
  if ('refused' in next) return next;
  if (isStatement || range || needsNoRange(unit) || value === undefined) return next.pair;
  const ends = [value / 2, value * 2].map(shown).sort((a, b) => a - b);
  const { address: now, held } = statedAt(next.pair, path);
  return inDesign(next.pair, now, { ...held, range: { min: ends[0], max: ends[1] } });
}

/** What stands at a path, with its unit, and its range where that has two ends around the number. */
function openedAt(pair: Pair, path: EntryPath) {
  const { param, address, value, range } = statedAt(pair, path);
  const [min, number, max] = [range?.min, value, range?.max].map(numberOf);
  const isAround =
    min !== undefined &&
    max !== undefined &&
    number !== undefined &&
    min <= number &&
    number <= max;
  const { unit } = fieldAt(pair.sheet, path) ?? {};
  return { param, unit: param?.unit ?? unit, address, value: number, range: isAround };
}

/**
 * Types a value that the others fix only weakly with the number that it has in the design, and leaves one of the
 * others open in its place. The design stays the same, up to the digits of that number. Both values have their
 * addresses, such as `V(g)` and `M2.id`.
 *
 * A required value or a statement of a transistor goes. A value of its own, such as a ratio or a current, is found by
 * the tool in a range from half to twice its number. It is refused where the tool can't find the other value, such as
 * a length or a supply, or where the sheet then describes no single design.
 */
export function typeInPlace(
  pair: Pair,
  loose: { readonly name: string; readonly value: number },
  other: string,
): Change {
  const [to, from] = [loose.name, other].map((address) => fieldPath(pair.sheet, address));
  const field = to && fieldAt(pair.sheet, to);
  if (!field || !from) return NOT_OPEN;
  const next = opened(pair, from);
  if ('refused' in next) return next;
  const typed = withNumber(next, to, field, { value: shown(loose.value) });
  return openThings(typed) > openThings(pair) ? NOT_OPEN : changed(pair, typed, to);
}

// ---------------------------------------------------------------------------------------------
// A feedback loop outside the sheet
// ---------------------------------------------------------------------------------------------

const linesOf = ({ sheet, design }: Pair): LinedSheet | undefined => readSheet(sheet, design).lines;

/** The nodes that a loop holds together with `node`, because one required line reads them all, such as the mean of
 *  two outputs. Empty where no required line reads the node. */
function heldTogether(lines: LinedSheet, node: string): readonly string[] {
  const tree = treeOf(lines);
  const read = keysOf(lines.required).map((left) => tree.nodesRead(left));
  return read.find((nodes) => nodes.includes(node)) ?? [];
}

/** The nodes of a sheet that a loop can drive: its ports, and each other node that only gates connect to. */
function inputsOf(lines: LinedSheet): readonly string[] {
  const { devices, elements } = flatCircuit(treeOf(lines).levels.values());
  const fed = new Set([
    GROUND,
    ...devices.flatMap(({ on: { d, s } }) => [d, s]),
    ...elements.flatMap(({ element, from, to }) => (element.kind === 'C' ? [] : [from, to])),
  ]);
  const gates = new Set(devices.map(({ on: { g } }) => g).filter((node) => !fed.has(node)));
  const own = [...nodesIn(lines)].filter((node) => gates.has(node));
  return [...new Set([...(lines.ports ?? []), ...own])];
}

/** What a sheet says of the feedback around one of its nodes. */
export interface FeedbackField {
  /** The port that the loop drives. */
  readonly port?: string;
  /** Each input that it can drive: one whose voltage nobody typed and that no other loop drives. */
  readonly ports: readonly string[];
  /** Whether the sheet requires a voltage of the node. A loop needs one. */
  readonly isRequired: boolean;
}

/** What the sheet says of the feedback around a node, for the field of the screen. */
export function feedbackOf(pair: Pair, node: string): FeedbackField | undefined {
  const lines = linesOf(pair);
  if (!lines) return undefined;
  const { imposed = {} } = filled(pair);
  const feedback = pair.sheet.feedback ?? {};
  const together = heldTogether(lines, node);
  const byOthers = new Set(
    keysOf(feedback).flatMap((n) => (together.includes(n) ? [] : feedback[n])),
  );
  const isFree = (port: string): boolean => {
    const { value } = statedAt(pair, ['imposed', port]);
    return !Object.hasOwn(imposed, port) || value === undefined || value === FIND;
  };
  const ports = inputsOf(lines).filter(
    (port) => port !== node && !byOthers.has(port) && isFree(port),
  );
  return {
    ...(Object.hasOwn(feedback, node) ? { port: feedback[node] } : {}),
    ports,
    isRequired: together.length > 0,
  };
}

/**
 * Says that a feedback loop outside the sheet holds a node and drives `port`, or without `port` that none does. The
 * voltage of the port then follows from the node, so the tool no longer looks for it. Without the loop, the tool
 * finds it again. Nodes that one required line reads together have one loop. An input that the sheet does not list
 * as a port becomes one, because a loop outside the sheet drives it.
 */
export function setFeedback(pair: Pair, node: string, port?: string): Change {
  const lines = linesOf(pair);
  const together = lines ? heldTogether(lines, node) : [];
  if (!together.length)
    return { refused: `A loop needs a required voltage. Type ${nodeVoltage(node)} first.` };
  const before = pair.sheet.feedback ?? {};
  const was = Object.hasOwn(before, node) ? before[node] : undefined;
  const others = Object.entries(before).filter(([n]) => !together.includes(n));
  const now = [...others, ...(port ? together.map((n) => [n, port]) : [])];
  const said = setKey(pair, ['feedback'], now.length ? Object.fromEntries(now) : undefined);
  if ('refused' in said) return said;
  let next = said.pair;
  const { ports = [] } = pair.sheet;
  if (port && !ports.includes(port)) {
    const listed = setKey(next, ['ports'], [...ports, port]);
    if ('refused' in listed) return listed;
    next = listed.pair;
  }
  if (was !== undefined && was !== port) {
    const found = typeValue(next, ['imposed', was], FIND);
    // A voltage that the application gives, such as a reference, is left to the designer.
    if (!('refused' in found)) next = found.pair;
  }
  if (port && at(next.sheet, ['imposed', port]) !== undefined)
    next = withoutStatement(next, ['imposed', port]);
  return changed(pair, next, ['feedback']);
}
