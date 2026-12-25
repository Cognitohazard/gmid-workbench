// The transistors of a sheet file as the Viewer shows them: which of them share one entry, which of their
// values the designer chooses, and what sets each other value.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import { GROUND, andList, nodeVoltageName, sheetFile } from '@gmid/mostab-core';
import { GM_ID, LENGTH_AXIS } from './dashboard';
import { idOf, type FieldView } from './filefields';
import {
  balancesOfCurrent,
  nodeName,
  type CountedFile,
  type FileRows,
  type TransistorRow,
} from './filerows';
import { htmlPlain, qPlain } from './labels';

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
  /** What sets a value without a field, as a sentence without its period: "KCL at ibias sets it". */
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

/** The two nodes of each voltage of a transistor. */
const VOLTAGES: Readonly<Record<string, readonly ['d' | 'g' | 's', 's' | 'b']>> = {
  vgs: ['g', 's'],
  vds: ['d', 's'],
  vsb: ['s', 'b'],
};
/** The quantities that set the operating point of a transistor at its voltages. */
const OF_POINT = [GM_ID, 'vstar', 'ft'];

/** The value `quantity` of a transistor, by the name that the tables have for it. */
export function viewedValue(
  counted: Pick<CountedFile, 'file' | 'lines'>,
  rows: Pick<FileRows, 'notes' | 'messages' | 'itemFor'>,
  row: TransistorRow,
  quantity: string,
): ViewedValue {
  const { file } = counted;
  const { itemFor } = rows;
  const own = idOf(row.path);
  const setBy = (names: readonly string[], to = own): ViewedValue => ({
    setBy: `${andList(names)} ${names.length > 1 ? 'set' : 'sets'} it`,
    to,
  });

  const ends = VOLTAGES[quantity]?.flatMap((k) => row.entry[k] ?? []);
  if (ends) {
    const nodes = ends.filter((node, i) => node !== GROUND && ends.indexOf(node) === i);
    const names = (nodes.length ? nodes : [GROUND]).map((n) => `V(${nodeName(n)})`);
    return setBy(names, nodes.length ? itemFor(nodeVoltageName(nodes[0])).to : own);
  }

  const { length, width, setBy: stated } = row;
  if (quantity === LENGTH_AXIS)
    return typeof length === 'string'
      ? setBy([length], rowOf(file, length))
      : fieldValue(counted, rows, length);
  const field = stated.find((s) => s.quantity === quantity)?.field;
  if (field) return fieldValue(counted, rows, field);

  if (quantity === 'W' && width) {
    const { of, factor } = width;
    const { setBy: says } = setBy([of]);
    const times = factor && (factor.number ?? factor.text);
    return times === undefined
      ? setBy([of], rowOf(file, of))
      : { setBy: `${says}: W is ${times} × ${of}`, to: factor!.id };
  }
  const point = stated.filter((s) => OF_POINT.includes(s.quantity)).map((s) => s.quantity);
  if (quantity === 'id' && !stated.some((s) => s.quantity === 'gm')) {
    const nodes = balancesOfCurrent(file, row);
    if (nodes.length === 1)
      return setBy([`KCL at ${nodeName(nodes[0])}`], itemFor(nodeVoltageName(nodes[0])).to);
    return nodes.length ? setBy(['KCL']) : setBy(['W', qPlain('vgs')]);
  }
  // What the row states sets the rest, with the current that the circuit gives.
  const others = stated.map((s) => s.quantity);
  const by = [...(point.length || !width ? [] : ['W']), ...others];
  // Without another statement, the nodes give the point. gm/ID then follows without the current.
  if (by.every((q) => q === 'id'))
    return setBy(['L', qPlain('vgs'), ...(quantity === GM_ID ? [] : [qPlain('id')])]);
  const all = by.length > 1 ? by : [...by, 'id'];
  return setBy(['L', ...all.map((q) => (q === 'W' ? q : qPlain(q)))]);
}

/** What stands in a field of a row: a number that the designer chooses, or what gives the value. A text
 *  with a mistake stays in its field, beside its message. */
function fieldValue(
  { file, lines }: Pick<CountedFile, 'file' | 'lines'>,
  { notes, messages }: Pick<FileRows, 'notes' | 'messages'>,
  field: FieldView,
): ViewedValue {
  const { id, state, path } = field;
  if (state === 'find') {
    const note = notes.get(id);
    const by = note?.by && htmlPlain(note.by.nameHtml);
    return { setBy: by ? `${by} ${note.says}` : 'The tool finds it', to: note?.by?.to ?? id };
  }
  if (state === 'typed' && field.number === undefined && !messages.has(id))
    return { setBy: `The equation ${field.text} sets it`, to: id };
  const definition = sheetFile.entryOf(file, 'value', sheetFile.at(file, path));
  const said = sheetFile.at(file, definition ? [...definition, 'value'] : path);
  const name = definition && sheetFile.at(file, [...definition, 'name']);
  const isChoice = lines.params.some((p) => p.name === name && p.role === 'choice');
  return {
    field,
    number: typeof said === 'number' ? said : undefined,
    choice: isChoice ? String(name) : undefined,
    to: id,
  };
}

const rowOf = (file: sheetFile.FileSheet, name: string): string | undefined => {
  const entry = sheetFile.entryOf(file, 'part', name);
  return entry && idOf(entry);
};
