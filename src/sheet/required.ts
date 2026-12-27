// What a result says of the voltages and the currents that a sheet requires of a circuit of known sizes. Such a
// circuit exists without what is required of it. So where it can't give that, the design does not comply, and this
// does not show that the circuit has no operating point. The circuit is asked twice for it (statedcircuit.ts), once
// with the required values and once without them. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import type { Circuit } from './circuit';
import { isLine } from './lines';
import { blockFor } from './solvecontext';
import { statedCircuit, type RequiredEntry, type StatedCircuit } from './statedcircuit';
import { heldIn, withHeld, type HeldValue, type Item } from './states';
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
  circuit: Circuit,
  hasNumbers: boolean,
): R {
  const { items = [] } = res;
  const isProved = (i: Item): boolean => i.status === 'failed' && isProof(i.cause);
  const hasProof = items.some(isProved);
  if ((hasNumbers && !hasProof) || isLine(circuit.top.at)) return res;
  if (isContradicted(items.flatMap((i) => (i.status === 'failed' ? [i] : [])))) return res;
  const stated = statedCircuit(circuit);
  const { required, isKnown, canHaveOne, nodesWithout, range } = stated;
  const entries = required.filter(isOfCircuit);
  const isMissed = canHaveOne(entries) === false;
  if (!isMissed && !(hasProof && isKnown && required.length)) return res;
  const least = canHaveOne([]) === false ? [] : isMissed ? leastOf(stated, entries) : undefined;
  /** The fewest entries that a proof needs. Each part of a circuit can miss a value of its own, so the entries that
   *  the proof has already come first. */
  const needed = (i: Item, held: readonly HeldValue[]): readonly RequiredEntry[] => {
    const pathOf = blockFor([levelOf(i)]);
    const own = entries.filter(({ path, name }) =>
      held.some((h) => h.name === name && isSame(h.path, pathOf(path))),
    );
    return own.length && canHaveOne(own) === false ? leastOf(stated, own) : (least ?? required);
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
  const none = nodesWithout(least ?? []);
  /** The proof as an item names it, with the paths from the sheet of the item. */
  const causeAt = (level: string) => {
    const held = heldBy(stated, least ?? [], [level]);
    const members = none
      .map(({ sheet, name }) => ({
        path: blockFor([level])(sheet),
        unknown: nodeVoltageName(name),
      }))
      .filter((m) => !held.some((h) => h.name === m.unknown && isSame(h.path, m.path)));
    const data = { members, range, held, direction: { shown: true } } as const;
    return { kind: 'no-point', data } as const;
  };
  const { members, held } = causeAt('').data;
  // A search for one of these voltages can fail for a reason of its own, such as a range without a length. The
  // proof says more than that.
  const isAmong = (i: Item): boolean =>
    i.kind === 'search' &&
    i.status === 'failed' &&
    members.some((m) => m.unknown === i.name && isSame(m.path, i.path));
  if (items.some(isAmong)) {
    const proved = items.map((i) => (isAmong(i) ? { ...i, cause: causeAt(levelOf(i)) } : i));
    return { ...res, items: proved as Item[] };
  }
  const [on] = [...held, ...members.map(({ path, unknown }) => ({ path, name: unknown }))];
  // Where sources hold every node of that part, no voltage that is to be found can say so.
  if (!on) return res;
  const { path, name } = on;
  const item: Item = { kind: 'value', path, name, status: 'failed', cause: causeAt('') };
  // An equation that the sheet requires a number of has an item already.
  const others = items.filter(
    (i) => !(i.kind === 'value' && i.name === name && isSame(i.path, path)),
  );
  return { ...res, items: [...others, item] };
}

/** The path of the sheet that an item is in. */
const levelOf = ({ path }: Item): string => path.map((name) => name + PATH_SEP).join('');

const isSame = (a: readonly string[], b: readonly string[]): boolean =>
  a.join(PATH_SEP) === b.join(PATH_SEP);

/** The fewest of some entries that a circuit can't give together. One that it can't give alone says more than
 *  all of them. */
const leastOf = (
  { canHaveOne }: StatedCircuit,
  entries: readonly RequiredEntry[],
): readonly RequiredEntry[] =>
  entries.reduce((left, entry) => {
    const others = left.filter((x) => x !== entry);
    return others.length && canHaveOne(others) === false ? others : left;
  }, entries);
