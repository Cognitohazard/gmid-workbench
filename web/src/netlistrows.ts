// The rows of the netlist export, one for each process of a design: what its tables and the pasted lines say
// of its transistors and models for one simulator, and what is left to set. The lines that the browser keeps
// are in processlines.svelte.ts.

import {
  axisSpan,
  conditionOf,
  cornerNamed,
  loadedFile,
  modelsAtCorner,
  processLines,
  SIMULATORS,
  spiceProcessOf,
  tableLines,
  type AnyTable,
  type CharacterizedDevice,
  type LinesFault,
  type ProcessLines,
  type ProcessTable,
  type Simulator,
  type TableLines,
} from '@gmid/mostab-core';
import { channelOf } from './families';

/** The table of a transistor at the condition of the netlist. */
export interface ExportTable extends ProcessTable {
  /** The process that it names (`# pdk:`). */
  readonly pdk?: string;
  /** The corners that the device has tables of. */
  readonly corners: readonly string[];
  /** What its header says. Those lines are in SPICE. */
  readonly stated: TableLines;
}

/** The table `at` of a device, for a transistor of one channel type. */
export function exportTable(
  device: CharacterizedDevice,
  at: AnyTable | undefined,
  type: 'n' | 'p',
): ExportTable {
  return {
    name: device.device,
    polarity: channelOf(device) ?? type,
    pdk: device.conditions.find((t) => t.meta.pdk)?.meta.pdk,
    corners: device.conditions.flatMap((t) => String(conditionOf(t.id).corner ?? '') || []),
    lengths: at && axisSpan(at, 'l'),
    stated: at ? tableLines(at) : { unread: [] },
  };
}

/** Whose lines are kept: a process, or a table that names no process. */
export interface LinesOwner {
  readonly of: 'process' | 'table';
  readonly name: string;
}

/** The lines of a process for one simulator, as they are kept. */
export interface KeptLines extends LinesOwner {
  readonly simulator: Simulator;
  readonly transistors: readonly string[];
  /** The lines that load the models, by the corner that they are for. A table can name none (`''`). */
  readonly models: readonly { readonly corner: string; readonly lines: readonly string[] }[];
  /** The model that the designer picked for a table. */
  readonly picks: Readonly<Record<string, string>>;
  /** The model of each other table, which was the only one that it could be when the lines were pasted. */
  readonly matches: Readonly<Record<string, string>>;
}

/** What stands in an open field, with the models that were picked for the tables. */
export interface LinesDraft {
  readonly text: string;
  readonly picks: Readonly<Record<string, string>>;
}

/** The tables of a design that stand in one row, and which of them need pasted lines. */
export interface RowTables extends LinesOwner {
  readonly tables: readonly ExportTable[];
  readonly asks: readonly ExportTable[];
  readonly needsModels: boolean;
}

/** What a row says of one table. */
export interface TableFact {
  readonly table: string;
  readonly model?: string;
  /** The models to choose from, where only the designer can tell. */
  readonly choices?: readonly string[];
}

export interface ProcessRow extends RowTables {
  readonly simulator: Simulator;
  readonly corner: string;
  readonly text: string;
  readonly read: ProcessLines;
  readonly facts: readonly TableFact[];
  /** The lines of the text that load the models, for the corner of the netlist. */
  readonly loads: readonly string[];
  /** The corner that these lines are for as they stand in the text. */
  readonly loadsFor: string;
  /** The files that the models come from: `top.scs, tt`. */
  readonly models?: string;
  /** What no line gives yet, in words. */
  readonly left: readonly string[];
  readonly fault?: LinesFault;
  readonly isComplete: boolean;
  /** The lines that load the models name no corner, so they are used as they are at this one. */
  readonly isAsGiven: boolean;
  /** What the netlist says of the corner of the models. */
  readonly aboutModels?: string;
}

const isSame = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((line, i) => line === b[i]);

/** What the header of a table says for a simulator. Spectre doesn't read lines in SPICE. */
export const statedFor = (table: ExportTable, simulator: Simulator): TableLines =>
  simulator === 'spectre' ? { unread: [] } : table.stated;

/** The rows of a design. A table that ngspice needs no line for is in none: the tool has the data of its
 *  process. */
export function rowTables(tables: readonly ExportTable[], simulator: Simulator): RowTables[] {
  const rows = new Map<string, { owner: LinesOwner; tables: Map<string, ExportTable> }>();
  for (const table of tables) {
    const isKnown = simulator === 'ngspice' && spiceProcessOf(table.pdk) !== undefined;
    if (isKnown && !statedFor(table, simulator).transistor) continue;
    const owner: LinesOwner = table.pdk
      ? { of: 'process', name: table.pdk }
      : { of: 'table', name: table.name };
    const key = `${owner.of} ${owner.name}`;
    const row = rows.get(key) ?? { owner, tables: new Map<string, ExportTable>() };
    if (!row.tables.has(table.name)) row.tables.set(table.name, table);
    rows.set(key, row);
  }
  return [...rows.values()].map(({ owner, tables: own }) => {
    const all = [...own.values()];
    return {
      ...owner,
      tables: all,
      asks: all.filter((t) => !statedFor(t, simulator).transistor),
      needsModels: all.some((t) => !statedFor(t, simulator).models),
    };
  });
}

/** The kept lines that load the models at a corner, and the other corner that they are for. */
function modelsAt(
  kept: KeptLines | undefined,
  corner: string,
): { lines: readonly string[]; from?: string } {
  const own = kept?.models.find((m) => m.corner === corner);
  if (own) return { lines: own.lines };
  for (const { corner: from, lines } of kept?.models ?? []) {
    const moved = modelsAtCorner(lines, from, corner);
    if (moved) return { lines: moved, from };
  }
  return { lines: [], ...(kept?.models.length ? { from: kept.models[0].corner } : {}) };
}

/** Every line that is kept. */
export const linesText = (kept: KeptLines): string[] => [
  ...kept.transistors,
  ...kept.models.flatMap((m) => m.lines),
];

/** The kept lines as an open field shows them. */
const textOf = (kept: KeptLines | undefined, corner: string): string =>
  [...(kept?.transistors ?? []), ...modelsAt(kept, corner).lines].join('\n');

export const draftOf = (kept: KeptLines | undefined, corner: string): LinesDraft => ({
  text: textOf(kept, corner),
  picks: kept?.picks ?? {},
});

/** `top.scs, tt`, and how many more lines load models. */
const filesOf = (lines: readonly string[]): string =>
  `${loadedFile(lines[0])}${lines.length > 1 ? ` and ${lines.length - 1} more` : ''}`;

const orNone = (corner: string): string => corner || 'a table without a corner';

/** One row, from the lines in its open field, or otherwise from the kept ones. */
export function processRow(
  row: RowTables,
  simulator: Simulator,
  corner: string,
  kept: KeptLines | undefined,
  draft: LinesDraft = draftOf(kept, corner),
): ProcessRow {
  // A match from before counts for its own table as long as the lines are the same. In a text that changed,
  // a second model can be the one of that table too.
  const isKept = draft.text === textOf(kept, corner);
  const matches = Object.entries(kept?.matches ?? {}).filter(
    ([table]) => isKept || !row.asks.some((t) => t.name === table),
  );
  const read = processLines(draft.text, simulator, row.asks, {
    ...Object.fromEntries(matches),
    ...draft.picks,
  });
  // The lines can be for another corner than that of the netlist: the kept ones, or those of a text that
  // names one.
  const given = modelsAt(kept, corner);
  const named = cornerNamed(read.models, [corner, ...row.tables.flatMap((t) => t.corners)]);
  // Nothing can be said against a line where the tables name no corner.
  const loadsFor = corner ? (named ?? corner) : corner;
  const isAsGiven = !!corner && row.needsModels && read.models.length > 0 && named === undefined;
  const loads =
    loadsFor === corner ? read.models : (modelsAtCorner(read.models, loadsFor, corner) ?? []);
  const from =
    loadsFor !== corner ? loadsFor : isSame(read.models, given.lines) ? given.from : undefined;
  const all = [
    ...new Set([
      ...row.tables.flatMap((t) => statedFor(t, simulator).models ?? []),
      ...(row.needsModels ? loads : []),
    ]),
  ];
  const isWithoutModels = row.needsModels && !loads.length;
  const left = [
    ...read.missing,
    ...(isWithoutModels
      ? [`models${(from ?? given.from) === undefined || !corner ? '' : ` at ${corner}`}`]
      : []),
  ];
  const aboutModels =
    from === undefined
      ? isAsGiven
        ? `the lines that load the models name no corner, so they are used as given, for ${corner}`
        : undefined
      : loads.length
        ? `the lines that load the models are for ${from}, and here they have ${corner} in the place of ${from}`
        : `no models are loaded: the line that loads them is for ${orNone(from)}, and it does not show how to load them for ${orNone(corner)}`;
  return {
    ...row,
    simulator,
    corner,
    text: draft.text,
    read,
    facts: row.tables.map((t) => ({
      table: t.name,
      model: (statedFor(t, simulator).transistor ?? read.tables.get(t.name)?.transistor)?.model,
      ...(read.choices.has(t.name) ? { choices: read.choices.get(t.name) } : {}),
    })),
    loads,
    loadsFor,
    isAsGiven,
    ...(all.length ? { models: filesOf(all) } : {}),
    left,
    ...(left.length && read.fault ? { fault: read.fault } : {}),
    isComplete: !left.length && !read.asked.length,
    ...(aboutModels && row.needsModels ? { aboutModels } : {}),
  };
}

/** How the netlist writes the transistors of a table: what its header says, and otherwise the row. */
export function linesOf(
  table: ExportTable,
  simulator: Simulator,
  rows: readonly ProcessRow[],
): TableLines {
  const stated = statedFor(table, simulator);
  const row = rows.find((r) => r.tables.some((t) => t.name === table.name && t.pdk === table.pdk));
  if (!row) return stated;
  const transistor = stated.transistor ?? row.read.tables.get(table.name)?.transistor;
  const models = stated.models ?? (row.loads.join('\n') || undefined);
  return {
    ...(transistor ? { transistor } : {}),
    ...(models ? { models } : {}),
    ...(!stated.models && row.aboutModels ? { aboutModels: row.aboutModels } : {}),
    unread: stated.unread,
  };
}

/** What is kept after an entry in a field: nothing once the field is empty, and the same as before where the
 *  text has no line that can be used. */
export function keptAfter(
  row: ProcessRow,
  draft: LinesDraft,
  kept: KeptLines | undefined,
): KeptLines | undefined {
  const { read, simulator, corner, loadsFor } = row;
  if (!draft.text.trim()) return undefined;
  if (!read.transistors.length && !read.models.length) return kept;
  const others = kept?.models.filter((m) => m.corner !== corner && m.corner !== loadsFor) ?? [];
  const moved = kept && modelsAt({ ...kept, models: others }, corner).lines;
  const isNew = read.models.length > 0 && !(moved && isSame(moved, read.models));
  const isAsked = (table: string): boolean => row.asks.some((t) => t.name === table);
  const matches = [
    ...Object.entries(kept?.matches ?? {}).filter(([table]) => !isAsked(table)),
    ...row.facts.flatMap(({ table, model }) =>
      model && isAsked(table) && draft.picks[table] !== model ? [[table, model] as const] : [],
    ),
  ];
  return {
    of: row.of,
    name: row.name,
    simulator,
    transistors: read.transistors,
    // The newest lines come first, so another corner takes its lines from them.
    models: [...(isNew ? [{ corner: loadsFor, lines: read.models }] : []), ...others],
    picks: draft.picks,
    matches: Object.fromEntries(matches),
  };
}

/** The lines that a row needs, as an example in the language of its simulator. */
export function exampleOf({ asks, needsModels, simulator, corner }: ProcessRow): string[] {
  const { transistorExample, loadExample } = SIMULATORS[simulator];
  const types = [...new Set(asks.map((t) => t.polarity))].sort();
  return [
    ...types.map((type, i) => transistorExample(i + 1, `${type}mos_model`)),
    ...(needsModels ? [loadExample(corner || 'tt')] : []),
  ];
}

/** What a row says of lines that name no corner. */
export const asGivenText = ({ corner }: ProcessRow): string =>
  `used as given for ${corner}, because no line names a corner`;

/** Why the text of a field can't be used, in one sentence without its full stop. */
export function faultText(fault: LinesFault): string {
  if ('word' in fault)
    return `${fault.word} is ${fault.of.map((s) => SIMULATORS[s].title).join(' or ')}`;
  return `${'line' in fault ? `Line ${fault.line}: ` : ''}${fault.reason}`;
}
