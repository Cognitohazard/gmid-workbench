// The rows and the numbers of a sheet file after its calculation, for the tests of what the Design tab shows:
// a five-transistor OTA on the demo table.

import {
  groupDevices,
  namesOnTable,
  runConditions,
  sheetFile,
  typedOutside,
  type ConditionKey,
  type DeviceTable,
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import {
  countedOf,
  fileRows,
  heldNodes,
  noValueWords,
  type Known,
  type ShownValue,
} from './filerows';
import { fileValues } from './filevalues';
import { htmlPlain } from './labels';
import { pairOf } from './pairs.fixtures';
import type { SumList } from './sumlist';

type FileSheet = sheetFile.FileSheet;

/** The demo table made with one finger of `W` [m]. */
export const tableOf = (W: number): DeviceTable =>
  generateDemoDevice({
    W,
    vds: { min: 0, max: 1.5, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.05 },
  });
export const table = tableOf(5e-7);
const tt: ConditionKey = { corner: 'tt', temp: 27 };

export const wired = (name: string, type: 'n' | 'p', nodes: string) => {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b };
};
export const ota = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'five-transistor OTA',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
      { name: 'CL', owner: 'spec', value: 1e-12, unit: 'F' },
    ],
    ports: ['vdd', 'inp', 'inn', 'vb'],
    imposed: { vdd: 'VDD', inp: 1.1, inn: 1.1, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
    equations: [
      { name: 'Rout', expr: 'M2.ro || M4.ro' },
      { name: 'gain', expr: 'M1.gm*Rout' },
      { name: 'mixed', expr: 'V(out) + M1.id' },
    ],
    headroom: { min: 0.05, kind: 'advisory' },
    checks: [
      { id: 'gain', kind: 'critical', lhs: 'gain', op: '>=', rhs: 20 },
      { id: 'swing', kind: 'critical', lhs: 'V(vdd) - V(x)', op: '<=', rhs: 0.7 },
    ],
    ...over,
  }) as FileSheet;

const columns = namesOnTable(table);
const paired = (sheet: FileSheet | sheetFile.Pair): sheetFile.Pair =>
  'design' in sheet ? sheet : pairOf(sheet);
/** A sheet as it is opened, before the calculation. One with numbers in it gets a design that holds them. */
export function opened(
  sheet: FileSheet | sheetFile.Pair,
  known: Pick<Known, 'outside' | 'held'> = {},
) {
  const counted = countedOf(paired(sheet));
  return { counted, rows: fileRows(counted, {}, { columnsOf: () => columns, ...known }) };
}
/** A sheet after the calculation on the tables of a device: its rows, and what stands in them. */
export function shown(file: FileSheet | sheetFile.Pair, ...tables: readonly DeviceTable[]) {
  const [device] = groupDevices(tables.length ? tables : [table]);
  const { lines } = opened(file).counted;
  const options = { operatingPoint: true };
  const runs = runConditions(lines, device, [tt], () => device, undefined, options);
  const result = runs[0].result!;
  const { counted, rows } = opened(file, {
    outside: typedOutside(lines, result),
    held: heldNodes(result),
  });
  const values = fileValues({
    ...{ counted, rows, result, runs, key: tt },
    errors: { value: () => undefined, check: () => ({}) },
    pointName: ({ rangeEnd }) => rangeEnd ?? 'design point',
  });
  return { counted, rows, values, result };
}
/** A text of the screen with plain spaces. */
export const withSpaces = (text: string): string => text.replaceAll('\u00a0', ' ');
export const words = (value: ShownValue | undefined): string =>
  withSpaces(value && 'html' in value ? htmlPlain(value.html) : noValueWords(value));

/** A list as plain text: its head, its equation, its rows, its sentences and its link. */
export function linesOf(list: SumList): string[] {
  const plain = (html = ''): string => withSpaces(htmlPlain(html));
  const row = (cells: SumList['rows'][number]): string =>
    cells
      .map((c) => (typeof c === 'string' ? plain(c) : plain(`[${c.html}] ${c.restHtml ?? ''}`)))
      .join(' | ');
  return [
    [list.nameHtml, list.wordsHtml, list.totalHtml].map(plain).join(' | '),
    ...(list.equation === undefined ? [] : [list.equation]),
    ...list.rows.map(row),
    ...list.notes.map(({ html }) => plain(html)),
    ...(list.link ? [row([list.link])] : []),
  ];
}
