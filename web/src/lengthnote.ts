// The words at a length that its tables don't store (lengthsBetween). The numbers of a transistor are then
// read between two stored lengths. It is a note and no mistake, so it changes no count and no verdict.

import {
  andList,
  lengthText,
  type ConditionKey,
  type LengthBetween,
  type StoredAround,
} from '@gmid/mostab-core';

/** The lengths that a sheet reads between two stored ones, and the conditions at which that was asked. */
export interface LengthsRead {
  readonly lengths: readonly LengthBetween[];
  readonly keys: readonly ConditionKey[];
  /** A condition in words, such as "ss · −40 °C". */
  readonly conditionName: (key: ConditionKey) => string;
}

type Reads = LengthBetween['reads'];
type Checked = Pick<LengthsRead, 'keys' | 'conditionName'>;

/** Two names at most, and how many more there are, because the line stands in a narrow row. */
const someNames = ([first, ...others]: readonly string[]): string =>
  others.length ? `${first} and ${others.length > 1 ? `${others.length} more` : others[0]}` : first;

/** At which of the conditions the tables don't store it, and how the end of the sentence says that. There
 *  are no words for it where that is so at all of them. */
function whereOf(reads: Reads, { keys, conditionName }: Checked): { at: string; there: string } {
  const some = keys.filter((key) => reads.some(({ missingAt }) => missingAt.includes(key)));
  if (some.length === keys.length) return { at: '', there: '' };
  const at =
    some.length === 1 ? conditionName(some[0]) : `${some.length} of ${keys.length} conditions`;
  return { at: ` at ${at}`, there: ' there' };
}

/** The nearest stored lengths, the shorter one first. */
export const storedLengths = ({ below, above }: StoredAround): number[] =>
  [below, above].filter((l) => l !== undefined);

/** The one selected table, without a sheet. */
const ONE_TABLE: Checked = { keys: [], conditionName: () => '' };

/** The note at a length, as plain text: "300 nm is not in the table, so its values are estimated." It names
 *  the transistors only where the tables of others store the length. */
export function lengthNote(
  { length, reads = [] }: { readonly length: number; readonly reads?: Reads },
  checked = ONE_TABLE,
): string {
  const missing = reads.filter(({ missingAt }) => missingAt.length);
  const { at, there } = whereOf(missing, checked);
  const names = someNames(missing.map(({ device }) => device));
  const [of, whose] =
    missing.length === reads.length
      ? ['', 'its values']
      : [` of ${names}`, missing.length > 1 ? 'their values' : `the values of ${names}`];
  return `${lengthText(length)} is not in the table${of}${at}, so ${whose} are estimated${there}.`;
}

/** What a note adds about a length that an equation gives or that the tool finds, because no button can
 *  change it. */
export function storedNote(around: StoredAround): string {
  const lengths = storedLengths(around).map(lengthText);
  return lengths.length ? ` The table has ${andList(lengths)}.` : '';
}

/** The note at a block that holds such lengths itself: "L of M3, 300 nm, is not in the table, …". `lengths`
 *  are those of one block, and the names are the ones in the block. */
export function blockNote(lengths: readonly LengthBetween[], checked: Checked): string {
  const reads = lengths.flatMap(({ length, reads }) =>
    reads.flatMap(({ device, missingAt }) =>
      missingAt.length
        ? [{ name: device.slice(device.indexOf('.') + 1), length, device, missingAt }]
        : [],
    ),
  );
  const { at, there } = whereOf(reads, checked);
  const [{ name, length }, ...others] = reads;
  return others.length
    ? `L of ${name} and ${others.length} more are not in the table${at}, so their values are estimated${there}.`
    : `L of ${name}, ${lengthText(length)}, is not in the table${at}, so its values are estimated${there}.`;
}
