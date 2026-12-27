// What the form of a part asks for (PartForm.svelte): the name, the connections and the table of a transistor, the
// ends of a component, the tables of a block, and the name and the feedback of a node.
//
// It is data, so a test reads it without a browser.

import { sheetFile, type DeviceLookup } from '@gmid/mostab-core';
import { bindingWords, listedBinding, type DeviceOption } from './families';
import { nodeName, type BlockRow } from './filerows';

/** One thing that the form asks for. */
export interface PartField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** The values to choose from, with their words. Without them, it is a text. */
  readonly options?: readonly (readonly [string, string])[];
  /** Whether the text is the name of a node. The nodes of the sheet are offered. */
  readonly isNode?: boolean;
}

/** The tables that are loaded. */
export interface Tables {
  readonly devices: readonly DeviceOption[];
  readonly deviceOf: DeviceLookup;
}

const TERMINALS = [
  ['d', 'drain'],
  ['g', 'gate'],
  ['s', 'source'],
  ['b', 'body'],
] as const;
const TYPES = [
  ['n', 'n-channel'],
  ['p', 'p-channel'],
] as const;

/** The devices that a transistor can have. Without one, the calculation takes the active device or the
 *  one device of its type. */
function deviceField(
  { devices, deviceOf }: Tables,
  type: unknown,
  stored: string,
  of?: string,
): PartField {
  const binding = listedBinding(stored, deviceOf);
  const loaded = devices.filter((d) => d.type === undefined || d.type === type);
  const isListed = !binding || loaded.some((d) => d.binding === binding);
  return {
    key: of ?? 'device',
    label: of === undefined ? 'table' : `table of ${of}`,
    value: binding,
    options: [
      ['', 'automatic'],
      ...loaded.map((d) => [d.binding, d.label] as const),
      ...(isListed ? [] : [[binding, bindingWords(binding, deviceOf)] as const]),
    ],
  };
}

export const transistorFields = (
  t: Partial<Record<string, unknown>>,
  tables: Tables,
): PartField[] => [
  { key: 'name', label: 'name', value: String(t.name) },
  { key: 'type', label: 'type', value: String(t.type), options: TYPES },
  ...TERMINALS.map(([key, label]) => ({
    key,
    label,
    value: typeof t[key] === 'string' ? nodeName(t[key]) : '',
    isNode: true,
  })),
  // A second placement has the device of the first one.
  ...('placed' in t
    ? []
    : [deviceField(tables, t.type, typeof t.device === 'string' ? t.device : '')]),
];

export const blockFields = ({ tables: own }: BlockRow, tables: Tables): PartField[] =>
  own.map(({ way, type, device }) => deviceField(tables, type, device, way));

/** The two nodes of the component at a path. */
export const endsOf = (file: sheetFile.FileSheet, path: sheetFile.EntryPath): readonly string[] =>
  (sheetFile.at(file, [...path.slice(0, 2), 'between']) ?? []) as string[];

export const endFields = ([a, b]: readonly string[]): PartField[] => [
  { key: '0', label: 'from', value: a && nodeName(a), isNode: true },
  { key: '1', label: 'to', value: b && nodeName(b), isNode: true },
];

/** The first name with this letter that no part has. */
export function freeName(file: sheetFile.FileSheet, letter: string): string {
  const taken = new Set(
    (['transistors', 'elements', 'blocks'] as const).flatMap((list) =>
      sheetFile.listOf(file, list).map(({ name }) => name),
    ),
  );
  let i = 1;
  while (taken.has(`${letter}${i}`)) i++;
  return `${letter}${i}`;
}

/** The name of a node, and the port that a feedback loop around it drives. */
export function nodeFields(pair: sheetFile.Pair, name: string): PartField[] {
  const { port, ports = [] } = sheetFile.feedbackOf(pair, name) ?? {};
  const inputs = [...new Set([...(port ? [port] : []), ...ports])];
  const feedback = {
    key: 'feedback',
    label: 'feedback to',
    value: port ?? '',
    options: [['', 'nothing'] as const, ...inputs.map((p) => [p, p] as const)],
  };
  return [{ key: 'name', label: 'name', value: name }, ...(inputs.length ? [feedback] : [])];
}
