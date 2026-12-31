// A row of fields as data: each number, name or reason with the words above it. FieldRow.svelte draws it, and it knows
// nothing of what the fields are about.

import type { Item } from './filefields';
import type { ErrorMark } from './errorHost.svelte';
import type { MarkedLine } from './resultWords.svelte';

/** What a press on a part of a field asks for. The panel that shows the row does it. */
export type RowAction =
  /** Opens the dialog that loads a table, the netlist of the design, or the list of the operating points. */
  | { readonly do: 'load' | 'simulate' | 'points' }
  /** Looks for the open length again, or takes the numbers of the example. */
  | { readonly do: 'find' | 'example' }
  /** Opens the field that states a feedback loop around a node. */
  | { readonly do: 'feedback'; readonly node: string }
  /** Types a number for a value of the design. */
  | { readonly do: 'type'; readonly name: string; readonly value: number }
  /** Shows the row of a requirement. */
  | { readonly do: 'check'; readonly id: string }
  /** Gives some transistors a table. */
  | { readonly do: 'bind'; readonly paths: readonly string[]; readonly binding: string };

/** Some words of a field: a line of the core, or safe HTML. */
export interface RowPart {
  readonly line?: MarkedLine;
  readonly html?: string;
  readonly action?: RowAction;
  readonly isButton?: true;
  /** The key of the list that a press opens. */
  readonly list?: string;
  /** What the pointer shows, and what a screen reader hears in place of the words. */
  readonly title?: string;
  readonly spoken?: string;
}

export interface RowField {
  readonly name: readonly RowPart[];
  /** The name is there for a screen reader only, because the value says it. */
  readonly isNameHidden?: true;
  readonly value?: readonly RowPart[];
  /** Names of fields or rows in place of a value, each a link to its own. */
  readonly items?: readonly Item[];
  /** The look and the glyph before the value. */
  readonly mark?: readonly [look: string, glyph: string, ...rest: string[]];
  /** The value has no number, so its place is hatched. */
  readonly isOpen?: true;
  /** What the pointer shows over the field, such as the corner that it is from. */
  readonly title?: string;
  /** What stands small after the value. */
  readonly small?: string;
  /** The error of the tables. A press on it opens its reason. */
  readonly error?: {
    readonly text: string;
    readonly of?: ErrorMark | undefined;
    readonly about: string;
  };
  /** The value is words, which can take several lines. */
  readonly isWords?: true;
  /** It belongs to the field before it, so nothing parts the two. */
  readonly isSame?: true;
  /** A narrow window breaks the row before it. */
  readonly startsGroup?: true;
}

const text = (words: string): RowPart => ({ line: [{ kind: 'text', text: words }] });

/** A field with a name in plain words. */
export const named = (name: string, field: Omit<RowField, 'name'>): RowField => ({
  name: [text(name)],
  ...field,
});

/** A reason in words, without a name above it. */
export const wordsField = (line: MarkedLine, spoken = 'reason'): RowField =>
  named(spoken, { isNameHidden: true, isWords: true, value: [{ line }] });

/** The fields with the first of them at the start of a group. */
export const group = (fields: readonly RowField[]): RowField[] =>
  fields.map((field, k) => (k ? field : { ...field, startsGroup: true }));

/** The groups of a row, which begin where a field says so. The fields of one cell stay side by side. */
export function groupsOf(fields: readonly RowField[]): [RowField, ...RowField[]][][] {
  const groups: [RowField, ...RowField[]][][] = [];
  for (const field of fields) {
    const group = groups.at(-1);
    if (!group || field.startsGroup) groups.push([[field]]);
    else if (field.isSame) group.at(-1)!.push(field);
    else group.push([field]);
  }
  return groups;
}
