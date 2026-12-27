// The choices of a sheet with its design: each number that the designer picks, with the range in which it can
// change. The question about a topology is what its circuit can do with other numbers there. The design can hold
// a number, so that the question leaves it as it is.
//
// Pure; zero DOM.

import { countStatements, isEndless, type StatementCount, type StatementPlace } from '../count';
import { fingerChoices } from '../fingers';
import type { LinedSheet } from '../lines';
import { setBy } from '../setters';
import { addressOf, choicesIn, isInRange, nameAt, PATH_SEP } from '../types';
import { addressAt, fieldPath } from './address';
import { fieldAt } from './fields';
import { FIND, type FileRange } from './form';
import { statedAt, type Pair } from './pair';
import { pathOf } from './read';
import type { EntryPath } from './text';

export interface Choice {
  /** Where the design has it, such as `I_tail` or `in.gm_id`. */
  readonly address: string;
  /** The name that the calculation has for it. */
  readonly name: string;
  /** The path of its field in the sheet. */
  readonly path: EntryPath;
  /** Its number, `find` where the designer leaves it to the tool, or nothing yet. */
  readonly value?: number | typeof FIND;
  /** The values that the designer accepts. An end that is left out sets no limit. */
  readonly range: FileRange<number>;
  /** Whether the design holds the number, also while its field is empty. */
  readonly isHeld: boolean;
  /** Whether the number lies in the range. One that is held has no range to be in, and a value that is still to
   *  set or to find is not outside. */
  readonly isInRange: boolean;
  /** Whether only the range limits it, because no table and no supply does. */
  readonly isEndless: boolean;
  /** The ends that the range of an endless one lacks. A number that is held needs no range. */
  readonly noEnd: readonly ('min' | 'max')[];
  /** The transistors whose length or gm/ID it is, by their paths, such as `bias.ref`. */
  readonly of?: { readonly quantity: 'L' | 'gm_id'; readonly transistors: readonly string[] };
}

/** The choices of a sheet with its design, in the order of its values, and then those of its parts that are still
 *  to set and have no name. `lines` and `count` are those of the two. A value that the sheet itself leaves to
 *  the tool is no choice of the design. Neither is a finger width, because there is no table between two of
 *  them. */
export function choicesOf(
  pair: Pair,
  lines: LinedSheet,
  count: Pick<StatementCount, 'points' | 'left'> = countStatements(lines),
): Choice[] {
  const fingers = fingerChoices(lines);
  const places = choicesIn(lines).map(({ name }) => ({
    name,
    path: fieldPath(pair.sheet, addressOf(name)),
    at: { sheet: '', list: 'params', name } as StatementPlace,
  }));
  // No line states the others yet, so the count is the only one to name them.
  for (const { at } of count.left) {
    const path = at.sheet || at.list === 'params' ? undefined : pathOf(pair.sheet, at);
    if (path && fieldAt(pair.sheet, path)?.owner === 'choice')
      places.push({ name: nameAt(addressAt(pair.sheet, path)), path, at });
  }
  const quantityOf = ofTransistors(lines);
  return places.flatMap(({ name, path, at }): Choice[] => {
    const address = addressOf(name);
    if (!path || fingers.has(name)) return [];
    const { by, value, range: ends, held } = statedAt(pair, path);
    if (by === FIND) return [];
    const range = numbersIn(ends);
    const isHeld = held.held === true && value !== FIND;
    const isOpen = isEndless(count, at);
    const of = quantityOf(name);
    return [
      {
        ...{ address, name, path, range, isHeld, isEndless: isOpen },
        ...(typeof value === 'number' || value === FIND ? { value } : {}),
        isInRange: isHeld || typeof value !== 'number' || isInRange(value, range),
        noEnd:
          isHeld || !isOpen
            ? []
            : (['min', 'max'] as const).filter((end) => range[end] === undefined),
        ...(of ? { of } : {}),
      },
    ];
  });
}

/** Whose length or gm/ID a choice is, by its name. The transistors of the sheet itself come before those in its
 *  blocks. */
function ofTransistors(lines: LinedSheet): (name: string) => Choice['of'] {
  const setters = (['L', 'gm_id'] as const).map((quantity) => ({
    quantity,
    by: setBy(lines, quantity),
  }));
  return (name) => {
    const set = setters.find(({ by }) => by.has(name));
    if (set) {
      const paths = set.by.get(name)!.map(({ path }) => path.slice(0, -PATH_SEP.length));
      const [own, inBlocks] = [false, true].map((isIn) =>
        paths.filter((path) => path.includes(PATH_SEP) === isIn),
      );
      return { quantity: set.quantity, transistors: [...own, ...inBlocks] };
    }
    const [part, quantity] = partOf(addressOf(name));
    return part && (quantity === 'L' || quantity === 'gm_id')
      ? { quantity, transistors: [part] }
      : undefined;
  };
}

/** The part and the quantity in an address such as `bias.ref.gm_id`. The name of a value has no part. */
function partOf(address: string): [part: string, quantity: string] {
  const dot = address.lastIndexOf(PATH_SEP);
  return dot < 0 ? ['', address] : [address.slice(0, dot), address.slice(dot + PATH_SEP.length)];
}

/** The ends of a range that are numbers. */
const numbersIn = ({ min, max }: FileRange<string | number> = {}): FileRange<number> => ({
  ...(typeof min === 'number' ? { min } : {}),
  ...(typeof max === 'number' ? { max } : {}),
});
