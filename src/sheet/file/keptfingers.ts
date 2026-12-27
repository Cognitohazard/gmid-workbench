// The finger width of each transistor through an edit that is about something else, such as the removal of the
// transistor that it matches. One rule says which transistor has whose finger width (../fingers.ts), so it is
// read before and after the edit, and a transistor that would change states the finger width that it had.
//
// Pure; zero DOM.

import { isSameFinger } from '../../finger';
import { fingerOf, fingersFrom, matchesIn, withFingers } from '../fingers';
import { FINGER } from '../lines';
import { entryOf } from './entries';
import { inDesign, inSheet, statedAt, type Pair } from './pair';
import { readSheet } from './read';

/** The finger width of a transistor [m], with the transistor or the sheet that states it (fingersFrom) and the
 *  transistor that it matches. */
interface Finger {
  readonly width?: number;
  readonly by?: string;
  readonly match?: string;
}

function fingersIn({ sheet, design }: Pair): ReadonlyMap<string, Finger> {
  const { lines } = readSheet(sheet, design);
  if (!lines) return new Map();
  const [by, matches] = [fingersFrom(lines), matchesIn(lines)];
  return new Map(
    withFingers(lines).transistors.map((t) => [
      t.name,
      { width: fingerOf(t), by: by.get(t.name), match: matches.get(t.name) },
    ]),
  );
}

const isSame = (a: number | undefined, b: number | undefined): boolean =>
  Object.is(a, b) || (a !== undefined && b !== undefined && isSameFinger(a, b));

/**
 * The pair `after` an edit of `before`, in which each transistor still has the finger width that it had. One that
 * would get another one reads the transistor that states it. Where that one is gone, the first of them states what
 * it stated, and the others read the first one. With `isOwn`, each of them gets the number and reads no other one.
 */
export function withFingersKept(before: Pair, after: Pair, isOwn = false): Pair {
  const had = fingersIn(before);
  if (![...had.values()].some(({ by }) => by !== undefined)) return after;
  let next = after;
  const told = new Set<string>();
  /** The transistor that states now what another one stated before. */
  const heirs = new Map<string, string>();
  for (;;) {
    const has = fingersIn(next);
    const moved = new Map(
      [...has].filter(([name, { width }]) => {
        const was = had.get(name)?.width;
        return was !== undefined && !told.has(name) && !isSame(was, width);
      }),
    );
    // One that matches another one of them follows it once that one has its finger width again.
    const isFirst = ({ match }: Finger): boolean => match === undefined || !moved.has(match);
    const [name] = [...moved].find(([, finger]) => isFirst(finger)) ?? [...moved][0] ?? [];
    if (name === undefined) return next;
    told.add(name);

    const { width, by = '' } = had.get(name)!;
    const at = [...entryOf(next.sheet, 'part', name)!, FINGER];
    const holder = [by, heirs.get(by)].find((of) => of && of !== name && has.has(of));
    const said = statedAt(before, [...(entryOf(before.sheet, 'part', by) ?? []), FINGER]).by;
    const tie = isOwn || !holder ? [] : [inSheet(next, at, `${holder}.${FINGER}`)];
    const text = typeof said === 'string' ? [inSheet(next, at, said)] : [];
    const number = Number.isFinite(width)
      ? [inDesign(inSheet(next, at, undefined), `${name}.${FINGER}`, { value: width })]
      : [];
    const ways = isOwn ? [...number, ...text] : [...tie, ...text, ...number];
    next = ways.find((way) => isSame(width, fingersIn(way).get(name)?.width)) ?? next;
    if (!heirs.has(by)) heirs.set(by, name);
  }
}
