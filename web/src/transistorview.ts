// The transistors of a sheet file as the Viewer shows them: which of them share one entry, which of their
// values the designer chooses, and what sets each other value.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  GROUND,
  andList,
  nodeOfName,
  nodeVoltageName,
  sheetFile,
  type CalculatedValue,
} from '@gmid/mostab-core';
import { LENGTH_AXIS } from './dashboard';
import { idOf, type FieldView } from './filefields';
import type { CountedFile, FileRows, TransistorRow } from './filerows';
import { nodeName } from './labels';
import { sourceText } from './sumlist';

/** Transistors of a sheet that have one entry in the Viewer, because their length and their gm/ID are the
 *  same. The voltages and the size are those of the first one. */
export interface ViewedTransistor {
  readonly row: TransistorRow;
  /** Every one of them, the first one included. */
  readonly names: readonly string[];
  /** Those whose width is a multiple of the width of the first one. */
  readonly scaled: readonly string[];
}

/** A value of a transistor: a field where the designer chooses it, else what sets it. */
export interface ViewedValue {
  readonly field?: FieldView;
  /** The number that the field holds [SI]. */
  readonly number?: number;
  /** The name that the calculation has for the choice. */
  readonly choice?: string;
  /** What sets a value without a field, as a sentence: "KCL at node ibias sets it.". Absent until the sheet
   *  is calculated. */
  readonly setBy?: string;
  /** The id of the row or the field in the Design tab that has more. */
  readonly to: string;
}

/** How far apart two gm/ID can be that count as the same, relative to one of them. The two sides of a
 *  mirror have different drain voltages. */
const SAME_GM_ID = 0.02;

/** The entries of the Viewer, in the order of the rows. `gmIdOf` gives the calculated gm/ID of a
 *  transistor. */
export function viewedTransistors(
  { groups }: Pick<FileRows, 'groups'>,
  gmIdOf: (name: string) => number | undefined,
): ViewedTransistor[] {
  return groups.flatMap(({ kind, rows }) => {
    const entries: TransistorRow[][] = [];
    const entryOf = (name: unknown) => entries.find((e) => e.some((row) => row.name === name));
    for (const row of rows) {
      const entry = entryOf(row.width?.of);
      const isSame = (): boolean => {
        const [a, b] = [gmIdOf(entry![0].name), gmIdOf(row.name)];
        if (a === undefined || b === undefined) return kind !== 'same size';
        return Math.abs(a - b) <= SAME_GM_ID * Math.abs(a);
      };
      if (entry && entryOf(row.length) === entry && isSame()) entry.push(row);
      else entries.push([row]);
    }
    return entries.map((e) => ({
      row: e[0],
      names: e.map((row) => row.name),
      scaled: e.filter((row) => row.width?.factor).map((row) => row.name),
    }));
  });
}

/** How the calculation got a number, by its name, such as `M1.vgs`. */
export type HowOf = (name: string) => CalculatedValue | undefined;

/** The nodes of each voltage of a transistor whose current flows against the drawing. The end that is drawn as its
 *  drain acts as the source there. */
const VOLTAGES_AGAINST: Readonly<Record<string, readonly ('d' | 'g' | 's' | 'b')[]>> = {
  vgs: ['g', 'd'],
  vds: ['s', 'd'],
  vsb: ['d', 'b'],
};

/** The value `quantity` of a transistor, by the name that the tables have for it. What sets a value that
 *  the sheet does not state is what the calculation read, as the list of the number has it. With `isAgainst`, its
 *  current flows against the drawing, and the voltages are those of the channel. */
export function viewedValue(
  counted: Pick<CountedFile, 'pair' | 'file' | 'lines'>,
  rows: Pick<FileRows, 'messages' | 'itemFor'>,
  row: TransistorRow,
  quantity: string,
  howOf: HowOf,
  isAgainst = false,
): ViewedValue {
  const { file } = counted;
  const { length, width } = row;
  const own = idOf(row.path);
  const how = howOf(`${row.name}.${quantity}`);
  const { node, ...source } = sourceOf(how, row.name);
  const ofField = (field: FieldView): ViewedValue =>
    fieldValue(counted, rows, field) ?? {
      // No equation gives a length that the search found.
      ...(field.state === 'find' ? { setBy: 'The tool finds it.' } : {}),
      ...source,
      to: field.id,
    };

  const ends = isAgainst ? VOLTAGES_AGAINST[quantity] : undefined;
  if (ends) {
    const nodes = [...new Set(ends.flatMap((end) => row.entry[end] ?? []))].filter(
      (node) => node !== GROUND,
    );
    const names = nodes.map((node) => `V(${nodeName(node)})`);
    return {
      setBy: `${andList(names)} ${names.length > 1 ? 'set' : 'sets'} it.`,
      to: rows.itemFor(nodeVoltageName(nodes[0])).to,
    };
  }

  if (quantity === LENGTH_AXIS)
    return typeof length === 'string'
      ? { setBy: `${length} sets it.`, to: rowOf(file, length) ?? own }
      : ofField(length);
  const field = row.setBy.find((s) => s.quantity === quantity)?.field;
  if (field) return ofField(field);

  if (quantity === 'W' && width) {
    const { of, factor } = width;
    const times = factor && (factor.number ?? factor.text);
    return times === undefined
      ? { setBy: `${of} sets it.`, to: rowOf(file, of) ?? own }
      : { setBy: `${of} sets it: W is ${times} × ${of}.`, to: factor!.id };
  }
  return { ...source, to: node === undefined ? own : rows.itemFor(nodeVoltageName(node)).to };
}

/** What gave a number, with the node where it leads: that of the currents, or the first one whose voltage
 *  the number is made of. */
function sourceOf(
  how: CalculatedValue | undefined,
  of: string,
): Pick<ViewedValue, 'setBy'> & { readonly node?: string } {
  if (!how) return {};
  const atNode = 'law' in how && how.law === 'KCL' ? how.node : undefined;
  const nodes = how.kind === 'table' ? [] : how.parts.flatMap((p) => nodeOfName(p.name) ?? []);
  return { setBy: sourceText(how, of), node: atNode ?? nodes[0] };
}

/** What stands in a field of a row: a number that the designer chooses. A text with a mistake stays in its
 *  field, beside its message. Undefined where an equation or a search gives the value. */
function fieldValue(
  { pair, lines }: Pick<CountedFile, 'pair' | 'lines'>,
  { messages }: Pick<FileRows, 'messages'>,
  field: FieldView,
): ViewedValue | undefined {
  const { id, state, path } = field;
  const isEquation = state === 'typed' && field.number === undefined && !messages.has(id);
  if (state === 'find' || isEquation) return undefined;
  const { value, name } = sheetFile.statedAt(pair, path);
  const isChoice = lines.params.some((p) => p.name === name && p.role === 'choice');
  return {
    field,
    number: typeof value === 'number' ? value : undefined,
    choice: isChoice ? name : undefined,
    to: id,
  };
}

const rowOf = (file: sheetFile.FileSheet, name: string): string | undefined => {
  const entry = sheetFile.entryOf(file, 'part', name);
  return entry && idOf(entry);
};
