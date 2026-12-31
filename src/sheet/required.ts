// What a result says of the voltages and the currents that a sheet requires of a circuit of known sizes. Such a
// circuit exists without what is required of it. So where it can't give that, the design does not comply, and this
// does not show that the circuit has no operating point. The circuit is asked twice for it (statedcircuit.ts), once
// with the required values and once without them. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import type { Circuit } from './circuit';
import { isLine } from './lines';
import { blockFor } from './solvecontext';
import { openByError } from './sizedvoltages';
import {
  fewest,
  statedCircuit,
  type PartWithout,
  type ProofLimits,
  type RequiredEntry,
  type StatedCircuit,
} from './statedcircuit';
import {
  heldIn,
  isWithinTableError,
  pathOfItem,
  pointerTo,
  withHeld,
  type HeldValue,
  type Item,
  type ItemRef,
  type NoPointDirection,
} from './states';
import { PATH_SEP } from './types';
import { isContradicted, isProof } from './verdict';

/** Whether an entry says something of the voltages and the currents of the circuit. */
export const isOfCircuit = ({ line }: RequiredEntry): boolean => !!line?.size;

/** Entries as a cause names them for a reader of the sheets at `levels` (HeldValue). A size can follow from a
 *  required value, such as a width from a required current. No circuit is left without that value, so it is one of
 *  the design, and no entry is named. */
export const heldBy = (
  { atEnds, isSizedByRequired }: StatedCircuit,
  entries: readonly RequiredEntry[],
  levels: readonly string[],
): HeldValue[] =>
  (isSizedByRequired(entries) ? [] : entries).map((entry) => {
    const { path, name, value, unit, equals, loop } = entry;
    // With one more value to hold, the ends of this one show nothing.
    const ends = entries.length === 1 ? atEnds(entry) : undefined;
    return {
      path: blockFor(levels)(path),
      name,
      ...(value === undefined ? {} : { value }),
      ...(unit === undefined ? {} : { unit }),
      ...(equals === undefined ? {} : { equals }),
      ...(loop ? { by: loop.by } : {}),
      ...(ends ? { atEnds: ends } : {}),
    };
  });

/**
 * A result of a circuit that has no numbers, or of which an item proves that it has no operating point. Each proof
 * gets the required values that it needs (heldIn), and it gets none where the circuit has no operating point without
 * them either. Where no item proves anything although the circuit can't give these values, one more says so, on the
 * first of them. A sheet with a statement that is wrong or one too many says nothing certain, so its result stays.
 */
export function withRequired<R extends { readonly items?: readonly Item[] }>(
  res: R,
  circuitOf: () => Circuit,
  hasNumbers: boolean,
): R {
  const { items = [] } = res;
  const isProved = (i: Item): boolean => i.status === 'failed' && isProof(i.cause);
  const hasProof = items.some(isProved);
  if (hasNumbers && !hasProof) return res;
  if (isContradicted(items.flatMap((i) => (i.status === 'failed' ? [i] : [])))) return res;
  const circuit = circuitOf();
  if (isLine(circuit.top.at)) return res;
  const stated = statedCircuit(circuit);
  const { required, isKnown, canHaveOne } = stated;
  const entries = required.filter(isOfCircuit);
  const isMissed = canHaveOne(entries) === false;
  if (!isMissed && !hasProof) {
    const near = isKnown ? withNearMiss(items, stated) : undefined;
    return near ? { ...res, items: near } : res;
  }
  if (!isMissed && !(isKnown && required.length)) return res;
  const least = canHaveOne([]) === false ? [] : isMissed ? fewestOf(stated, entries) : undefined;
  /** The fewest entries that a proof needs. Each part of a circuit can miss a value of its own, so the entries that
   *  the proof has already come first. */
  const needed = (i: Item, held: readonly HeldValue[]): readonly RequiredEntry[] => {
    const own = held.flatMap((h) => entryOf(entries, i, h) ?? []);
    return own.length && canHaveOne(own) === false ? fewestOf(stated, own) : (least ?? required);
  };
  const named = items.map((i): Item => {
    if (i.status !== 'failed' || !isProved(i)) return i;
    const held = heldIn(i.cause);
    if (!least && held.length) return i;
    return {
      ...i,
      cause: withHeld(i.cause, heldBy(stated, needed(i, held), [levelOf(i)])),
    } as Item;
  });
  // A part of the circuit without an operating point of its own needs a proof of its own.
  const isTold = (i: Item): boolean =>
    i.status === 'failed' && isProved(i) && (least?.length !== 0 || !heldIn(i.cause).length);
  if (named.some(isTold)) return { ...res, items: named };
  const without = least ?? [];
  return {
    ...res,
    items: stated
      .partsWithout(without)
      .reduce((all, part) => withNoPoint(all, stated, without, part, { shown: true }), items),
  };
}

/**
 * The items of a circuit that can't give its required values on the tables as they are, although the error of the
 * tables allows it. The design misses these values by less than that error. A transistor there has no operating
 * point, and it can ask its table for a current that it does not have. This is the same miss, so it waits on it.
 * Undefined where the circuit is another one.
 */
function withNearMiss(items: readonly Item[], stated: StatedCircuit): readonly Item[] | undefined {
  const { required, canHaveOne } = stated;
  const isEmpty = (entries: readonly RequiredEntry[]): boolean =>
    canHaveOne(entries, undefined, 'table') === false;
  const entries = required.filter(isOfCircuit);
  if (canHaveOne(entries) !== true || !isEmpty(entries)) return undefined;
  if (isEmpty([])) return withMissOf(items, stated, []);
  // Each output of a circuit can miss a value of its own.
  let [told, left]: [readonly Item[], readonly RequiredEntry[]] = [items, entries];
  while (isEmpty(left)) {
    const least = fewestOf(stated, left, 'table');
    const next = withMissOf(told, stated, least);
    if (!next) return undefined;
    told = next;
    left = left.filter((e) => !least.includes(e));
  }
  return told;
}

/** The items with each such miss, of the fewest values that the tables do not allow together. */
function withMissOf(
  items: readonly Item[],
  stated: StatedCircuit,
  least: readonly RequiredEntry[],
): readonly Item[] | undefined {
  const parts = stated.partsWithout(least, 'table');
  const told = parts.reduce((all, part) => withMissIn(all, stated, least, part) ?? all, items);
  return told === items ? undefined : told;
}

/** The items with the miss of one part of the circuit. */
function withMissIn(
  items: readonly Item[],
  stated: StatedCircuit,
  least: readonly RequiredEntry[],
  part: PartWithout,
): Item[] | undefined {
  const { nodes, devices } = part;
  const isNear = (i: Item): i is Failed =>
    i.status === 'failed' &&
    (i.cause.kind === 'no-point' || i.cause.kind === 'impossible') &&
    isWithinTableError(i.cause);
  const isAtNode = (i: Item): boolean =>
    nodes.some(({ sheet, name }) => sheet === levelOf(i) && nodeVoltageName(name) === i.name);
  const known = items.filter(isNear).find(isAtNode);
  const direction = openByError([...devices.values()], { source: { simulate: 'design' } });
  const told = known
    ? items.map((i) => (i === known ? withValues(known, stated, least) : i))
    : withNoPoint(items, stated, least, part, direction);
  const miss = told.filter(isNear).find((i) => !items.includes(i)) ?? known;
  if (!miss) return undefined;
  const waitsOn = pointerTo(miss);
  const isAfter = (i: ItemRef): boolean =>
    i.kind === 'transistor' && devices.has(pathOfItem(i) + PATH_SEP);
  return told.map((i): Item => {
    if (i.status === 'failed' && isAfter(i)) {
      const { cause: _, ...of } = i;
      return { ...of, status: 'withheld', on: [waitsOn] };
    }
    if (i.status !== 'withheld' || !i.on.some(isAfter)) return i;
    return { ...i, on: [...i.on.filter((o) => !isAfter(o)), waitsOn] };
  });
}

type Failed = Extract<Item, { readonly status: 'failed' }>;

/** A miss with the required values that it follows from, where it does not name them yet. */
const withValues = (i: Failed, stated: StatedCircuit, held: readonly RequiredEntry[]): Item =>
  heldIn(i.cause).length
    ? i
    : { ...i, cause: withHeld(i.cause, heldBy(stated, held, [levelOf(i)])) };

/** Items with the one that says that a part of a circuit has no operating point with the required values `held`. */
function withNoPoint(
  items: readonly Item[],
  stated: StatedCircuit,
  held: readonly RequiredEntry[],
  { nodes, closest }: PartWithout,
  direction: NoPointDirection,
): readonly Item[] {
  /** The proof as an item names it, with the paths from the sheet of the item. */
  const causeAt = (level: string) => {
    const values = heldBy(stated, held, [level]);
    const members = nodes
      .map(({ sheet, name }) => ({
        path: blockFor([level])(sheet),
        unknown: nodeVoltageName(name),
      }))
      .filter((m) => !values.some((h) => h.name === m.unknown && isSame(h.path, m.path)));
    // The names of the parts at the node are those of the top sheet.
    const at = closest && level === '' ? { closest } : {};
    const data = { members, range: stated.range, held: values, direction, ...at } as const;
    return { kind: 'no-point', data } as const;
  };
  const { members, held: values } = causeAt('').data;
  // A search for one of these voltages can fail for a reason of its own, such as a range without a length. The
  // proof says more than that.
  const isAmong = (i: Item): boolean =>
    i.kind === 'search' &&
    i.status === 'failed' &&
    members.some((m) => m.unknown === i.name && isSame(m.path, i.path));
  if (items.some(isAmong))
    return items.map((i) => (isAmong(i) ? { ...i, cause: causeAt(levelOf(i)) } : i)) as Item[];
  const [on] = [...values, ...members.map(({ path, unknown }) => ({ path, name: unknown }))];
  // Where sources hold every node of that part, no voltage that is to be found can say so.
  if (!on) return items;
  const { path, name } = on;
  const item: Item = { kind: 'value', path, name, status: 'failed', cause: causeAt('') };
  // An equation that the sheet requires a number of has an item already.
  const others = items.filter(
    (i) => !(i.kind === 'value' && i.name === name && isSame(i.path, path)),
  );
  return [...others, item];
}

/** The entry that a value in the cause of an item is about (heldBy). */
export function entryOf(
  entries: readonly RequiredEntry[],
  i: ItemRef,
  { path: at, name: of }: HeldValue,
): RequiredEntry | undefined {
  const pathOf = blockFor([levelOf(i)]);
  return entries.find(({ path, name }) => name === of && isSame(at, pathOf(path)));
}

/** The path of the sheet that an item is in. */
export const levelOf = ({ path }: ItemRef): string => path.map((name) => name + PATH_SEP).join('');

const isSame = (a: readonly string[], b: readonly string[]): boolean =>
  a.join(PATH_SEP) === b.join(PATH_SEP);

/** The fewest of some entries that a circuit can't give together. */
const fewestOf = (
  { canHaveOne }: StatedCircuit,
  entries: readonly RequiredEntry[],
  limitsBy?: ProofLimits,
): readonly RequiredEntry[] =>
  fewest(entries, (left) => !!left.length && canHaveOne(left, undefined, limitsBy) === false);
